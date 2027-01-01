/**
 * HTTP adapter implementation using Axios and `@nestjs/resilience` for retries and circuit breaking.
 *
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/http.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import {
  CircuitBreakerPolicy,
  CircuitOpenError,
  isClientError,
  ResiliencePolicy,
  RetryPolicy
} from '@nestjs/resilience'
import type { AxiosInstance, AxiosRequestConfig, AxiosResponse, CreateAxiosDefaults } from 'axios'
import axios from 'axios'
import axiosBetterStacktrace from 'axios-better-stacktrace'
import https from 'https'

import type { CustomAxiosError } from '@/utils/axios'
import { AxiosUtils } from '@/utils/axios'
import { ByteSize } from '@/utils/byte-size'
import { WithErrorOperation } from '@/utils/decorators'
import { ApiInternalServerException } from '@/utils/exception'
import { DEFAULT_RETRY_STATUS, NETWORK_RETRY_CODES } from '@/utils/http-status'
import { ObjectUtils } from '@/utils/object'
import { Deadline } from '@/utils/request/deadline'
import { TimeoutBudget } from '@/utils/request/timeout-budget'
import { OmitProperties } from '@/utils/types'
import { UUIDUtils } from '@/utils/uuid'

import type { ILoggerAdapter } from '../logger'
import type { IHttpAdapter, IHttpBuilder } from './adapter'
import { CircuitBreakerHttpEvents } from './circuit-breaker-events'
import { HttpBuilder } from './http-builder'
import type { HttpCircuitBreakerInput, HttpRetryInput, HttpSendInput } from './types'

const RETRY_DELAY_BUDGET_FRACTION = 0.8

export type HttpResilienceServiceArgs = {
  readonly loggerService: ILoggerAdapter
  readonly circuitBreakerEvents?: CircuitBreakerHttpEvents
  readonly options?: CreateAxiosDefaults
}

@WithErrorOperation()
export class HttpResilienceService implements IHttpAdapter {
  private readonly args!: OmitProperties<HttpResilienceServiceArgs, `options`>

  static readonly DEFAULT_MAX_RESPONSE_SIZE_BYTES = ByteSize.fromMegabytes(10)
  static readonly DEFAULT_MAX_REQUEST_SIZE_BYTES = ByteSize.fromMegabytes(10)

  private axios: AxiosInstance

  private readonly circuitBreakerServiceId = UUIDUtils.v4()
  private readonly circuitBreakers = new Map<string, CircuitBreakerPolicy>()

  constructor(args: HttpResilienceServiceArgs) {
    this.args = {
      circuitBreakerEvents: args.circuitBreakerEvents ?? new CircuitBreakerHttpEvents(args.loggerService),
      loggerService: args.loggerService
    }

    const defaults: CreateAxiosDefaults = {
      proxy: args.options?.proxy ?? false,
      httpsAgent: args.options?.httpsAgent ?? new https.Agent({ keepAlive: true }),
      timeout: TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
      maxContentLength: HttpResilienceService.DEFAULT_MAX_RESPONSE_SIZE_BYTES,
      maxBodyLength: HttpResilienceService.DEFAULT_MAX_REQUEST_SIZE_BYTES
    }

    this.axios = axios.create(ObjectUtils.mergeShallow(defaults, args?.options ?? {}))

    axiosBetterStacktrace(this.axios)

    this.axios.interceptors.response.use(
      (response) => response,
      (error) => {
        AxiosUtils.interceptAxiosResponseError(error)
        return Promise.reject(error)
      }
    )
  }

  request(): IHttpBuilder<unknown> {
    return new HttpBuilder(this.axios, (config) => this.send(config))
  }

  private async send({
    config: requestConfig,
    retry: retryInput,
    circuitBreaker: circuitBreakerInput
  }: HttpSendInput): Promise<AxiosResponse> {
    this.warnUnlimitedPayloadSize(requestConfig)
    const retries = retryInput?.retries ?? 0
    const circuitBreaker = circuitBreakerInput ? this.getCircuitBreaker(circuitBreakerInput) : undefined
    const hasRetryPolicy = retries > 0 || retryInput?.retryBudgetMs !== undefined
    const executionOptions: { signal?: AbortSignal } = {}
    const callerSignal = requestConfig.signal

    if (callerSignal instanceof AbortSignal) executionOptions.signal = callerSignal

    if (!hasRetryPolicy && !circuitBreaker) return this.axios(requestConfig)

    if (!hasRetryPolicy && circuitBreaker) {
      return circuitBreaker.execute(({ signal }) => this.axios({ ...requestConfig, signal }), executionOptions)
    }

    const context = this.createRetryContext({ config: requestConfig, retryInput, retries })
    const retryPolicy = this.createRetryPolicy(context)
    const policy = circuitBreaker ? ResiliencePolicy.wrap(retryPolicy, circuitBreaker) : retryPolicy

    try {
      return await policy.execute(({ signal }) => this.executeAttempt({ context, signal }), executionOptions)
    } catch (error) {
      if (!(error instanceof CircuitOpenError)) this.warnRetryExhausted(context, error)
      throw error
    }
  }

  private getCircuitBreaker(input: HttpCircuitBreakerInput): CircuitBreakerPolicy {
    if (typeof input.name !== 'string' || !input.name.trim()) {
      throw new ApiInternalServerException({
        message: 'circuitBreaker: expected a non-empty name',
        metadata: { name: input.name, code: 'HTTP_CIRCUIT_BREAKER_INVALID_NAME' }
      })
    }

    const internalName = `http:${this.circuitBreakerServiceId}:${input.name}`
    let candidate: CircuitBreakerPolicy
    try {
      candidate = new CircuitBreakerPolicy({
        ...input,
        name: internalName,
        recordIf: input.recordIf ?? this.recordCircuitBreakerOutcome
      })
    } catch (error) {
      throw new ApiInternalServerException({
        message: 'Invalid HTTP circuit breaker configuration.',
        metadata: {
          code: 'HTTP_CIRCUIT_BREAKER_INVALID_OPTIONS',
          name: input.name,
          cause: error
        }
      })
    }

    const existing = this.circuitBreakers.get(input.name)
    if (existing) {
      if (!sameCircuitBreakerOptions(existing.options, candidate.options)) {
        throw new ApiInternalServerException({
          message: `Circuit breaker '${input.name}' was already configured with different options.`,
          metadata: { code: 'HTTP_CIRCUIT_BREAKER_CONFIG_CONFLICT', name: input.name }
        })
      }
      return existing
    }

    this.circuitBreakers.set(input.name, candidate)
    this.args.circuitBreakerEvents!.registerBreaker(candidate.name, input.name)
    return candidate
  }

  private createRetryContext({ config, retryInput, retries }: CreateRetryContextInput): RetryContext {
    return {
      config,
      retries,
      retryableStatus: retryInput?.retryStatusCodes ?? DEFAULT_RETRY_STATUS,
      operationStartedAt: Date.now(),
      configuredBudget: Math.min(
        retryInput?.retryBudgetMs ?? TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
        TimeoutBudget.DEPENDENCY_TIMEOUT_MS
      ),
      nextDelayMs: 0,
      lastRetryScheduled: false
    }
  }

  private createRetryPolicy(context: RetryContext): RetryPolicy {
    return new RetryPolicy({
      name: 'http',
      attempts: context.retries + 1,

      retryIf: (error, attempt) => {
        const axiosError = error as CustomAxiosError

        if (!this.shouldRetry({ error: axiosError, context })) return false

        const shouldRetry = this.calculateRetryDelay({ error: axiosError, attempt, context })

        if (shouldRetry && attempt === context.retries) {
          context.lastRetryScheduled = true
        }

        return shouldRetry
      },

      backoff: (attempt, error) => {
        this.warnRetryScheduled({ error: error as CustomAxiosError, attempt, context })
        return context.nextDelayMs
      }
    })
  }

  private shouldRetry({ error, context }: ShouldRetryInput): boolean {
    if (AxiosUtils.getPayloadLimitExceeded(error)) return false

    const isNetworkError = NETWORK_RETRY_CODES.includes(error.code as string)
    const status = AxiosUtils.extractErrorStatus(error)

    return isNetworkError || context.retryableStatus.includes(status)
  }

  private calculateRetryDelay({ error, attempt, context }: CalculateRetryDelayInput): boolean {
    const remainingBudget = this.getRemainingBudgetMs(context)
    const retryAfter = AxiosUtils.parseRetryAfterMs(error.response?.headers?.['retry-after'])
    const naturalDelay = retryAfter ?? Math.random() * 2 ** attempt * 1000

    const limit = retryAfter === undefined ? remainingBudget : remainingBudget * RETRY_DELAY_BUDGET_FRACTION

    if (naturalDelay >= remainingBudget || naturalDelay > limit) {
      this.warnRetryBudgetExhausted({ error, context, remainingBudget, nextRetryDelay: naturalDelay, retryAfter })
      return false
    }

    context.nextDelayMs = Math.min(naturalDelay, remainingBudget * RETRY_DELAY_BUDGET_FRACTION)

    return true
  }

  private getRemainingBudgetMs(context: RetryContext): number {
    const remaining = context.configuredBudget - (Date.now() - context.operationStartedAt)
    const deadline = Deadline.getCurrent()

    return deadline ? Math.min(remaining, TimeoutBudget.getDependencyRemainingMs(deadline)) : remaining
  }

  private executeAttempt({ context, signal }: ExecuteAttemptInput): Promise<AxiosResponse> {
    const configuredTimeout = context.config.timeout || Infinity
    const remainingBudget = this.getRemainingBudgetMs(context)
    const timeout = Math.min(configuredTimeout, Math.max(1, remainingBudget))

    return this.axios({
      ...context.config,
      timeout,
      signal
    })
  }

  private warnRetryBudgetExhausted({
    context,
    error,
    nextRetryDelay,
    remainingBudget,
    retryAfter
  }: WarnRetryBudgetExhaustedInput): void {
    this.args.loggerService.warn({
      message: 'Retry budget exhausted',
      metadata: {
        code: 'HTTP_RETRY_BUDGET_EXHAUSTED',
        cause: AxiosUtils.toLogCause(error),
        remainingBudget,
        nextRetryDelay,
        retryAfter,
        url: context.config.url,
        method: context.config.method?.toUpperCase()
      }
    })
  }

  private warnRetryScheduled({ attempt, context, error }: WarnRetryScheduledInput): void {
    this.args.loggerService.warn({
      message: `Retry scheduled: attempt ${attempt}`,
      metadata: {
        code: 'HTTP_RETRY_SCHEDULED',
        cause: AxiosUtils.toLogCause(error),
        delayMs: Math.round(context.nextDelayMs),
        status: AxiosUtils.extractErrorStatus(error),
        statusText: ObjectUtils.reach(error, (e) => e.response.data.message) ?? error.message,
        url: context.config.url,
        method: context.config.method?.toUpperCase()
      }
    })
  }

  private readonly recordCircuitBreakerOutcome = (error: unknown): boolean => {
    const isLocalRequestLimit =
      error instanceof Error && AxiosUtils.getPayloadLimitExceeded(error as CustomAxiosError) === 'request'
    return !isLocalRequestLimit && !isClientError(error)
  }

  private warnRetryExhausted(context: RetryContext, error: unknown): void {
    if (!context.lastRetryScheduled) return

    const axiosError = error as CustomAxiosError

    this.args.loggerService.warn({
      message: `All retry attempts failed after ${context.retries} retries`,
      metadata: {
        code: 'HTTP_RETRY_ATTEMPTS_EXHAUSTED',
        cause: AxiosUtils.toLogCause(axiosError),
        url: context.config.url,
        method: context.config.method?.toUpperCase(),
        status: AxiosUtils.extractErrorStatus(axiosError)
      }
    })
  }

  private warnUnlimitedPayloadSize(config: AxiosRequestConfig): void {
    const maxContentLength = config.maxContentLength ?? this.axios.defaults.maxContentLength
    const maxBodyLength = config.maxBodyLength ?? this.axios.defaults.maxBodyLength
    const unlimited = [maxContentLength === -1 && 'response', maxBodyLength === -1 && 'request'].filter(Boolean)

    if (!unlimited.length) return

    this.args.loggerService.warn({
      message: 'HTTP request without payload size limit',
      metadata: {
        code: 'HTTP_PAYLOAD_LIMIT_DISABLED',
        unlimited,
        url: config.url,
        method: config.method?.toUpperCase()
      }
    })
  }
}

const sameCircuitBreakerOptions = (
  first: CircuitBreakerPolicy['options'],
  second: CircuitBreakerPolicy['options']
): boolean =>
  first.failureRateThreshold === second.failureRateThreshold &&
  first.minimumCalls === second.minimumCalls &&
  first.openDuration === second.openDuration &&
  first.halfOpenMaxCalls === second.halfOpenMaxCalls &&
  first.recordIf === second.recordIf &&
  first.slidingWindow.type === second.slidingWindow.type &&
  first.slidingWindow.size === second.slidingWindow.size

type RetryContext = {
  config: AxiosRequestConfig
  retries: number
  retryableStatus: number[]
  operationStartedAt: number
  configuredBudget: number
  nextDelayMs: number
  lastRetryScheduled: boolean
}

type WarnRetryBudgetExhaustedInput = {
  error: CustomAxiosError
  context: RetryContext
  remainingBudget: number
  nextRetryDelay: number
  retryAfter: number | undefined
}

type WarnRetryScheduledInput = { error: CustomAxiosError; attempt: number; context: RetryContext }

type ShouldRetryInput = { error: CustomAxiosError; context: RetryContext }

type CalculateRetryDelayInput = { error: CustomAxiosError; attempt: number; context: RetryContext }

type CreateRetryContextInput = {
  config: AxiosRequestConfig
  retryInput: HttpRetryInput | undefined
  retries: number
}

type ExecuteAttemptInput = { context: RetryContext; signal: AbortSignal }
