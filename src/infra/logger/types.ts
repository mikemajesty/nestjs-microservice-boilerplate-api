/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/logger.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'

import type { HttpLogger, Options, ReqId } from 'pino-http'

import type { BaseException, ParametersType } from '@/utils/exception'
import type { CorrelationIdField } from '@/utils/request'

export type LogMessageOptions = {
  message: string
  metadata?: Omit<ParametersType, `code` | `operation`> & {
    code?: ParametersType[`code`]
    operation?: ParametersType[`operation`]
    cause?: ParametersType[`cause`]
    details?: ParametersType[`details`]
  }
}

export type ErrorType = Error & BaseException

export type AppLoggerRequest = IncomingMessage & {
  id: ReqId
  context?: string
  protocol?: string
  headers: IncomingHttpHeaders & Partial<CorrelationIdField>
}

export type AppLoggerResponse = ServerResponse<IncomingMessage>

export type AppHttpLogger = HttpLogger<AppLoggerRequest, AppLoggerResponse>

export type AppHttpLoggerOptions = Options<AppLoggerRequest, AppLoggerResponse>

export enum LogLevelEnum {
  fatal = 'fatal',
  error = 'error',
  warn = 'warn',
  info = 'info',
  debug = 'debug',
  trace = 'trace',
  silent = 'silent'
}
