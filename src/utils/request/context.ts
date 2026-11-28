/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/request-context.md
 */
import { AsyncContext } from '../async-context'
import { TraceIdField } from './index'

export type RequestContext = Readonly<TraceIdField> & {
  readonly authorization?: string
}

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
  static runWithTraceId<T>(traceId: string, callback: () => T): T {
    return RequestContextStore.run({ ...RequestContextStore.getCurrent(), traceid: traceId }, callback)
  }

  static getCurrent(): RequestContext | undefined {
    return RequestContextStore.storage.getCurrent()
  }
}
