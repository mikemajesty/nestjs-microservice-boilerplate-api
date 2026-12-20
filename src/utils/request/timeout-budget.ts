/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/timeout-budget.md
 */

import { ApiBadGatewayException } from '@/utils/exception'
import { ObjectUtils } from '@/utils/object'

import { SecretsSchema } from '../../infra/secrets/types'
import { Deadline, type RequestDeadline } from './deadline'

export class TimeoutBudget {
  private static readonly DEPENDENCY_SAFETY_MARGIN_MS = 1000

  /** Time kept from a deadline to build and send the response after dependencies return. */
  static readonly RESPONSE_SAFETY_MARGIN_MS = 200

  static readonly HTTP_REQUEST_TIMEOUT_MS = TimeoutBudget.resolveHttpRequestTimeoutMs(
    process.env.HTTP_REQUEST_TIMEOUT_MS
  )

  static readonly DEPENDENCY_TIMEOUT_MS = TimeoutBudget.resolveDependencyTimeoutMs()

  private static resolveHttpRequestTimeoutMs(httpRequestTimeoutMs: string | undefined): number {
    const schema = SecretsSchema().pick({
      HTTP_REQUEST_TIMEOUT_MS: true
    })

    const { HTTP_REQUEST_TIMEOUT_MS } = schema.parse({
      HTTP_REQUEST_TIMEOUT_MS: httpRequestTimeoutMs
    })

    return HTTP_REQUEST_TIMEOUT_MS
  }

  private static resolveDependencyTimeoutMs(): number {
    const dependencyTimeoutMs = Math.max(
      TimeoutBudget.HTTP_REQUEST_TIMEOUT_MS - TimeoutBudget.DEPENDENCY_SAFETY_MARGIN_MS,
      1000
    )

    if (dependencyTimeoutMs >= TimeoutBudget.HTTP_REQUEST_TIMEOUT_MS) {
      const dependencyTimeoutName = ObjectUtils.nameOf<typeof TimeoutBudget>('DEPENDENCY_TIMEOUT_MS')
      const requestTimeoutName = ObjectUtils.nameOf<typeof TimeoutBudget>('HTTP_REQUEST_TIMEOUT_MS')
      const requestTimeoutMs = TimeoutBudget.HTTP_REQUEST_TIMEOUT_MS

      throw new ApiBadGatewayException({
        message:
          `timeout-budget: ${dependencyTimeoutName} (${dependencyTimeoutMs}) must be lower than ${requestTimeoutName} (${requestTimeoutMs}). ` +
          `adjust ${requestTimeoutName} or the dependency safety margin.`,
        metadata: { code: 'TIMEOUT_BUDGET' }
      })
    }

    return dependencyTimeoutMs
  }

  /**
   * Timeout for an outbound dependency call made right now. Inside an inbound HTTP request,
   * returns the lower value between the current deadline's remaining time and
   * `DEPENDENCY_TIMEOUT_MS`, so a dependency never gets more time than the request has left.
   * Outside a request (jobs, cron, scripts), returns `DEPENDENCY_TIMEOUT_MS`.
   * Read it right before the call: the value shrinks as the request runs.
   */
  static getDependencyTimeoutMs(): number {
    const deadline = Deadline.getCurrent()

    if (!deadline) return TimeoutBudget.DEPENDENCY_TIMEOUT_MS

    return Math.min(TimeoutBudget.getDependencyRemainingMs(deadline), TimeoutBudget.DEPENDENCY_TIMEOUT_MS)
  }

  /**
   * Time dependency work may still use within a deadline: what is left minus
   * `RESPONSE_SAFETY_MARGIN_MS`, so nothing finishes too close to the deadline for the
   * response to reach the caller in time. Zero means there is no time left to call anything.
   */
  static getDependencyRemainingMs(deadline: RequestDeadline): number {
    return Math.max(0, deadline.remainingMs() - TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS)
  }

  /** Deadline to propagate downstream, already discounting our own response margin. */
  static getPropagatedDeadline(deadline: RequestDeadline): number {
    return deadline.expiresAt - TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS
  }
}
