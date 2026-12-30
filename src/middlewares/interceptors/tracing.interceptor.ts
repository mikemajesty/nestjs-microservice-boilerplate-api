/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/middlewares/tracing.interceptor.md
 */
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import opentelemetry, {
  AnyValue,
  Attributes,
  context,
  Span,
  SpanStatus,
  SpanStatusCode,
  TimeInput,
  trace,
  Tracer
} from '@opentelemetry/api'
import { Observable, tap } from 'rxjs'

import { AppFastifyRequest, CORRELATION_ID_HEADER, generalizePath, TracingType } from '@/utils/request'

import { name, version } from '../../../package.json'

@Injectable()
export class TracingInterceptor implements NestInterceptor {
  private tracer: Tracer

  constructor() {
    this.tracer = opentelemetry.trace.getTracer(name, version)
  }

  intercept(executionContext: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = executionContext.switchToHttp().getRequest<AppFastifyRequest>()
    const res = executionContext.switchToHttp().getResponse()

    const correlationId = request.headers[CORRELATION_ID_HEADER] as string

    const requestPath = request.url.split('?')[0]

    const span = this.tracer.startSpan(generalizePath(requestPath))
    let finished = false

    const createTracingInstance = (): TracingType => {
      return {
        span,
        tracer: this.tracer,
        setStatus: (status: SpanStatus) => {
          span.setStatus(status)
        },
        addEvent: (key, value) => {
          span.addEvent(key, value as Attributes | TimeInput)
        },
        addAttribute: (key: string, value: AnyValue) => {
          span.setAttribute(key, value)
        },
        // Idempotent: the success path (below) and ExceptionHandlerFilter can both try to end the span.
        finish: () => {
          if (finished) return
          finished = true
          span.end()
        },
        withSpan: <T>(name: string, fn: (child: Span) => Promise<T> | T) =>
          this.tracer.startActiveSpan(name, {}, trace.setSpan(context.active(), span), async (child) => {
            try {
              return await fn(child)
            } catch (error) {
              child.recordException(error as Error)
              child.setStatus({ code: SpanStatusCode.ERROR })
              throw error
            } finally {
              child.end()
            }
          })
      }
    }

    request.tracing = createTracingInstance()

    request.tracing.addAttribute('http.method', request.method)
    request.tracing.addAttribute('http.url', requestPath)

    if (correlationId) {
      request.tracing.addAttribute(CORRELATION_ID_HEADER, correlationId)
    }

    return next.handle().pipe(
      tap(() => {
        if (request?.tracing) {
          request.tracing.setStatus({ code: SpanStatusCode.OK })
          request.tracing.addAttribute('http.status_code', res.statusCode)
          request.tracing.finish()
        }
      })
    )
  }
}
