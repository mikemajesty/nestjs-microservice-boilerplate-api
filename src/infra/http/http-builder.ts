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
  ApiServiceUnavailableException,
  ApiTimeoutException,
  BaseException,
  exceptionFromStatus
} from '@/utils/exception'
import { CLIENT_TIMEOUT_CODES, CONNECTION_REFUSED_CODE } from '@/utils/http-status'
import { ObjectUtils } from '@/utils/object'
import { TRACEID_HEADER } from '@/utils/request'
import { type RequestContext, RequestContextStore } from '@/utils/request/context'
import { Deadline, REQUEST_DEADLINE_HEADER, type RequestDeadline } from '@/utils/request/deadline'
import { TimeoutBudget } from '@/utils/request/timeout-budget'
import type { BaseZodType, InferSchema, InferSchemaInput } from '@/utils/schema'

import type { IHttpBuilder } from './adapter'
import type { HttpCircuitBreakerInput, HttpData, HttpFallbackInput, HttpMethod, HttpRetryInput, HttpSend } from './types'

export class HttpBuilder<Response = unknown, FallbackData = Response> implements IHttpBuilder<Response, FallbackData> {
  private requestConfig: HttpBuilderRequestConfig

  constructor(
    private readonly axiosInstance: AxiosInstance,
    private readonly send: HttpSend = ({ config }) => axiosInstance(config),
    requestConfig?: HttpBuilderRequestConfig
  ) {
    if (requestConfig) {
      this.requestConfig = {
        ...requestConfig,
        headers: { ...requestConfig.headers },
        axiosConfig: { ...requestConfig.axiosConfig },
        retryConfig: requestConfig.retryConfig ? { ...requestConfig.retryConfig } : undefined,
        circuitBreakerConfig: requestConfig.circuitBreakerConfig
          ? ({
              ...requestConfig.circuitBreakerConfig,
              slidingWindow: requestConfig.circuitBreakerConfig.slidingWindow
                ? { ...requestConfig.circuitBreakerConfig.slidingWindow }
                : undefined
            } as HttpCircuitBreakerInput)
          : undefined
      }
      return
    }

    this.requestConfig = {
      method: 'GET',
      url: '',
      headers: {},
      axiosConfig: {},
      propagateAuth: false
    }
  }

