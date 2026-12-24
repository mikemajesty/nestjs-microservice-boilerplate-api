/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/logger.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Injectable, InternalServerErrorException } from '@nestjs/common'
import { blue, gray, green, isColorSupported } from 'colorette'
import { PinoRequestConverter } from 'convert-pino-request-to-curl'
import { ServerResponse } from 'http'
import pino, { LevelWithSilent, LogDescriptor, Logger, multistream } from 'pino'
import { pinoHttp } from 'pino-http'
import lokiTransport from 'pino-loki'
import pinoPretty, { PrettyOptions } from 'pino-pretty'
import { QueryFailedError } from 'typeorm'
import { ZodError } from 'zod'

import { DateUtils } from '@/utils/date'
import { WithErrorOperation } from '@/utils/decorators'
import { ApiBadRequestException, ApiInternalServerException, BaseException } from '@/utils/exception'
import { ObjectUtils } from '@/utils/object'
import { ALLOWED_RESPONSE_HEADERS, CORRELATION_ID_HEADER, CorrelationIdField, filterHeaders } from '@/utils/request'
import { RequestContextStore } from '@/utils/request/context'
import { AnyType } from '@/utils/types'

import { name, version } from '../../../package.json'
import { SecretsService } from '../secrets/service'
import { EnvEnum } from '../secrets/types'
import { ILoggerAdapter } from './adapter'
import {
  AppHttpLogger,
  AppHttpLoggerOptions,
  AppLoggerRequest,
  AppLoggerResponse,
  ErrorType,
  LogMessageOptions
} from './types'

@Injectable()
@WithErrorOperation()
export class LoggerService implements ILoggerAdapter {
  static log(message: string) {
    if (SecretsService.Environment === EnvEnum.TEST) return
    const timestamp = DateUtils.toISOString(DateUtils.currentInstant())
    const correlationId = RequestContextStore.getCurrent()?.correlationId
    const requestIdentifier = correlationId ? ` [${correlationId}]` : ''
    // eslint-disable-next-line no-console
    console.log(`${gray('TRACE')} [${timestamp}]: [${blue(name)}]${requestIdentifier} ${green(message)}`)
  }

  private app!: string

  logger!: AppHttpLogger

  async connect<T = LevelWithSilent>(logLevel: T): Promise<void> {
    const pinoLogger = pino(
      {
        level: (logLevel as LevelWithSilent) ?? ('trace' as LevelWithSilent)
      },
      multistream([
        {
          level: 'trace',
          stream: pinoPretty(this.getPinoConfig())
        },
        {
          level: 'info',
          stream: lokiTransport({
            host: process.env.LOKI_URL as string,
            labels: { job: name, env: process.env.NODE_ENV as EnvEnum, version },
            batching: { interval: this.getLokiInterval() }
          })
        }
      ])
    )
    this.logger = pinoHttp(this.getPinoHttpConfig(pinoLogger))
  }

  setApplication(app: string): void {
    this.app = app
  }

  log(message: string): void {
    LoggerService.log(message)
  }

  debug({ message, metadata = {} }: LogMessageOptions): void {
    const logMetadata = this.getLogMetadata(metadata)
    this.logger.logger.debug([logMetadata, gray(message)].find(Boolean), gray(message))
  }

  info({ message, metadata = {} }: LogMessageOptions): void {
    const logMetadata = this.getLogMetadata(metadata)
    this.logger.logger.info([logMetadata, message].find(Boolean), message)
  }

  warn(input: LogMessageOptions): void {
    const { message, metadata = {} } = input
    const logMetadata = this.getLogMetadata(metadata)
    const finalMessage = typeof input === 'string' ? input : message
    this.logger.logger.warn([logMetadata, finalMessage].find(Boolean), finalMessage)
  }

  error(error: ErrorType, message?: string): void {
    const errorResponse = this.getErrorResponse(error)

    const extractResponse = () => {
      if (error instanceof BaseException) {
        return {
          statusCode: error.statusCode,
          message: ObjectUtils.reach(error, (o) => o.message),
          ...error?.metadata
        }
      }

      return errorResponse?.value()
    }

    const response = extractResponse()

    const messages = [message, ObjectUtils.reach(response, (o) => o.message, error.message)].find(Boolean)

    if (error?.name === QueryFailedError.name) {
      Object.assign(error, { parameters: undefined })
    }

    const typeError =
      error?.name === ZodError.name ? ApiBadRequestException.name : (error?.name ?? ApiInternalServerException.name)

    this.logger.logger.error(
      {
        ...response,
        operation: ObjectUtils.reach(error, (o) => o.operation),
        type: typeError,
        createdAt: DateUtils.toISOString(DateUtils.currentInstant()),
        application: this.app,
        stack: error.stack?.replace(/\s+/g, ' ').trim(),
        ...error?.metadata,
        message: this.getMessage(messages),
        event: 'application.error'
      },
      typeError
    )
  }

  private getMessage(messages: string | string[]): string[] {
    if (Array.isArray(messages)) {
      return messages
    }
    if (messages.includes(`\n`)) {
      const message = messages.split('\n')
      return message
    }

    if (typeof messages === 'object') {
      return [JSON.stringify(messages)]
    }

    return [messages]
  }

