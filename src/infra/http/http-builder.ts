/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/http.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { HttpStatus } from '@nestjs/common'
import { CircuitOpenError, isClientError } from '@nestjs/resilience'
import type { AxiosInstance, AxiosRequestConfig } from 'axios'
import { isCancel } from 'axios'

import type { CustomAxiosError } from '@/utils/axios'
import { AxiosUtils } from '@/utils/axios'
import {
  ApiBadGatewayException,
  ApiInternalServerException,
  ApiPayloadTooLargeException,
  ApiRequestCancelledException,
  ApiServiceUnavailableException,
  ApiTimeoutException,
  BaseException,
  toApiException
} from '@/utils/exception'
import { CLIENT_TIMEOUT_CODES, CONNECTION_REFUSED_CODE } from '@/utils/http-status'
import { ObjectUtils } from '@/utils/object'
import { CORRELATION_ID_HEADER, TRACE_ID_HEADER } from '@/utils/request'
import { type RequestContext, RequestContextStore } from '@/utils/request/context'
import { Deadline, REQUEST_DEADLINE_HEADER, type RequestDeadline } from '@/utils/request/deadline'
import { TimeoutBudget } from '@/utils/request/timeout-budget'
import type { BaseZodType, InferSchema } from '@/utils/schema'

import type { IHttpBuilder } from './adapter'
import type {
  HttpCircuitBreakerInput,
  HttpData,
  HttpFallbackInput,
  HttpMethod,
  HttpRetryInput,
  HttpSend
} from './types'

export class HttpBuilder<Response = unknown, FallbackData = Response> implements IHttpBuilder<Response, FallbackData> {
  private requestConfig: HttpBuilderRequestConfig

  constructor(
    private readonly axiosInstance: AxiosInstance,
    private readonly send: HttpSend = ({ config }) => axiosInstance(config),
    requestConfig?: HttpBuilderRequestConfig
  ) {
    this.requestConfig = HttpBuilder.cloneConfig(
      requestConfig ?? {
        method: 'GET',
        url: '',
        headers: {},
        axiosConfig: {},
        propagateAuth: false
      }
    )
  }

