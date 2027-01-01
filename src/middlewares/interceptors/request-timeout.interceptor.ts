/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/middlewares/request-timeout.interceptor.md
 */
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Observable, throwError, TimeoutError } from 'rxjs'
import { catchError, timeout } from 'rxjs/operators'

import { REQUEST_TIMEOUT_METADATA_KEY } from '@/utils/decorators'
import { ApiTimeoutException } from '@/utils/exception'
import { AppFastifyRequest } from '@/utils/request'
import { Deadline, REQUEST_DEADLINE_HEADER } from '@/utils/request/deadline'
import { TimeoutBudget } from '@/utils/request/timeout-budget'

@Injectable()
export class RequestTimeoutInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const requestTimeout = this.reflector.getAllAndOverride<number>(REQUEST_TIMEOUT_METADATA_KEY, [
      context.getHandler(),
      context.getClass()
    ])

    const request = context.switchToHttp().getRequest<AppFastifyRequest>()
    const localTimeout = requestTimeout ?? TimeoutBudget.HTTP_REQUEST_TIMEOUT_MS
    const upstreamDeadline = Deadline.fromHeader(request.headers[REQUEST_DEADLINE_HEADER])
    const deadline = this.resolveEffectiveDeadline(upstreamDeadline, localTimeout)
    const finalTimeout = deadline.remainingMs()

    if (finalTimeout === 0) {
      throw new ApiTimeoutException({
        message: 'Request deadline has expired',
        metadata: {
          operation: `${this.constructor.name}.intercept`,
          details: [`requestDeadline: ${upstreamDeadline?.expiresAt}`, `localTimeout: ${localTimeout}`],
          code: 'REQUEST_DEADLINE_EXPIRED'
        }
      })
    }

    return new Observable((subscriber) =>
      deadline.run(() =>
        next
          .handle()
          .pipe(
            timeout(finalTimeout),
            catchError((err) => {
              if (err instanceof TimeoutError) {
                return throwError(
                  () =>
                    new ApiTimeoutException({
                      message: `Request Timeout. Limit: ${finalTimeout}ms exceeded.`,
                      metadata: {
                        operation: `${this.constructor.name}.intercept`,
                        details: [`timeoutMs: ${finalTimeout}`],
                        code: 'REQUEST_TIMEOUT',
                        cause: err
                      }
                    })
                )
              }
              return throwError(() => err)
            })
          )
          .subscribe(subscriber)
      )
    )
  }

  private resolveEffectiveDeadline(upstreamDeadline: Deadline | undefined, localTimeout: number): Deadline {
    const localDeadline = Deadline.fromTimeout(localTimeout)

    if (!upstreamDeadline) return localDeadline

    return new Deadline(Math.min(upstreamDeadline.expiresAt, localDeadline.expiresAt))
  }
}
