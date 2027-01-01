/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/exception.md
 */
import { inspect } from 'node:util'

import { HttpException, HttpStatus } from '@nestjs/common'
import type { $ZodCustomDef } from 'zod/v4/core'

import { ObjectUtils } from './object'
import { CORRELATION_ID_HEADER } from './request/context'
import type { ZodExceptionIssue } from './schema'
import type { AnyType } from './types'

export type ParametersType = {
  [key: string]: AnyType
  /** Identifies where the error occurred, usually in the `ClassName.methodName` format. */
  operation?: string
  /**
   * Extra detail about the error, returned to the client in the error response (unlike `cause`, which stays
   * server-side only). Useful when `message` is a short, user-friendly summary (e.g. a translated Zod message)
   * and you still want to expose the full underlying detail for debugging — for example, the complete list of
   * Zod validation issues, or additional explanatory text about what went wrong.
   */
  details?: string[] | ZodExceptionIssue[] | $ZodCustomDef[`params`][]
  /** The original error that caused this one, preserved for root-cause debugging (see `Error.cause`). */
  cause?: unknown
  /** The human error code */
  code?: string | null
}

export type ApiObservabilityError = {
  /** OpenTelemetry trace ID shared by spans in the distributed trace. */
  traceId: string
  /** Application-level ID used to correlate one operation across components. */
  correlationId: string
  /** OpenTelemetry ID for the specific span handling this operation. */
  spanId: string
  /** ID for this individual HTTP request. */
  requestId: string
}

export type ApiErrorType = {
  error: {
    status: string | number
    message: string[]
    details?: ParametersType[`details`]
    name: string
    timestamp: string
    path: string
  } & { code: ParametersType[`code`] } & { observability: ApiObservabilityError }
}
export class BaseException extends HttpException {
  [CORRELATION_ID_HEADER]!: string
  operation!: string
  readonly statusCode: number
  readonly code?: string
  readonly metadata: ParametersType = {}

  constructor(message: MessageType, status: HttpStatus, metadata?: ParametersType) {
    super(message, status)

    const actualProto = new.target.prototype
    this.statusCode = status

    if (metadata) {
      this.metadata = ObjectUtils.clone<ParametersType>({ ...metadata, cause: undefined })
    }

    if (metadata?.operation) {
      this.operation = metadata.operation
    }

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor)
    }

    if (metadata && 'cause' in metadata) {
      const cause = toError(metadata.cause)

      if ('stack' in cause && typeof cause.stack === 'string') {
        this.stack ??= cause.stack
      }

      this.cause = cause
      delete this.metadata?.cause
    }

    Object.setPrototypeOf(this, actualProto)
    this.name = this.constructor.name
  }

  getCause<T>(): T {
    return this.cause as T
  }

  public get Medatada(): ParametersType {
    return this.metadata
  }
}

const MAX_MESSAGE_LENGTH = 500

export class ApiInternalServerException extends BaseException {
  static STATUS = HttpStatus.INTERNAL_SERVER_ERROR
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiInternalServerException.name, ApiInternalServerException.STATUS, error?.metadata)
  }
}

export class ApiNotFoundException extends BaseException {
  static STATUS = HttpStatus.NOT_FOUND
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiNotFoundException.name, ApiNotFoundException.STATUS, error?.metadata)
  }
}

export class ApiConflictException extends BaseException {
  static STATUS = HttpStatus.CONFLICT
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiConflictException.name, ApiConflictException.STATUS, error?.metadata)
  }
}

export class ApiPreconditionFailedException extends BaseException {
  static STATUS = HttpStatus.PRECONDITION_FAILED
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiPreconditionFailedException.name, ApiPreconditionFailedException.STATUS, error?.metadata)
  }
}

export class ApiUnprocessableEntityException extends BaseException {
  static STATUS = HttpStatus.UNPROCESSABLE_ENTITY
  constructor(error?: ApiExceptionOptions) {
    super(
      error?.message ?? ApiUnprocessableEntityException.name,
      ApiUnprocessableEntityException.STATUS,
      error?.metadata
    )
  }
}

export class ApiUnauthorizedException extends BaseException {
  static STATUS = HttpStatus.UNAUTHORIZED
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiUnauthorizedException.name, ApiUnauthorizedException.STATUS, error?.metadata)
  }
}

export class ApiBadRequestException extends BaseException {
  static STATUS = HttpStatus.BAD_REQUEST
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiBadRequestException.name, ApiBadRequestException.STATUS, error?.metadata)
  }
}

export class ApiForbiddenException extends BaseException {
  static STATUS = HttpStatus.FORBIDDEN
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiForbiddenException.name, ApiForbiddenException.STATUS, error?.metadata)
  }
}

/** Uses the non-standard 499 Client Closed Request status for caller cancellation. */
export class ApiRequestCancelledException extends BaseException {
  static STATUS = 499 as HttpStatus
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiRequestCancelledException.name, ApiRequestCancelledException.STATUS, error?.metadata)
  }
}

export class ApiTimeoutException extends BaseException {
  static STATUS = HttpStatus.REQUEST_TIMEOUT
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiTimeoutException.name, ApiTimeoutException.STATUS, error?.metadata)
  }
}

export class ApiServiceUnavailableException extends BaseException {
  static STATUS = HttpStatus.SERVICE_UNAVAILABLE
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiServiceUnavailableException.name, ApiServiceUnavailableException.STATUS, error?.metadata)
  }
}

