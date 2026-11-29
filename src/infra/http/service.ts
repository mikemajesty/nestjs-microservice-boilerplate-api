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

// Largest share of the remaining retry budget that a single backoff delay may use.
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
    // Once per operation, not per attempt.
    this.warnUnlimitedPayloadSize(config)

    const { 'axios-retry': retryInput, ...requestConfig } = config
    const retries = retryInput?.retries ?? 0

    if (retries <= 0) return this.axios(requestConfig)

    const operationStartedAt = Date.now()
    const retryableStatus = retryInput?.status ?? DEFAULT_RETRY_STATUS
    const configuredBudget = Math.min(
      retryInput?.retryBudgetMs ?? TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
      TimeoutBudget.DEPENDENCY_TIMEOUT_MS
    )

    const getRemainingBudgetMs = (): number => {
      const remaining = configuredBudget - (Date.now() - operationStartedAt)
      const deadline = Deadline.getCurrent()
      return deadline ? Math.min(remaining, deadline.remainingMs()) : remaining
    }

    // `retryIf` decides and picks the delay; `backoff` (called right after it) returns that delay.
    // `attempt` is 1-based and is the attempt that just failed (same value in `retryIf` and `backoff`).
    let nextDelayMs = 0
    // `backoff` is not called on the final failed attempt, so `retryIf` records whether the last
    // possible retry was actually scheduled; the `catch` uses it to log "attempts exhausted".
    let lastRetryScheduled = false

    const policy = new RetryPolicy({
      name: 'http',
      attempts: retries + 1,
      retryIf: (error, attempt) => {
        const axiosError = error as CustomAxiosError
        if (AxiosUtils.getPayloadLimitExceeded(axiosError)) return false

        const isNetworkError = NETWORK_RETRY_CODES.includes(axiosError.code as string)
        if (!isNetworkError && !retryableStatus.includes(AxiosUtils.extractErrorStatus(axiosError))) return false

        const remainingBudget = getRemainingBudgetMs()
        const retryAfter = AxiosUtils.parseRetryAfterMs(axiosError.response?.headers?.['retry-after'])
        const naturalDelay = retryAfter ?? Math.random() * 2 ** attempt * 1000

        // A retry is worth scheduling only if the natural delay fits the remaining budget.
        if (naturalDelay >= remainingBudget) {
          this.loggerService.warn({
            message: 'Retry budget exhausted',
            metadata: {
              code: 'HTTP_RETRY_BUDGET_EXHAUSTED',
              cause: AxiosUtils.toLogCause(axiosError),
              remainingBudget,
              nextRetryDelay: naturalDelay,
              retryAfter,
              url: requestConfig.url,
              method: requestConfig.method?.toUpperCase()
            }
          })
          return false
        }

        nextDelayMs = Math.min(naturalDelay, remainingBudget * RETRY_DELAY_BUDGET_FRACTION)
        // `attempt === retries` means this schedules the last allowed retry; if it fails, `last` is true.
        if (attempt === retries) lastRetryScheduled = true
        return true
      },
      backoff: (attempt, error) => {
        const axiosError = error as CustomAxiosError

        this.loggerService.warn({
          message: `Retry scheduled: attempt ${attempt}`,
          metadata: {
            code: 'HTTP_RETRY_SCHEDULED',
            cause: AxiosUtils.toLogCause(axiosError),
            delayMs: Math.round(nextDelayMs),
            status: AxiosUtils.extractErrorStatus(axiosError),
            statusText: ObjectUtils.reach(axiosError, (e) => e.response.data.message) ?? axiosError.message,
            url: requestConfig.url,
            method: requestConfig.method?.toUpperCase()
          }
        })

        return nextDelayMs
      }
    })

    try {
      return await policy.execute(({ signal, attempt }) => {
        // Retries get whatever is left of the budget as their timeout (the first attempt keeps its own).
        const timeout =
          attempt === 1
            ? requestConfig.timeout
            : Math.min(requestConfig.timeout ?? Infinity, Math.max(1, getRemainingBudgetMs()))
        return this.axios({ ...requestConfig, timeout, signal })
      })
    } catch (error) {
      if (lastRetryScheduled) {
        const axiosError = error as CustomAxiosError
        this.loggerService.warn({
          message: `All retry attempts failed after ${retries} retries`,
          metadata: {
            code: 'HTTP_RETRY_ATTEMPTS_EXHAUSTED',
            cause: AxiosUtils.toLogCause(axiosError),
            url: requestConfig.url,
            method: requestConfig.method?.toUpperCase(),
            status: AxiosUtils.extractErrorStatus(axiosError)
          }
        })
      }
      throw error
    }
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
