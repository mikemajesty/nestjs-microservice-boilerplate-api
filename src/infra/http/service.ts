/**
 * Experimental: same `IHttpAdapter` as `HttpService`, with retries run by a `@nestjs/resilience`
 * `RetryPolicy` instead of `axios-retry`. Not wired into `HttpModule`; it exists to check whether
 * the package covers every behavior of the current HTTP client (see the shared integration suite).
 *
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/http.md
 */
import { RetryPolicy } from '@nestjs/resilience'
import type { AxiosInstance, AxiosRequestConfig, AxiosResponse, CreateAxiosDefaults } from 'axios'
import axios from 'axios'
import axiosBetterStacktrace from 'axios-better-stacktrace'
import https from 'https'

import type { CustomAxiosError } from '@/utils/axios'
import { AxiosUtils } from '@/utils/axios'
import { ByteSize } from '@/utils/byte-size'
import { DEFAULT_RETRY_STATUS, NETWORK_RETRY_CODES } from '@/utils/http-status'
import { ObjectUtils } from '@/utils/object'
import { Deadline } from '@/utils/request/deadline'
import { TimeoutBudget } from '@/utils/request/timeout-budget'

import type { ILoggerAdapter } from '../logger'
import type { IHttpAdapter, IHttpBuilder } from './adapter'
import { HttpBuilder } from './http-builder'

const RETRY_DELAY_BUDGET_FRACTION = 0.8

export class HttpResilienceService implements IHttpAdapter {
  static readonly DEFAULT_MAX_RESPONSE_SIZE_BYTES = ByteSize.fromMegabytes(10)

  static readonly DEFAULT_MAX_REQUEST_SIZE_BYTES = ByteSize.fromMegabytes(10)

  private axios: AxiosInstance

  constructor(
    private readonly loggerService: ILoggerAdapter,
    options: CreateAxiosDefaults = {}
  ) {
    const defaults: CreateAxiosDefaults = {
      proxy: false,
      httpsAgent: new https.Agent({ keepAlive: true }),
      timeout: TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
      maxContentLength: HttpResilienceService.DEFAULT_MAX_RESPONSE_SIZE_BYTES,
      maxBodyLength: HttpResilienceService.DEFAULT_MAX_REQUEST_SIZE_BYTES
    }

    this.axios = axios.create(ObjectUtils.mergeShallow(defaults, options))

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
    return new HttpBuilder(this.axios, undefined, (config) => this.send(config))
  }

  private async send(config: AxiosRequestConfig): Promise<AxiosResponse> {
    this.warnUnlimitedPayloadSize(config)

    const { 'axios-retry': retryInput, ...requestConfig } = config
    const retries = retryInput?.retries ?? 0

    if (retries <= 0) return this.axios(requestConfig)

    const context = this.createRetryContext({ config: requestConfig, retryInput, retries })
    const policy = this.createRetryPolicy(context)

    try {
      return await policy.execute(({ signal, attempt }) => this.executeAttempt({ context, signal, attempt }))
    } catch (error) {
      this.warnRetryExhausted(context, error)
      throw error
    }
  }

  private createRetryContext({ config, retryInput, retries }: CreateRetryContextInput): RetryContext {
    return {
      config,
      retries,
      retryableStatus: retryInput?.status ?? DEFAULT_RETRY_STATUS,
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

    if (naturalDelay >= remainingBudget) {
      this.warnRetryBudgetExhausted({ error, context, remainingBudget, nextRetryDelay: naturalDelay, retryAfter })
      return false
    }

    context.nextDelayMs = Math.min(naturalDelay, remainingBudget * RETRY_DELAY_BUDGET_FRACTION)

    return true
  }

  private getRemainingBudgetMs(context: RetryContext): number {
    const remaining = context.configuredBudget - (Date.now() - context.operationStartedAt)
    const deadline = Deadline.getCurrent()

    return deadline ? Math.min(remaining, deadline.remainingMs()) : remaining
  }

  private executeAttempt({ context, signal, attempt }: ExecuteAttemptInput): Promise<AxiosResponse> {
    if (attempt === 1) {
      return this.axios({
        ...context.config,
        timeout: context.config.timeout,
        signal
      })
    }
    const timeout = Math.min(context.config.timeout ?? Infinity, Math.max(1, this.getRemainingBudgetMs(context)))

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
    this.loggerService.warn({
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
    this.loggerService.warn({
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

  private warnRetryExhausted(context: RetryContext, error: unknown): void {
    if (!context.lastRetryScheduled) return

    const axiosError = error as CustomAxiosError

    this.loggerService.warn({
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

    this.loggerService.warn({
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
  retryInput: AxiosRequestConfig['axios-retry'] | undefined
  retries: number
}

type ExecuteAttemptInput = { context: RetryContext; signal: AbortSignal; attempt: number }