  get<NextResponse = Response>(url: string, config?: AxiosRequestConfig): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.send, this.requestConfig)
    builder.requestConfig.method = 'GET'
    builder.requestConfig.url = url
    builder.requestConfig.data = undefined
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }

    return builder
  }

  post<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.send, this.requestConfig)
    builder.requestConfig.method = 'POST'
    builder.requestConfig.url = url
    builder.requestConfig.data = data
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }

    return builder
  }

  put<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.send, this.requestConfig)
    builder.requestConfig.method = 'PUT'
    builder.requestConfig.url = url
    builder.requestConfig.data = data
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }

    return builder
  }

  patch<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.send, this.requestConfig)
    builder.requestConfig.method = 'PATCH'
    builder.requestConfig.url = url
    builder.requestConfig.data = data
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }

    return builder
  }

  delete<NextResponse = Response>(url: string, config?: AxiosRequestConfig): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.send, this.requestConfig)
    builder.requestConfig.method = 'DELETE'
    builder.requestConfig.url = url
    builder.requestConfig.data = undefined
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }

    return builder
  }

  headers(headers: Record<string, string>): this {
    const builder = this.clone()
    builder.requestConfig.headers = { ...builder.requestConfig.headers, ...headers }
    return builder
  }

  header(key: string, value: string): this {
    const builder = this.clone()
    builder.requestConfig.headers[key] = value
    return builder
  }

  timeout(ms: number): this {
    if (!Number.isSafeInteger(ms) || ms <= 0) {
      throw new ApiInternalServerException({
        message: `timeout: expected a positive integer number of milliseconds, received ${ms}`,
        metadata: { code: `HTTP_INVALID_TIMEOUT` }
      })
    }
    const builder = this.clone()
    builder.requestConfig.axiosConfig.timeout = ms
    return builder
  }

  maxResponseSize(bytes: number): this {
    const builder = this.clone()
    builder.requestConfig.axiosConfig.maxContentLength = toAxiosSizeLimit(bytes, 'maxResponseSize')
    return builder
  }

  maxRequestSize(bytes: number): this {
    const builder = this.clone()
    builder.requestConfig.axiosConfig.maxBodyLength = toAxiosSizeLimit(bytes, 'maxRequestSize')
    return builder
  }

  retry({ retries, retryStatusCodes, retryBudgetMs }: HttpRetryInput): this {
    if (!Number.isSafeInteger(retries) || retries < 0) {
      throw new ApiInternalServerException({
        message: `retry: expected a non-negative integer number of retries, received ${retries}`,
        metadata: { retries, retryStatusCodes, retryBudgetMs, code: `HTTP_RETRY_INVALID_RETRIES` }
      })
    }
    if (retryBudgetMs !== undefined && (!Number.isSafeInteger(retryBudgetMs) || retryBudgetMs <= 0)) {
      throw new ApiInternalServerException({
        message: `retry: expected a positive integer number of milliseconds, received ${retryBudgetMs}`,
        metadata: { retries, retryStatusCodes, retryBudgetMs, code: 'HTTP_RETRY_INVALID_BUDGET' }
      })
    }
    if (retryStatusCodes?.some((status) => !Number.isSafeInteger(status) || status < 100 || status > 599)) {
      throw new ApiInternalServerException({
        message: 'retry: expected retry status codes to be integers between 100 and 599',
        metadata: { retries, retryStatusCodes, retryBudgetMs, code: 'HTTP_RETRY_INVALID_STATUS_CODES' }
      })
    }

    const builder = this.clone()
    const retryConfig = { ...builder.requestConfig.retryConfig, retries }

    if (retryStatusCodes !== undefined) retryConfig.retryStatusCodes = [...retryStatusCodes]
    if (retryBudgetMs !== undefined) retryConfig.retryBudgetMs = retryBudgetMs

    builder.requestConfig.retryConfig = retryConfig
    return builder
  }

  circuitBreaker(input: HttpCircuitBreakerInput): this {
    if (typeof input.name !== 'string' || !input.name.trim()) {
      throw new ApiInternalServerException({
        message: 'circuitBreaker: expected a non-empty name',
        metadata: { name: input.name, code: 'HTTP_CIRCUIT_BREAKER_INVALID_NAME' }
      })
    }

    const builder = this.clone()
    builder.requestConfig.circuitBreakerConfig = {
      ...input,
      slidingWindow: input.slidingWindow ? { ...input.slidingWindow } : undefined
    }
    return builder
  }

  fallback(input: HttpFallbackInput<FallbackData>): this {
    if (
      input.timeoutMs !== undefined &&
      (!Number.isSafeInteger(input.timeoutMs) || input.timeoutMs <= 0 || input.timeoutMs > 2_147_483_647)
    ) {
      throw new ApiInternalServerException({
        message: `fallback: expected a positive integer number of milliseconds, received ${input.timeoutMs}`,
        metadata: { timeoutMs: input.timeoutMs, code: 'HTTP_FALLBACK_INVALID_TIMEOUT' }
      })
    }

    const builder = this.clone()
    builder.requestConfig.fallback = input
    return builder
  }

  propagateAuthorization(): this {
    const builder = this.clone()
    builder.requestConfig.propagateAuth = true
    return builder
  }

  schema<Schema extends BaseZodType>(schema: Schema): HttpBuilder<InferSchema<Schema>, InferSchema<Schema>> {
    const builder = new HttpBuilder<InferSchema<Schema>, InferSchema<Schema>>(
      this.axiosInstance,
      this.send,
      this.requestConfig
    )
    builder.requestConfig.responseSchema = schema

    return builder
  }

  async execute(): Promise<Response> {
    const startedAt = performance.now()
    const elapsedMs: ElapsedMs = () => Math.round(performance.now() - startedAt)

    const requestContext = RequestContextStore.getCurrent()
    const deadline = Deadline.getCurrent()
    const fallback = this.requestConfig.fallback && { ...this.requestConfig.fallback }
    const callerSignal = this.getCallerAbortSignal()

    const headers = this.buildHeaders(requestContext, deadline)

    if (deadline && TimeoutBudget.getDependencyRemainingMs(deadline) <= 0) {
      throw this.createDeadlineExceededException({
        elapsedMs,
        message: 'Request deadline exceeded before calling the dependency'
      })
    }

    const result = await this.send({
      config: {
        ...this.requestConfig.axiosConfig,
        timeout: this.resolveTimeoutMs(deadline),
        method: this.requestConfig.method,
        url: this.requestConfig.url,
        data: this.requestConfig.data,
        headers
      },
      retry: this.requestConfig.retryConfig,
      circuitBreaker: this.requestConfig.circuitBreakerConfig
    }).then(
      (response) => ({ kind: 'response' as const, response }),
      async (error) => {
        const isCancellationError = isCancel(error)
        const isCallerCancelled = callerSignal?.aborted ?? false

        if (fallback && !isCancellationError && !isCallerCancelled) {
          // The handler sees the converted exception, never the raw Axios error with its request config.
          const handlerError = this.convertToApiException(error as CustomAxiosError, elapsedMs())
          const shouldHandleError = fallback.handleIf
            ? fallback.handleIf(handlerError)
            : this.shouldFallbackByDefault(error as CustomAxiosError)

          if (shouldHandleError) {
            const data = await this.executeFallback({
              fallback,
              error,
              handlerError,
              deadline,
              elapsedMs,
              callerSignal
            })
            return { kind: 'fallback' as const, data }
          }
        }

        throw this.convertToApiException(
          error as CustomAxiosError,
          elapsedMs(),
          isCancellationError || isCallerCancelled
        )
      }
    )

    if (result.kind === 'fallback') return result.data

    return this.parseResponse(result.response.data, result.response.status, elapsedMs)
  }

  private clone(): this {
    return new HttpBuilder(this.axiosInstance, this.send, this.requestConfig) as this
  }

  private static cloneConfig(config: HttpBuilderRequestConfig): HttpBuilderRequestConfig {
    const { retryConfig, circuitBreakerConfig } = config

    return {
      ...config,
      headers: { ...config.headers },
      axiosConfig: { ...config.axiosConfig },
      retryConfig: retryConfig && { ...retryConfig },
      circuitBreakerConfig: circuitBreakerConfig && {
        ...circuitBreakerConfig,
        slidingWindow: circuitBreakerConfig.slidingWindow && { ...circuitBreakerConfig.slidingWindow }
      }
    }
  }

  // Request size errors are our own bug, not a dependency failure: a fallback would hide them.
  private shouldFallbackByDefault(error: CustomAxiosError): boolean {
    return !isClientError(error) && AxiosUtils.getPayloadLimitExceeded(error) !== 'request'
  }

  private async executeFallback({
    fallback,
    error,
    handlerError,
    deadline,
    elapsedMs,
    callerSignal
  }: ExecuteFallbackInput): Promise<Response> {
    const controller = new AbortController()
    const signals = [controller.signal]
    const fallbackTimeout = this.resolveFallbackTimeout({ deadline, timeoutMs: fallback.timeoutMs })

    if (callerSignal?.aborted) {
      throw this.convertToApiException(error as CustomAxiosError, elapsedMs(), true)
    }

    if (callerSignal) signals.push(callerSignal)

    const signal = AbortSignal.any(signals)
    const runFallback = (): Promise<Response> =>
      Promise.resolve(fallback.handler(handlerError, { signal })).then((data) =>
        this.parseFallbackResponse({ data, elapsedMs })
      )

    if (fallbackTimeout.timeoutMs <= 0 && fallbackTimeout.reason === 'deadline') {
      throw this.createDeadlineExceededException({
        elapsedMs,
        message: 'Request deadline exceeded before running fallback'
      })
    }

    const fallbackResult = this.raceFallbackWithCallerSignal({
      fallbackResult: runFallback(),
      callerSignal,
      controller,
      requestError: error,
      elapsedMs
    })
    const result = await this.raceFallbackWithTimeout({
      fallbackResult,
      timeoutMs: fallbackTimeout.timeoutMs,
      timeoutReason: fallbackTimeout.reason,
      controller,
      elapsedMs
    })

    if (callerSignal?.aborted) {
      throw this.convertToApiException(error as CustomAxiosError, elapsedMs(), true)
    }

    return result
  }

  private raceFallbackWithCallerSignal<T>({
    fallbackResult,
    callerSignal,
    controller,
    requestError,
    elapsedMs
  }: RaceFallbackWithCallerSignalInput<T>): Promise<T> {
    if (!callerSignal) return fallbackResult

    const callerAborted = new Promise<never>((_, reject) => {
      const onAbort = () => {
        controller.abort()
        reject(this.convertToApiException(requestError as CustomAxiosError, elapsedMs(), true))
      }

      // Add the listener first, then check aborted to avoid a TOCTOU race where
      // an abort fires between the check and the addEventListener.
      callerSignal.addEventListener('abort', onAbort, { once: true })

      if (callerSignal.aborted) {
        onAbort()
      }

      fallbackResult.then(
        () => callerSignal.removeEventListener('abort', onAbort),
        () => callerSignal.removeEventListener('abort', onAbort)
      )
    })

    return Promise.race([fallbackResult, callerAborted])
  }

  private raceFallbackWithTimeout<T>({
    fallbackResult,
    timeoutMs,
    timeoutReason,
    controller,
    elapsedMs
  }: RaceFallbackWithTimeoutInput<T>): Promise<T> {
    const timeoutExceeded = new Promise<never>((_, reject) => {
      const timeout = setTimeout(() => {
        controller.abort()
        if (timeoutReason === 'deadline') {
          reject(
            this.createDeadlineExceededException({
              elapsedMs,
              message: 'Request deadline exceeded while running fallback'
            })
          )
          return
        }

        reject(
          this.createFallbackTimeoutException({
            elapsedMs,
            timeoutMs
          })
        )
      }, timeoutMs)

      fallbackResult.then(
        () => clearTimeout(timeout),
        () => clearTimeout(timeout)
      )
    })

    return Promise.race([fallbackResult, timeoutExceeded])
  }

  private buildHeaders(requestContext: ReturnType<typeof RequestContextStore.getCurrent>, deadline?: Deadline) {
    const headers: Record<string, string> = {
      ...this.getPropagationHeaders(requestContext),
      ...(this.requestConfig.axiosConfig.headers as Record<string, string>),
      ...this.requestConfig.headers
    }

    if (!deadline) return headers

    // Header names are case-insensitive: drop any caller-provided variant before setting ours.
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase() === REQUEST_DEADLINE_HEADER) delete headers[name]
    }

    headers[REQUEST_DEADLINE_HEADER] = String(TimeoutBudget.getPropagatedDeadline(deadline))
    return headers
  }

  private resolveFallbackTimeout({ deadline, timeoutMs }: ResolveFallbackTimeoutInput): ResolveFallbackTimeoutOutput {
    const limitMs = timeoutMs ?? TimeoutBudget.DEPENDENCY_TIMEOUT_MS

    if (!deadline) return { timeoutMs: limitMs, reason: 'fallback' }

    const remainingMs = TimeoutBudget.getDependencyRemainingMs(deadline)

    if (remainingMs <= limitMs) return { timeoutMs: remainingMs, reason: 'deadline' }

    return { timeoutMs: limitMs, reason: 'fallback' }
  }

  private getCallerAbortSignal(): AbortSignal | undefined {
    const signal = this.requestConfig.axiosConfig.signal

    if (signal instanceof AbortSignal) return signal

    return undefined
  }

  private createDeadlineExceededException({
    elapsedMs,
    message
  }: CreateDeadlineExceededExceptionInput): ApiTimeoutException {
    return new ApiTimeoutException({
      message,
      metadata: {
        operation: `${this.constructor.name}.createDeadlineExceededException`,
        duration: elapsedMs(),
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        code: 'REQUEST_DEADLINE_EXPIRED'
      }
    })
  }

  private createFallbackTimeoutException({
    elapsedMs,
    timeoutMs
  }: CreateFallbackTimeoutExceptionInput): ApiTimeoutException {
    return new ApiTimeoutException({
      message: `Fallback timed out after ${timeoutMs}ms`,
      metadata: {
        operation: `${this.constructor.name}.createFallbackTimeoutException`,
        duration: elapsedMs(),
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        timeoutMs,
        code: 'HTTP_FALLBACK_TIMEOUT'
      }
    })
  }

  private async parseResponse(data: unknown, status: number, elapsedMs: ElapsedMs): Promise<Response> {
    const { responseSchema } = this.requestConfig

    if (!responseSchema) return data as Response

    const result = await responseSchema.safeParseAsync(data)

    if (result.success) return result.data as Response

    throw new ApiBadGatewayException({
      message: 'Dependency response does not match the expected schema',
      metadata: {
        operation: `${this.constructor.name}.parseResponse`,
        duration: elapsedMs(),
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        status,
        upstreamIssues: result.error.issues,
        code: 'RESPONSE_SCHEMA_VALIDATOR_NOT_MATCH'
      }
    })
  }

  private async parseFallbackResponse({ data, elapsedMs }: ParseFallbackResponseInput): Promise<Response> {
    const { responseSchema } = this.requestConfig

    if (!responseSchema) return data as Response

    const result = await responseSchema.safeParseAsync(data)

    if (result.success) return result.data as Response

    throw new ApiInternalServerException({
      message: 'Fallback response does not match the expected schema',
      metadata: {
        operation: `${this.constructor.name}.parseFallbackResponse`,
        duration: elapsedMs(),
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        fallbackIssues: result.error.issues,
        code: 'HTTP_FALLBACK_SCHEMA_VALIDATOR_NOT_MATCH'
      }
    })
  }
  private resolveTimeoutMs(deadline: RequestDeadline | undefined): number {
    const configuredTimeout =
      this.requestConfig.axiosConfig.timeout ??
      this.axiosInstance.defaults.timeout ??
      TimeoutBudget.DEPENDENCY_TIMEOUT_MS

    if (!deadline) return configuredTimeout

    const remainingMs = TimeoutBudget.getDependencyRemainingMs(deadline)
    return configuredTimeout > 0 ? Math.min(configuredTimeout, remainingMs) : remainingMs
  }

  private getStatusWithoutResponse(error: CustomAxiosError): number {
    if (CLIENT_TIMEOUT_CODES.includes(error.code as string)) return ApiTimeoutException.STATUS
    if (error.code === CONNECTION_REFUSED_CODE) return ApiServiceUnavailableException.STATUS

    const payloadLimit = AxiosUtils.getPayloadLimitExceeded(error)

    if (payloadLimit === 'request') return ApiPayloadTooLargeException.STATUS
    if (payloadLimit === 'response') return ApiBadGatewayException.STATUS

    return ApiInternalServerException.STATUS
  }

  private getPropagationHeaders(context: RequestContext | undefined): Record<string, string> {
    const headers: Record<string, string> = {}

    if (context?.correlationId) {
      headers[CORRELATION_ID_HEADER] = context.correlationId
    }

    if (context?.traceId) {
      headers[TRACE_ID_HEADER] = context.traceId
    }

    if (this.requestConfig.propagateAuth && context?.authorization) {
      headers.authorization = context.authorization
    }

    return headers
  }

  private convertToApiException(error: unknown, duration: number, isCancelled = false): BaseException {
    if (isCancelled) {
      return new ApiRequestCancelledException({
        message: 'Request was cancelled',
        metadata: {
          operation: `${this.constructor.name}.convertToApiException`,
          duration,
          url: this.requestConfig.url,
          method: this.requestConfig.method,
          code: 'REQUEST_CANCELLED'
        }
      })
    }

    if (error instanceof CircuitOpenError) {
      return new ApiServiceUnavailableException({
        message: error.message,
        metadata: {
          operation: `${this.constructor.name}.convertToApiException`,
          duration,
          url: this.requestConfig.url,
          method: this.requestConfig.method,
          upstreamStatus: ApiServiceUnavailableException.STATUS,
          policy: this.requestConfig.circuitBreakerConfig?.name ?? error.policy,
          retryAfterMs: error.retryAfterMs,
          cause: error,
          code: 'CIRCUIT_OPEN'
        }
      })
    }

    if (error instanceof BaseException) return error

    const axiosError = error as CustomAxiosError
    const upstreamStatus = ObjectUtils.reach(
      axiosError,
      (e) => e.response.status,
      this.getStatusWithoutResponse(axiosError)
    )
    const message = AxiosUtils.extractErrorMessage(axiosError)

    // 401/403 with a propagated user token: the client needs to know to re-authenticate.
    // Without propagateAuth, or without a user token in the context, these are our own
    // dependency credentials being invalid/expired -> 503.
    const requestContext = RequestContextStore.getCurrent()
    const sentUserToken = this.requestConfig.propagateAuth && Boolean(requestContext?.authorization)
    const keepAuthStatus = sentUserToken && [401, 403].includes(upstreamStatus)
    const status = keepAuthStatus ? upstreamStatus : (UPSTREAM_STATUS_TRANSLATION[upstreamStatus] ?? upstreamStatus)

    return toApiException({
      status,
      message,
      metadata: {
        operation: `${this.constructor.name}.convertToApiException`,
        duration,
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        upstreamStatus,
        cause: {
          code: axiosError.code,
          curl: axiosError.curl,
          message: axiosError.message,
          status: axiosError.response?.status,
          statusText: axiosError.response?.statusText
        },
        code: axiosError.code?.toString() ?? 'HTTP_DEPENDENCY_ERROR'
      }
    })
  }
}