  get<NextResponse = Response>(url: string, config?: AxiosRequestConfig): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.send, this.requestConfig)
    builder.requestConfig.method = 'GET'
    builder.requestConfig.url = url
    builder.requestConfig.data = undefined
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }
    builder.requestConfig.responseSchema = undefined
    builder.requestConfig.fallback = undefined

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
    builder.requestConfig.responseSchema = undefined
    builder.requestConfig.fallback = undefined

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
    builder.requestConfig.responseSchema = undefined
    builder.requestConfig.fallback = undefined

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
    builder.requestConfig.responseSchema = undefined
    builder.requestConfig.fallback = undefined

    return builder
  }

  delete<NextResponse = Response>(url: string, config?: AxiosRequestConfig): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.send, this.requestConfig)
    builder.requestConfig.method = 'DELETE'
    builder.requestConfig.url = url
    builder.requestConfig.data = undefined
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }
    builder.requestConfig.responseSchema = undefined
    builder.requestConfig.fallback = undefined

    return builder
  }

  headers(headers: Record<string, string>): this {
    this.requestConfig.headers = { ...this.requestConfig.headers, ...headers }
    return this
  }

  header(key: string, value: string): this {
    this.requestConfig.headers[`${key}`] = value
    return this
  }

  timeout(ms: number): this {
    if (!Number.isSafeInteger(ms) || ms <= 0) {
      throw new ApiInternalServerException({
        message: `timeout: expected a positive integer number of milliseconds, received ${ms}`,
        metadata: { code: `HTTP_INVALID_TIMEOUT` }
      })
    }
    this.requestConfig.axiosConfig.timeout = ms
    return this
  }

  maxResponseSize(bytes: number): this {
    this.requestConfig.axiosConfig.maxContentLength = toAxiosSizeLimit(bytes, 'maxResponseSize')
    return this
  }

  maxRequestSize(bytes: number): this {
    this.requestConfig.axiosConfig.maxBodyLength = toAxiosSizeLimit(bytes, 'maxRequestSize')
    return this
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

    const retryConfig = { ...this.requestConfig.retryConfig, retries }

    if (retryStatusCodes !== undefined) retryConfig.retryStatusCodes = retryStatusCodes
    if (retryBudgetMs !== undefined) retryConfig.retryBudgetMs = retryBudgetMs

    this.requestConfig.retryConfig = retryConfig
    return this
  }

  circuitBreaker(input: HttpCircuitBreakerInput): this {
    if (typeof input.name !== 'string' || !input.name.trim()) {
      throw new ApiInternalServerException({
        message: 'circuitBreaker: expected a non-empty name',
        metadata: { name: input.name, code: 'HTTP_CIRCUIT_BREAKER_INVALID_NAME' }
      })
    }

    this.requestConfig.circuitBreakerConfig = {
      ...input,
      slidingWindow: input.slidingWindow ? { ...input.slidingWindow } : undefined
    }
    return this
  }

  fallback(input: HttpFallbackInput<FallbackData>): this {
    if (input.timeoutMs !== undefined && (!Number.isSafeInteger(input.timeoutMs) || input.timeoutMs <= 0)) {
      throw new ApiInternalServerException({
        message: `fallback: expected a positive integer number of milliseconds, received ${input.timeoutMs}`,
        metadata: { timeoutMs: input.timeoutMs, code: 'HTTP_FALLBACK_INVALID_TIMEOUT' }
      })
    }

    this.requestConfig.fallback = input
    return this
  }

  propagateAuthorization(): this {
    this.requestConfig.propagateAuth = true
    return this
  }

  schema<Schema extends BaseZodType>(schema: Schema): HttpBuilder<InferSchema<Schema>, InferSchemaInput<Schema>> {
    const builder = new HttpBuilder<InferSchema<Schema>, InferSchemaInput<Schema>>(
      this.axiosInstance,
      this.send,
      this.requestConfig
    )
    builder.requestConfig.responseSchema = schema

    return builder
  }

  async execute(): Promise<Response> {
    const startTime = Date.now()
    const requestContext = RequestContextStore.getCurrent()
    const deadline = Deadline.getCurrent()
    const fallback = this.requestConfig.fallback ? { ...this.requestConfig.fallback } : undefined
    const callerSignal = this.getCallerAbortSignal()

    const headers = {
      ...this.getPropagationHeaders(requestContext, deadline),
      ...this.requestConfig.headers
    }

    if (deadline) {
      for (const headerName of Object.keys(headers)) {
        if (headerName.toLowerCase() === REQUEST_DEADLINE_HEADER) {
          delete headers[headerName]
        }
      }

      headers[REQUEST_DEADLINE_HEADER] = String(TimeoutBudget.getPropagatedDeadline(deadline))
    }

    if (deadline && TimeoutBudget.getDependencyRemainingMs(deadline) <= 0) {
      throw this.createDeadlineExceededException({
        startTime,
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
          const handlerError = this.convertToApiException(error as CustomAxiosError, Date.now() - startTime)
          const shouldHandleError = fallback.handleIf
            ? fallback.handleIf(handlerError)
            : this.shouldFallbackByDefault(error as CustomAxiosError)

          if (shouldHandleError) {
            const fallbackData = await this.executeFallback({
              fallback,
              error,
              handlerError,
              deadline,
              startTime,
              callerSignal
            })
            return { kind: 'fallback' as const, data: fallbackData }
          }
        }

        const duration = Date.now() - startTime
        throw this.convertToApiException(error as CustomAxiosError, duration)
      }
    )

    if (result.kind === 'fallback') {
      return result.data
    }

    return this.parseResponse(result.response.data, result.response.status, startTime)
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
    startTime,
    callerSignal
  }: ExecuteFallbackInput): Promise<Response> {
    const controller = new AbortController()
    const signals = [controller.signal]
    const fallbackTimeout = this.resolveFallbackTimeout({ deadline, timeoutMs: fallback.timeoutMs })

    if (callerSignal?.aborted) {
      throw this.convertToApiException(error as CustomAxiosError, Date.now() - startTime)
    }

    if (callerSignal) signals.push(callerSignal)

    const signal = AbortSignal.any(signals)
    const runFallback = (): Promise<Response> =>
      Promise.resolve(fallback.handler(handlerError, { signal })).then((data) =>
        this.parseFallbackResponse({ data, startTime })
      )

    if (fallbackTimeout.timeoutMs <= 0 && fallbackTimeout.reason === 'deadline') {
      throw this.createDeadlineExceededException({
        startTime,
        message: 'Request deadline exceeded before running fallback'
      })
    }

    const fallbackResult = this.raceFallbackWithCallerSignal({
      fallbackResult: runFallback(),
      callerSignal,
      controller,
      requestError: error,
      startTime
    })
    const result = await this.raceFallbackWithTimeout({
      fallbackResult,
      timeoutMs: fallbackTimeout.timeoutMs,
      timeoutReason: fallbackTimeout.reason,
      controller,
      startTime
    })

    if (callerSignal?.aborted) {
      throw this.convertToApiException(error as CustomAxiosError, Date.now() - startTime)
    }

    return result
  }

  private raceFallbackWithCallerSignal<T>({
    fallbackResult,
    callerSignal,
    controller,
    requestError,
    startTime
  }: RaceFallbackWithCallerSignalInput<T>): Promise<T> {
    if (!callerSignal) return fallbackResult

    if (callerSignal.aborted) {
      controller.abort()
      return Promise.reject(this.convertToApiException(requestError as CustomAxiosError, Date.now() - startTime))
    }

    const callerAborted = new Promise<never>((_, reject) => {
      const onAbort = () => {
        controller.abort()
        reject(this.convertToApiException(requestError as CustomAxiosError, Date.now() - startTime))
      }

      callerSignal.addEventListener('abort', onAbort, { once: true })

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
    startTime
  }: RaceFallbackWithTimeoutInput<T>): Promise<T> {
    const timeoutExceeded = new Promise<never>((_, reject) => {
      const timeout = setTimeout(() => {
        controller.abort()
        if (timeoutReason === 'deadline') {
          reject(
            this.createDeadlineExceededException({
              startTime,
              message: 'Request deadline exceeded while running fallback'
            })
          )
          return
        }

        reject(
          this.createFallbackTimeoutException({
            startTime,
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
    startTime,
    message
  }: CreateDeadlineExceededExceptionInput): ApiTimeoutException {
    return new ApiTimeoutException({
      message,
      metadata: {
        context: this.constructor.name,
        duration: Date.now() - startTime,
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        code: 'REQUEST_DEADLINE_EXPIRED'
      }
    })
  }

  private createFallbackTimeoutException({
    startTime,
    timeoutMs
  }: CreateFallbackTimeoutExceptionInput): ApiTimeoutException {
    return new ApiTimeoutException({
      message: `Fallback timed out after ${timeoutMs}ms`,
      metadata: {
        context: this.constructor.name,
        duration: Date.now() - startTime,
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        timeoutMs,
        code: 'HTTP_FALLBACK_TIMEOUT'
      }
    })
  }

  private async parseResponse(data: unknown, status: number, startTime: number): Promise<Response> {
    const { responseSchema } = this.requestConfig

    if (!responseSchema) return data as Response

    const result = await responseSchema.safeParseAsync(data)

    if (result.success) return result.data as Response

    throw new ApiBadGatewayException({
      message: 'Dependency response does not match the expected schema',
      metadata: {
        context: this.constructor.name,
        duration: Date.now() - startTime,
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        status,
        upstreamIssues: result.error.issues,
        code: 'RESPONSE_SCHEMA_VALIDATOR_NOT_MATCH'
      }
    })
  }

  private async parseFallbackResponse({ data, startTime }: ParseFallbackResponseInput): Promise<Response> {
    const { responseSchema } = this.requestConfig

    if (!responseSchema) return data as Response

    const result = await responseSchema.safeParseAsync(data)

    if (result.success) return result.data as Response

    throw new ApiInternalServerException({
      message: 'Fallback response does not match the expected schema',
      metadata: {
        context: this.constructor.name,
        duration: Date.now() - startTime,
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        fallbackIssues: result.error.issues,
        code: 'HTTP_FALLBACK_SCHEMA_VALIDATOR_NOT_MATCH'
      }
    })
  }
  private resolveTimeoutMs(deadline: RequestDeadline | undefined): number {
    const configuredTimeout =
      this.requestConfig.axiosConfig.timeout ||
      this.axiosInstance.defaults.timeout ||
      TimeoutBudget.DEPENDENCY_TIMEOUT_MS

    return deadline ? Math.min(configuredTimeout, TimeoutBudget.getDependencyRemainingMs(deadline)) : configuredTimeout
  }

  private getStatusWithoutResponse(error: CustomAxiosError): number {
    if (CLIENT_TIMEOUT_CODES.includes(error.code as string)) return ApiTimeoutException.STATUS
    if (error.code === CONNECTION_REFUSED_CODE) return ApiServiceUnavailableException.STATUS

    const payloadLimit = AxiosUtils.getPayloadLimitExceeded(error)

    if (payloadLimit === 'request') return ApiPayloadTooLargeException.STATUS
    if (payloadLimit === 'response') return ApiBadGatewayException.STATUS

    return ApiInternalServerException.STATUS
  }

  private getPropagationHeaders(
    context: RequestContext | undefined,
    deadline: RequestDeadline | undefined
  ): Record<string, string> {
    const headers: Record<string, string> = {}

    if (context?.[TRACEID_HEADER]) {
      headers[TRACEID_HEADER] = context[TRACEID_HEADER]
    }

    if (deadline) {
      headers[REQUEST_DEADLINE_HEADER] = String(deadline.expiresAt)
    }

    if (this.requestConfig.propagateAuth && context?.authorization) {
      headers.authorization = context.authorization
    }

    return headers
  }

  private convertToApiException(error: unknown, duration: number): BaseException {
    if (error instanceof CircuitOpenError) {
      return new ApiServiceUnavailableException({
        message: error.message,
        metadata: {
          context: this.constructor.name,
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

    return exceptionFromStatus({
      status: UPSTREAM_STATUS_TRANSLATION[upstreamStatus] ?? upstreamStatus,
      message,
      metadata: {
        context: this.constructor.name,
        duration,
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        upstreamStatus,
        cause: { ...axiosError, config: undefined, response: undefined, request: undefined },
        code: axiosError.code?.toString() ?? 'HTTP_DEPENDENCY_ERROR'
      }
    })
  }
}

// Upstream statuses that would mislead our own client if forwarded as is.
// A dependency rate-limiting us means we are unavailable, not that our client is being limited.
const UPSTREAM_STATUS_TRANSLATION: Record<number, number> = {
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
  startTime: number
  callerSignal: AbortSignal | undefined
}

type RaceFallbackWithCallerSignalInput<T> = {
  fallbackResult: Promise<T>
  callerSignal: AbortSignal | undefined
  controller: AbortController
  requestError: unknown
  startTime: number
}

type RaceFallbackWithTimeoutInput<T> = {
  fallbackResult: Promise<T>
  timeoutMs: number
  timeoutReason: FallbackTimeoutReason
  controller: AbortController
  startTime: number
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
  startTime: number
  message: string
}

type CreateFallbackTimeoutExceptionInput = {
  startTime: number
  timeoutMs: number
}

type ParseFallbackResponseInput = {
  data: unknown
  startTime: number
}