  fatal(error: ErrorType, message?: string): void {
    const messages = [error.message, message].find(Boolean)

    const type = error?.name ?? BaseException.name
    const typeError = [type, error?.name === 'ZodError' ? ApiBadRequestException.name : error?.name].find(Boolean)

    this.logger.logger.fatal(
      {
        message: typeof messages === 'string' ? [messages] : messages,
        operation: error?.operation,
        type: typeError,
        [CORRELATION_ID_HEADER]: this.getCorrelationId(error),
        createdAt: DateUtils.toISOString(DateUtils.currentInstant()),
        application: this.app,
        stack: error.stack?.replace(/\s+/g, ' ').trim(),
        event: 'application.error'
      },
      typeError
    )
    process.exit(1)
  }

  private getPinoConfig(): PrettyOptions {
    return {
      colorize: isColorSupported,
      levelFirst: true,
      ignore: 'pid,hostname',
      messageFormat: (log: LogDescriptor, messageKey: string) => {
        const message = log[String(messageKey)]
        if (this.app) {
          return `[${blue(this.app)}] ${message}`
        }

        return message
      },
      customPrettifiers: {
        time: () => {
          return `[${DateUtils.toISOString(DateUtils.currentInstant())}]`
        }
      }
    }
  }

  private getPinoHttpConfig(pinoLogger: Logger): AppHttpLoggerOptions {
    return {
      logger: pinoLogger,
      quietReqLogger: true,
      customSuccessMessage: (_req, res) =>
        `HTTP request ${res.statusCode >= 400 ? 'failed' : 'completed'} with status code: ${res.statusCode}`,
      customErrorMessage: (_req, res) => {
        return `HTTP request failed with status code: ${res.statusCode}`
      },
      customAttributeKeys: {
        req: 'request',
        res: 'response',
        err: 'error',
        responseTime: 'timeTaken',
        reqId: `requestId`
      },
      serializers: {
        err: pino.stdSerializers.err,
        req: (request) => {
          const isProduction = SecretsService.Environment === EnvEnum.PRD
          return {
            method: request.method,
            curl: PinoRequestConverter.getCurl(request, {
              anonymizedFields: ['password', 'cpf'],
              excludeHeaders: isProduction ? [`authorization`] : []
            })
          }
        },
        res: (request) => {
          Object.assign(request, { headers: filterHeaders(request.headers, ALLOWED_RESPONSE_HEADERS) })
          return request
        }
      },
      customProps: (req: AppLoggerRequest, res: ServerResponse): object => {
        const { correlationId, requestId, traceId } = RequestContextStore.getCurrent()
        const url = new URL(req.url as string, `${req.protocol}://${req.headers.host}`)
        const path = `${url.origin}${url.pathname}`

        return {
          event: res.statusCode >= 400 ? 'http.request.failed' : 'http.request.completed',
          operation: Reflect.get(req, ObjectUtils.nameOf<BaseException>(`operation`)),
          observability: {
            correlationId,
            requestId,
            traceId
          },
          application: this.app,
          path,
          createdAt: DateUtils.toISOString(DateUtils.currentInstant())
        }
      },
      customLogLevel: (_req: AppLoggerRequest, res: AppLoggerResponse, error?: Error): pino.LevelWithSilent => {
        if ([res.statusCode >= 400, error].some(Boolean)) {
          return 'error'
        }

        if (res.statusCode >= 300 && res.statusCode < 400) {
          return 'silent'
        }

        return 'info'
      }
    }
  }

  private getErrorResponse(error: ErrorType): AnyType {
    const isFunction = typeof error?.getResponse === 'function'
    return [
      {
        conditional: typeof error === 'string',
        value: () => new InternalServerErrorException(error).getResponse()
      },
      {
        conditional: isFunction && typeof error.getResponse() === 'string',
        value: () =>
          new BaseException(
            error.getResponse() as string,
            [error.getStatus(), error['status']].find(Boolean)
          ).getResponse()
      },
      {
        conditional: isFunction && typeof error.getResponse() === 'object',
        value: () => error?.getResponse()
      },
      {
        conditional: [error?.name === Error.name, error?.name == TypeError.name].some(Boolean),
        value: () => new InternalServerErrorException(error.message).getResponse()
      }
    ].find((c) => c.conditional)
  }

  private getCorrelationId(error: string | CorrelationIdField): string | undefined {
    const correlationId = RequestContextStore.getCurrent().correlationId

    if (typeof error === 'string') {
      return correlationId as string
    }

    return correlationId ?? error[CORRELATION_ID_HEADER]
  }

  private getLogMetadata(metadata: LogMessageOptions['metadata'] = {}): NonNullable<LogMessageOptions['metadata']> {
    const correlationId = RequestContextStore.getCurrent().correlationId

    return {
      ...metadata,
      ...(correlationId ? { [CORRELATION_ID_HEADER]: correlationId } : {}),
      createdAt: DateUtils.toISOString(DateUtils.currentInstant())
    }
  }

  private getLokiInterval(): number | undefined {
    const env = process.env.NODE_ENV as EnvEnum
    if (env === EnvEnum.PRD) {
      return 5
    }

    return 1
  }
}
