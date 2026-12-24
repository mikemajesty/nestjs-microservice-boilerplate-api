/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/middlewares/exception-handler.filter.md
 */
import { ArgumentsHost, Catch, ExceptionFilter as AppExceptionFilter, HttpException } from '@nestjs/common'
import { SpanStatusCode } from '@opentelemetry/api'
import { AxiosError } from 'axios'
import { RawRequest } from 'convert-pino-request-to-curl'
import { FastifyReply } from 'fastify'

import { ILoggerAdapter } from '@/infra/logger/adapter'
import { DateUtils } from '@/utils/date'
import {
  ApiBadRequestException,
  ApiErrorType,
  ApiInternalServerException,
  ApiObservabilityError,
  BaseException
} from '@/utils/exception'
import { DefaultErrorMessage } from '@/utils/http-status'
import { ObjectUtils } from '@/utils/object'
import { AppFastifyRequest } from '@/utils/request'
import { RequestContextStore } from '@/utils/request/context'
import { ZodError, ZodExceptionIssue, ZodExceptionType } from '@/utils/schema'
import { AnyType } from '@/utils/types'

@Catch()
export class ExceptionHandlerFilter implements AppExceptionFilter {
  constructor(private readonly loggerService: ILoggerAdapter) {}

  catch(exception: BaseException, host: ArgumentsHost): void {
    const context = host.switchToHttp()
    const response = context.getResponse<FastifyReply>()
    const request = context.getRequest<AppFastifyRequest>()

    const status = this.getStatus(exception)

    const { correlationId, requestId, traceId, spanId } = RequestContextStore.getCurrent()

    response.code(status)

    const rawRequest = Object.assign(request.raw, {
      id: requestId,
      operation: exception.operation ?? exception.Medatada?.operation,
      protocol: request.protocol
    } as RawRequest)

    this.loggerService.logger(rawRequest, response.raw)

    const observability: ApiObservabilityError = {
      correlationId: correlationId as string,
      requestId: requestId as string,
      traceId: traceId as string,
      spanId: spanId as string
    }

    Object.assign(exception, {
      metadata: {
        ...exception?.metadata,
        observability
      }
    })

    const message = this.getErrorMessage(exception, status)
    exception.message = message.join(`, `)

    this.logError(exception)
    this.finishTracing(request, exception, status)

    const errorResponse: ApiErrorType = {
      error: {
        code: exception.Medatada?.code,
        status,
        details: ObjectUtils.reach(exception, (o) => o.metadata.details),
        name: exception.name || ObjectUtils.reach(exception, (o) => o.constructor.name, Error.name),
        message,
        timestamp: DateUtils.toISOString(DateUtils.currentInstant()),
        path: request.url,
        observability
      }
    }

    response.send(errorResponse)
  }

  private logError(exception: BaseException): void {
    if (exception?.['x-correlation-id']) {
      Reflect.deleteMetadata(exception, 'x-correlation-id')
    }
    this.loggerService.error(exception)
  }

  /**
   * Ends the request span with the error status. The filter receives every error, including
   * the timeout raised by `RequestTimeoutInterceptor` after it cancels the handler, so spans
   * are finished on every error path, not only on errors thrown by the handler.
   */
  private finishTracing(request: AppFastifyRequest, exception: BaseException, status: number): void {
    if (!request.tracing) return

    request.tracing.addAttribute('http.status_code', status)
    request.tracing.addAttribute('error.message', exception?.message)
    request.tracing.setStatus({ code: SpanStatusCode.ERROR, message: exception?.message })
    request.tracing.finish()
  }

  private getErrorMessage(exception: BaseException, status: number): string[] {
    const defaultError = DefaultErrorMessage[String(status)]
    if (defaultError) {
      return [defaultError]
    }

    if (exception instanceof ZodExceptionType) {
      exception.name = ApiBadRequestException.name
      return this.formatZodErrors(exception)
    }

    if (exception instanceof AxiosError) {
      return this.formatAxiosError(exception)
    }

    return this.formatBaseException(exception)
  }

  private formatZodErrors(exception: ZodError): string[] {
    return exception.issues.map((issue: ZodExceptionIssue) => {
      const path = issue.path.map(String).join('.') || 'key'

      const arrayIndex = issue.path.findIndex((segment) => typeof segment === 'number')

      if (arrayIndex !== -1) {
        const position = issue.path[arrayIndex]
        const property = [...issue.path.slice(0, arrayIndex), ...issue.path.slice(arrayIndex + 1)].join('.') || 'key'

        return `array position: ${String(position)}, property: ${property}: ${issue.message}`
      }

      if (issue.code === 'custom' && issue.params) {
        return `${issue.params.key}: ${issue.message}. Expected: ${issue.params.expected}`
      }

      return `${path}: ${issue.message}`
    })
  }

  private formatAxiosError(exception: AxiosError): string[] {
    if (ObjectUtils.reach(exception, (o) => o.response.data)) {
      const responseData = ObjectUtils.reach(exception, (o) => o.response.data) as AnyType
      if (typeof responseData === 'string') {
        return [responseData]
      }
      if (responseData.message) {
        return Array.isArray(responseData.message) ? responseData.message : [responseData.message]
      }
    }

    return [exception.message || 'External API request failed']
  }

  private formatBaseException(exception: BaseException): string[] {
    const response = exception.getResponse()

    if (Array.isArray(response)) {
      return response as string[]
    }

    if (typeof response === 'object' && response !== null && 'message' in response) {
      const message = (response as { message: string | string[] }).message
      return Array.isArray(message) ? message : [message]
    }

    return [exception.message || 'An unexpected error occurred']
  }

  private getStatus(exception: BaseException): number {
    if (exception instanceof ZodExceptionType) {
      return ApiBadRequestException.STATUS
    }

    if (exception instanceof HttpException) {
      return exception.getStatus()
    }

    return exception['status'] || ApiInternalServerException.STATUS
  }
}
