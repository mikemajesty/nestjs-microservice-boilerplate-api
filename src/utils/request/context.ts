/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/request-context.md
 */
import { AsyncContext } from '../async-context'

export class RequestContextStore {
  private static readonly storage = new AsyncContext<RequestContext>()

  private constructor() {}

  static run<T>(context: RequestContext, callback: () => T): T {
    return RequestContextStore.storage.run(context, callback)
  }

  /**
   * Runs a background task (for example, a NestJS cron handler) with its own traceId.
   * AsyncLocalStorage keeps concurrent task executions isolated. This does not acquire a
   * distributed lock or prevent duplicate executions; use a lock separately when needed.
   */
  static runWithCorrelationId<T>(correlationId: string, callback: () => T): T {
    return RequestContextStore.run({ ...RequestContextStore.getCurrent(), correlationId }, callback)
  }

  static getCurrent(): RequestContext {
    return (
      RequestContextStore.storage.getCurrent() ??
      ({
        correlationId: null,
        authorization: undefined,
        requestId: undefined,
        spanId: undefined,
        traceId: undefined
      } as RequestContext)
    )
  }
}

export type RequestContext = {
  readonly correlationId: string | null
  readonly requestId?: string
  readonly traceId?: string
  readonly authorization?: string
  readonly spanId?: string
}