// Upstream statuses that would mislead our own client if forwarded as is.
// A dependency rate-limiting us means we are unavailable, not that our client is being limited.
// 401/403 mean our credentials to the dependency are invalid/expired,
// not that the caller's session is invalid (unless we propagate the user's token).
const UPSTREAM_STATUS_TRANSLATION: Record<number, number> = {
  [HttpStatus.UNAUTHORIZED]: ApiServiceUnavailableException.STATUS,
  [HttpStatus.FORBIDDEN]: ApiServiceUnavailableException.STATUS,
  [HttpStatus.TOO_MANY_REQUESTS]: ApiServiceUnavailableException.STATUS
}

const toAxiosSizeLimit = (bytes: number, method: string): number => {
  if (bytes === Infinity || bytes === -1) return -1

  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw new ApiInternalServerException({
      message: `${method}: expected a positive integer number of bytes, Infinity or -1, received ${bytes}`,
      metadata: { code: `HTTP_INVALID_SIZE_LIMIT` }
    })
  }

  return bytes
}

type HttpBuilderRequestConfig = {
  method: HttpMethod
  url: string
  data?: HttpData
  headers: Record<string, string>
  axiosConfig: AxiosRequestConfig
  retryConfig?: HttpRetryInput
  circuitBreakerConfig?: HttpCircuitBreakerInput
  propagateAuth?: boolean
  responseSchema?: BaseZodType
  fallback?: HttpFallbackInput<unknown>
}

