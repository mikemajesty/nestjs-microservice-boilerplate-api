/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/exception.md
 */
import { HttpException, HttpStatus } from '@nestjs/common'

import { ObjectUtils } from './object'
import { TRACEID_HEADER, type TraceIdField } from './request'
import type { ZodExceptionIssue } from './schema'
import type { AnyType } from './types'

export type ParametersType = {
  [key: string]: AnyType
  /** Identifies where the error occurred, usually in the `ClassName.methodName` format. */
  context?: string
  /**
   * Extra detail about the error, returned to the client in the error response (unlike `cause`, which stays
   * server-side only). Useful when `message` is a short, user-friendly summary (e.g. a translated Zod message)
   * and you still want to expose the full underlying detail for debugging — for example, the complete list of
   * Zod validation issues, or additional explanatory text about what went wrong.
   */
  details?: string[] | ZodExceptionIssue[]
  /** The original error that caused this one, preserved for root-cause debugging (see `Error.cause`). */
  cause?: Error | (unknown & { stack?: string }) | unknown
  /** The human error code */
  code: string | null
}

export type ApiErrorType = {
  error: {
    status: string | number
    context: ParametersType[`context`]
    message: string[]
    details?: ParametersType[`details`]
    name: string
    timestamp: string
    path: string
  } & TraceIdField & { code: ParametersType[`code`] }
}
export class BaseException extends HttpException {
  [TRACEID_HEADER]!: string
  context!: string
  readonly statusCode: number
  readonly code?: string
  readonly parameters!: ParametersType

  constructor(message: MessageType, status: HttpStatus, metadata?: ParametersType) {
    super(message, status)

    const actualProto = new.target.prototype
    this.statusCode = status

    if (metadata) {
      this.parameters = ObjectUtils.clone<ParametersType>({ ...metadata, cause: undefined })
    }

    if (metadata?.context) {
      this.context = metadata.context
    }

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor)
    }

    if (metadata && 'cause' in metadata) {
      const cause = normalizeErrorCause(metadata.cause)

      if ('stack' in cause && typeof cause.stack === 'string') {
        this.stack ??= cause.stack
      }

      this.cause = cause
    }

    Object.setPrototypeOf(this, actualProto)
    this.name = this.constructor.name
  }

  getCause<T>(): T {
    return this.cause as T
  }
}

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

export const normalizeErrorCause = (error: unknown): object => {
  if (error instanceof Error) return error

  if (typeof error === 'object' && error !== null && ('message' in error || 'stack' in error)) {
    return error
  }

  if (typeof error === 'string') {
    return new Error(error)
  }

  if (
    typeof error === 'number' ||
    typeof error === 'boolean' ||
    typeof error === 'bigint' ||
    typeof error === 'symbol'
  ) {
    return new Error(String(error))
  }

  if (error === null || error === undefined) {
    return new Error(`Thrown ${String(error)}`)
  }

  try {
    return new Error(JSON.stringify(error) ?? String(error))
  } catch {
    return new Error(Object.prototype.toString.call(error))
  }
}

export type MetadataDomainException = { identifier?: string; [key: string]: unknown }

export type MessageType = string

/**
 * Normalizes anything thrown into an `Error`, to be used as `cause`. Libraries may throw strings or
 * plain objects; this is the only place a raw `Error` is created for that.
 */
export const toError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)))

export const exceptionFromStatus = (input: ApiExceptionOptions & { status: number }): BaseException => {
  const ExceptionClass = HTTP_STATUS_MAP[input.status] ?? ApiInternalServerException

  const exception = new ExceptionClass({ message: input.message, metadata: input.metadata })

  const cause = ObjectUtils.reach(input, (i) => i.metadata.cause)

  if (cause) {
    exception.cause = normalizeErrorCause(cause)
  }

  return exception
}

const HTTP_STATUS_MAP: Record<number, new ({ message, metadata }: ApiExceptionOptions) => BaseException> = {
  [ApiBadRequestException.STATUS]: ApiBadRequestException,
  [ApiUnauthorizedException.STATUS]: ApiUnauthorizedException,
  [ApiForbiddenException.STATUS]: ApiForbiddenException,
  [ApiNotFoundException.STATUS]: ApiNotFoundException,
  [ApiTimeoutException.STATUS]: ApiTimeoutException,
  [ApiRequestCancelledException.STATUS]: ApiRequestCancelledException,
  [ApiConflictException.STATUS]: ApiConflictException,
  [ApiUnprocessableEntityException.STATUS]: ApiUnprocessableEntityException,
  [ApiServiceUnavailableException.STATUS]: ApiServiceUnavailableException,
  [ApiBadGatewayException.STATUS]: ApiBadGatewayException,
  [ApiInternalServerException.STATUS]: ApiInternalServerException,
  [ApiPayloadTooLargeException.STATUS]: ApiPayloadTooLargeException
}

export type ApiExceptionOptions = {
  message?: MessageType
  metadata?: ParametersType
}
