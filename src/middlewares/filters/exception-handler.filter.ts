/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/middlewares/exception-handler.filter.md
 */
import { ArgumentsHost, Catch, ExceptionFilter as AppExceptionFilter, HttpException } from '@nestjs/common'
import { SpanStatusCode } from '@opentelemetry/api'
import { AxiosError } from 'axios'
import { FastifyReply } from 'fastify'

import { ILoggerAdapter } from '@/infra/logger/adapter'
import { DateUtils } from '@/utils/date'
import { ApiBadRequestException, ApiErrorType, ApiInternalServerException, BaseException } from '@/utils/exception'
import { DefaultErrorMessage } from '@/utils/http-status'
import { ObjectUtils } from '@/utils/object'
import { AppFastifyRequest, TRACEID_HEADER } from '@/utils/request'
import { ZodException } from '@/utils/schema'
import { AnyType } from '@/utils/types'

@Catch()
export class ExceptionHandlerFilter implements AppExceptionFilter {
  constructor(private readonly loggerService: ILoggerAdapter) {}

  catch(exception: BaseException, host: ArgumentsHost): void {
    const context = host.switchToHttp()
    const response = context.getResponse<FastifyReply>()
    const request = context.getRequest<AppFastifyRequest>()

    const status = this.getStatus(exception)

    const requestId = request.id
    exception[TRACEID_HEADER] = [exception?.[TRACEID_HEADER], requestId].find(Boolean) as string
    const telemetryId = request.tracing?.span?.spanContext?.().traceId

    response.code(status)

    const rawRequest = Object.assign(request.raw, {
      id: request.id,
      context: request.context,
      protocol: request.protocol
    })

    this.loggerService.logger(rawRequest, response.raw)

    if (telemetryId) {
      Object.assign(exception, {
        parameters: {
          ...exception?.parameters,
          telemetryId
        }
      })
    }

    this.logError(exception)
    this.finishTracing(request, exception, status)
    const message = this.getErrorMessage(exception, status)

    const errorResponse: ApiErrorType = {
      error: {
        code: exception?.parameters?.code,
        status,
        [TRACEID_HEADER]: exception[TRACEID_HEADER],
        context: exception.context ?? ObjectUtils.reach(exception, (o) => o.parameters.context),
        details: ObjectUtils.reach(exception, (o) => o.parameters.details),
        name: exception.name || ObjectUtils.reach(exception, (o) => o.constructor.name, Error.name),
        message,
        timestamp: DateUtils.build({ format: 'yyyy-MM-dd HH:mm:ss', type: 'iso' }),
        path: request.url
      }
    }

    response.send(errorResponse)
  }

  private logError(exception: BaseException): void {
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

    if (exception instanceof ZodException) {
      return this.formatZodErrors(exception)
    }

    if (exception instanceof AxiosError) {
      return this.formatAxiosError(exception)
    }

    return this.formatBaseException(exception)
  }

  private formatZodErrors(exception: ZodException): string[] {
    return exception.issues.map((issue: AnyType) => {
      const isUnrecognizedKeys = issue.code === 'unrecognized_keys'

      const path = isUnrecognizedKeys
        ? (issue as ZodUnrecognizedKeysIssue).keys?.join('.')
        : issue.path?.join('.') || 'key'

      const arrayPositionMatch = /^\d+/.exec(path)
      if (arrayPositionMatch?.[0]) {
        const position = Number(arrayPositionMatch[0])
        const property = path.replace(/^\d+\./, '')
        return `array position: ${position}, property: ${property}: ${issue.message.toLowerCase()}`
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
    if (exception instanceof ZodException) {
      return ApiBadRequestException.STATUS
    }

    if (exception instanceof HttpException) {
      return exception.getStatus()
    }

    return exception['status'] || ApiInternalServerException.STATUS
  }
}

type ZodUnrecognizedKeysIssue = {
  code: 'unrecognized_keys'
  keys: string[]
  path: (string | number)[]
  message: string
}