type ExecuteFallbackInput = {
  fallback: HttpFallbackInput<unknown>
  error: unknown
  handlerError: BaseException
  deadline: RequestDeadline | undefined
  elapsedMs: ElapsedMs
  callerSignal: AbortSignal | undefined
}

type RaceFallbackWithCallerSignalInput<T> = {
  fallbackResult: Promise<T>
  callerSignal: AbortSignal | undefined
  controller: AbortController
  requestError: unknown
  elapsedMs: ElapsedMs
}

type RaceFallbackWithTimeoutInput<T> = {
  fallbackResult: Promise<T>
  timeoutMs: number
  timeoutReason: FallbackTimeoutReason
  controller: AbortController
  elapsedMs: ElapsedMs
}

type FallbackTimeoutReason = 'deadline' | 'fallback'

type ResolveFallbackTimeoutInput = {
  deadline: RequestDeadline | undefined
  timeoutMs: number | undefined
}

type ResolveFallbackTimeoutOutput = {
  timeoutMs: number
  reason: FallbackTimeoutReason
}

type CreateDeadlineExceededExceptionInput = {
  elapsedMs: ElapsedMs
  message: string
}

type CreateFallbackTimeoutExceptionInput = {
  elapsedMs: ElapsedMs
  timeoutMs: number
}

type ParseFallbackResponseInput = {
  data: unknown
  elapsedMs: ElapsedMs
}

type ElapsedMs = () => number
