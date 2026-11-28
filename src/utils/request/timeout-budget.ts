/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/timeout-budget.md
 */

import { ApiInternalServerException } from '@/utils/exception'
import { ObjectUtils } from '@/utils/object'
import { Deadline } from '@/utils/request/deadline'

import { SecretsSchema } from '../../infra/secrets/schema'

export class TimeoutBudget {
  private static readonly DEPENDENCY_SAFETY_MARGIN_MS = 1000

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

      throw new TimeoutBudgetException({
        message:
          `timeout-budget: ${dependencyTimeoutName} (${dependencyTimeoutMs}) must be lower than ${requestTimeoutName} (${TimeoutBudget[requestTimeoutName]}). ` +
          `adjust ${requestTimeoutName} or the dependency safety margin.`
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

    return deadline.getTimeoutMs(TimeoutBudget.DEPENDENCY_TIMEOUT_MS)
  }
}

export class TimeoutBudgetException extends ApiInternalServerException {
  static readonly code = 'TIMEOUT_BUDGET'
  constructor({ message }: { message: string }) {
    super({ message, metadata: { code: TimeoutBudgetException.code } })
  }
}