export class ApiPayloadTooLargeException extends BaseException {
  static STATUS = HttpStatus.PAYLOAD_TOO_LARGE
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiPayloadTooLargeException.name, ApiPayloadTooLargeException.STATUS, error?.metadata)
  }
}

export class ApiBadGatewayException extends BaseException {
  static STATUS = HttpStatus.BAD_GATEWAY
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiBadGatewayException.name, ApiBadGatewayException.STATUS, error?.metadata)
  }
}

export class ApiNotImplementedException extends BaseException {
  static STATUS = HttpStatus.NOT_IMPLEMENTED
  constructor(error?: ApiExceptionOptions) {
    super(error?.message ?? ApiNotImplementedException.name, ApiNotImplementedException.STATUS, error?.metadata)
  }
}

/**
 * Wraps an error coming from an external HTTP call (e.g. axios) so it can be handled
 * polymorphically alongside native `HttpException`s (`getResponse()`/`getStatus()`),
 * without mutating the original third-party error object.
 */
export class ApiExternalRequestException extends BaseException {
  constructor(status: number, message: MessageType, response: AnyType, metadata?: ParametersType) {
    super(message, status, metadata)
    this.externalResponse = response
  }

  private readonly externalResponse: AnyType

  getResponse(): AnyType {
    return this.externalResponse ?? super.getResponse()
  }
}

export type MetadataDomainException = { identifier?: string } & NoInfer<ParametersType> & { code?: string }

export type MessageType = string

const HTTP_STATUS_MAP = new Map<number, new (options: ApiExceptionOptions) => BaseException>([
  [ApiBadRequestException.STATUS, ApiBadRequestException],
  [ApiUnauthorizedException.STATUS, ApiUnauthorizedException],
  [ApiForbiddenException.STATUS, ApiForbiddenException],
  [ApiNotFoundException.STATUS, ApiNotFoundException],
  [ApiTimeoutException.STATUS, ApiTimeoutException],
  [ApiRequestCancelledException.STATUS, ApiRequestCancelledException],
  [ApiConflictException.STATUS, ApiConflictException],
  [ApiUnprocessableEntityException.STATUS, ApiUnprocessableEntityException],
  [ApiServiceUnavailableException.STATUS, ApiServiceUnavailableException],
  [ApiBadGatewayException.STATUS, ApiBadGatewayException],
  [ApiInternalServerException.STATUS, ApiInternalServerException],
  [ApiPayloadTooLargeException.STATUS, ApiPayloadTooLargeException]
])

export const toApiException = (input: ApiExceptionOptions & { status: number }): BaseException => {
  const ExceptionClass = HTTP_STATUS_MAP.get(input.status) ?? ApiInternalServerException

  const metadata = input.metadata as ParametersType

  const exception = new ExceptionClass({
    ...input,
    message: input.message,
    metadata: { ...metadata, cause: undefined }
  })

  if (metadata?.cause !== undefined) {
    exception.cause = toError(metadata.cause).cause
  }

  return exception
}

export type ApiExceptionOptions = {
  message?: MessageType
  metadata?: ParametersType
}

const hasStringMessage = (value: object): value is { message: string } =>
  'message' in value && typeof (value as { message: unknown }).message === 'string'

/**
 * Converts any thrown value into an `Error`, to be used as `cause` or in logs.
 *
 * An `Error` input is returned as the same instance. Any other value is wrapped,
 * keeping the original in `error.cause`.
 *
 * Note: mutates the returned instance, making `name`, `message`, `stack` and
 * `operation` enumerable when present. They will show up in `JSON.stringify`
 * and object spread, so do not send the result directly in API responses.
 */
export const toError = (error: unknown): Error => exposeProps(normalizeError(error))

/**
 * Normalizes anything thrown into an `Error`, to be used as `cause` or in logs.
 * Never throws. Returns the same instance when the input is already an `Error`;
 * otherwise wraps it and keeps the original value in `error.cause`.
 */
const normalizeError = (error: unknown): Error => {
  if (error instanceof Error) return error

  const wrap = (message: string) => new Error(message.slice(0, MAX_MESSAGE_LENGTH), { cause: error })

  if (typeof error === 'string') return wrap(error)

  if (error === null || error === undefined) return wrap(`Thrown ${String(error)}`)

  if (typeof error === 'function') return wrap(`[Function ${error.name || 'anonymous'}]`)

  if (typeof error === 'number' || typeof error === 'boolean' || typeof error === 'bigint') {
    return wrap(error.toString())
  }

  if (typeof error === 'symbol') return wrap(error.description ?? 'Symbol')

  if (hasStringMessage(error)) return wrap(error.message)

  try {
    return wrap(JSON.stringify(error) ?? inspect(error, { depth: 2 }))
  } catch {
    return wrap(inspect(error, { depth: 2 }))
  }
}

const exposeProps = (error: Error): Error => {
  for (const key of [
    ObjectUtils.nameOf<BaseException>(`name`),
    ObjectUtils.nameOf<BaseException>(`message`),
    ObjectUtils.nameOf<BaseException>(`stack`),
    ObjectUtils.nameOf<BaseException>(`operation`)
  ]) {
    const value = Reflect.get(error, key)
    if (value === undefined) continue

    Reflect.defineProperty(error, key, { value, enumerable: true, writable: true, configurable: true })
  }
  return error
}
