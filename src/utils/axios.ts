/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/axios.md
 */
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { AxiosError } from 'axios'
import type { IAxiosRetryConfigExtended } from 'axios-retry';
import axiosRetry from 'axios-retry'
import { AxiosConverter } from 'nestjs-convert-to-curl'

import type { ILoggerAdapter } from '@/infra/logger'

import { ApiInternalServerException } from './exception'
import { DEFAULT_RETRY_STATUS, DefaultErrorMessage, NETWORK_RETRY_CODES } from './http-status'
import { ObjectUtils } from './object'
import { Deadline } from './request/deadline'
import { TimeoutBudget } from './request/timeout-budget'

const RESPONSE_SIZE_EXCEEDED_REGEX = /maxContentLength size of -?\d+ exceeded/

const REQUEST_SIZE_EXCEEDED_REGEX = /Request body larger than maxBodyLength limit/

// Largest share of the remaining retry budget that a single backoff delay may use.
const RETRY_DELAY_BUDGET_FRACTION = 0.8

export type PayloadLimit = 'request' | 'response'

const SENSITIVE_CURL_DATA = {
  body: ['password', 'cpf', 'authorization', 'token'],
  headers: ['authorization', 'proxy-authorization', 'cookie', 'x-api-key'],
  query: ['token', 'access_token', 'api_key']
}

export class AxiosUtils {
  static interceptAxiosResponseError = (error: CustomAxiosError): void => {
    if (error.stack) {
      error.stack = error.stack.replace(
        /AxiosError.*node:internal\/process\/task_queues:\d+:\d+\).*axiosBetterStacktrace\.ts:\d+:\d+\)/g,
        ''
      )
    }

    const status = this.extractErrorStatus(error)

    const message = this.extractErrorMessage(error)

    Object.assign(error, {
      message,
      status,
      curl: AxiosConverter.getCurl(error, SENSITIVE_CURL_DATA)
    })
  }

  // Axios reuses ERR_BAD_RESPONSE/ERR_BAD_REQUEST (also used for real 5xx/4xx) for size
  // limits, so the message is the only reliable discriminator.
  static getPayloadLimitExceeded = (error: { message: string; response?: unknown }): PayloadLimit | undefined => {
    if (error.response) return undefined

    if (RESPONSE_SIZE_EXCEEDED_REGEX.test(error.message)) return 'response'
    if (REQUEST_SIZE_EXCEEDED_REGEX.test(error.message)) return 'request'

    return undefined
  }

  // Public so `HttpResilienceService` can reuse the same fallback chain
  // (`response.data.code`, `response.data.error.code`, 100–599 validation).
  static extractErrorStatus(error: CustomAxiosError): number {
    const statusCandidates = [
      ObjectUtils.reach(error, (e) => e.response.status),
      ObjectUtils.reach(error, (e) => e.status),
      ObjectUtils.reach(error, (e) => e.response.data.code),
      ObjectUtils.reach(error, (e) => e.response.data.error.code),
      ApiInternalServerException.STATUS
    ]

    const status = statusCandidates
      .map((candidate) => Number(candidate))
      .find((candidate) => Number.isInteger(candidate) && candidate >= 100 && candidate <= 599)

    return status ?? ApiInternalServerException.STATUS
  }

  private static extractErrorMessage(error: CustomAxiosError): string {
    const messageCandidates = [
      ObjectUtils.reach(error, (e) => e.response.data.description),
      ObjectUtils.reach(error, (e) => e.response.data.error.message),
      ObjectUtils.reach(error, (e) => e.response.data.message),
      ObjectUtils.reach(error, (e) => e.response.statusText),
      ObjectUtils.reach(error, (e) => e.message),
      DefaultErrorMessage[ApiInternalServerException.STATUS]
    ]

    return messageCandidates.find(Boolean) as string
  }

  static requestRetry = ({ axios, logger, status: statusRetry = DEFAULT_RETRY_STATUS }: RequestRetry): void => {
    axiosRetry(axios, {
      shouldResetTimeout: true,
      retries: 0,
      retryBudgetMs: TimeoutBudget.DEPENDENCY_TIMEOUT_MS,

      // `canScheduleRetry` (called from `retryCondition`) already picked the delay that fits the budget.
      retryDelay: (retryCount: number, error: AxiosError | CustomAxiosError) => {
        return error.config?.['axios-retry']?.nextRetryDelayMs ?? this.getRetryDelay(retryCount)
      },

      retryCondition: (error) => {
        if (this.getPayloadLimitExceeded(error)) return false

        const retryConfig = error.config?.['axios-retry']

        if (retryConfig?.retries === undefined || retryConfig.retries <= 0) return false

        const status = this.extractErrorStatus(error as CustomAxiosError)
        const isNetworkError = NETWORK_RETRY_CODES.includes(error.code as string)
        const isRetryableStatus = (retryConfig.status ?? statusRetry).includes(status)

        if (!isNetworkError && !isRetryableStatus) return false

        return this.canScheduleRetry(error, logger)
      },

      // Runs once per retry, after the delay is chosen and before waiting for it.
      onRetry: (retryCount, error, requestConfig) => {
        const axiosError = error as CustomAxiosError
        const delayMs = requestConfig['axios-retry']?.nextRetryDelayMs

        logger.warn({
          message: `Retry scheduled: attempt ${retryCount}`,
          metadata: {
            code: 'HTTP_RETRY_SCHEDULED',
            cause: this.toLogCause(error),
            delayMs: delayMs === undefined ? undefined : Math.round(delayMs),
            status: this.extractErrorStatus(axiosError),
            statusText: ObjectUtils.reach(axiosError, (e) => e.response.data.message) ?? error.message,
            url: requestConfig.url,
            method: requestConfig.method?.toUpperCase()
          }
        })
      },

      onMaxRetryTimesExceeded: (error, retryCount) => {
        logger.warn({
          message: `All retry attempts failed after ${retryCount} retries`,
          metadata: {
            code: 'HTTP_RETRY_ATTEMPTS_EXHAUSTED',
            cause: this.toLogCause(error),
            url: error.config?.url,
            method: error.config?.method?.toUpperCase(),
            status: this.extractErrorStatus(error as CustomAxiosError)
          }
        })
      }
    })

    axios.interceptors.request.use((config) => this.trackRetryOperation(config))
  }

  private static trackRetryOperation = (config: InternalAxiosRequestConfig): InternalAxiosRequestConfig => {
    const retryConfig = config['axios-retry']

    if (!retryConfig?.retryCount) {
      config['axios-retry'] = { ...retryConfig, operationStartedAt: Date.now() }
      return config
    }

    const remainingBudget = Math.max(1, this.getRemainingRetryBudgetMs(retryConfig))
    config.timeout = config.timeout ? Math.min(config.timeout, remainingBudget) : remainingBudget

    return config
  }

  private static getRemainingRetryBudgetMs = (retryConfig: IAxiosRetryConfigExtended | undefined): number => {
    const now = Date.now()
    const configuredBudget = Math.min(
      retryConfig?.retryBudgetMs ?? TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
      TimeoutBudget.DEPENDENCY_TIMEOUT_MS
    )
    const elapsed = now - (retryConfig?.operationStartedAt ?? now)
    const remainingBudget = configuredBudget - elapsed
    const deadline = Deadline.getCurrent()

    return deadline ? Math.min(remainingBudget, deadline.remainingMs()) : remainingBudget
  }

  // Natural backoff with full jitter, uncapped. `canScheduleRetry` caps it after checking that it fits the budget.
  private static getRetryDelay = (retryCount: number): number => {
    return Math.random() * this.getRetryDelayMaximum(retryCount)
  }

  private static getRetryDelayMaximum = (retryCount: number): number => {
    return 2 ** retryCount * 1000
  }

  private static canScheduleRetry = (error: AxiosError | CustomAxiosError, logger: ILoggerAdapter): boolean => {
    const retryConfig = error.config?.['axios-retry']
    const remainingBudget = this.getRemainingRetryBudgetMs(retryConfig)
    const retryAfter = AxiosUtils.parseRetryAfterMs(error.response?.headers?.['retry-after'])
    const naturalDelay = retryAfter ?? this.getRetryDelay((retryConfig?.retryCount ?? 0) + 1)

    // Whether a retry is worth scheduling is decided by the natural delay, not the capped one:
    // if the natural backoff does not fit the remaining budget, give up instead of retrying early.
    if (naturalDelay >= remainingBudget) {
      logger.warn({
        message: 'Retry budget exhausted',
        metadata: {
          code: 'HTTP_RETRY_BUDGET_EXHAUSTED',
          cause: this.toLogCause(error),
          remainingBudget,
          nextRetryDelay: naturalDelay,
          retryAfter,
          url: error.config?.url,
          method: error.config?.method?.toUpperCase()
        }
      })
      return false
    }

    // The delay fits; cap it so a single wait never takes more than RETRY_DELAY_BUDGET_FRACTION of the budget.
    const scheduledDelay = Math.min(naturalDelay, remainingBudget * RETRY_DELAY_BUDGET_FRACTION)
    if (retryConfig) retryConfig.nextRetryDelayMs = scheduledDelay

    return true
  }

  // Never log the AxiosError itself: its toJSON includes `config`, with request headers
  // (the propagated `authorization`, cookies, API keys) and the body. `code` explains
  // network failures (ECONNRESET, ETIMEDOUT, ...) that have no HTTP status.
  // Public so `HttpResilienceService` shares the same redaction rule.
  static toLogCause = (error: AxiosError): Pick<AxiosError, 'name' | 'message' | 'code' | 'stack'> => ({
    name: error.name,
    message: error.message,
    code: error.code,
    stack: error.stack
  })

  // Parses a `Retry-After` header (RFC 9110): delay in seconds or an HTTP-date.
  static parseRetryAfterMs = (header: unknown): number | undefined => {
    if (typeof header !== 'string' || !header.trim()) return undefined

    if (/^\d+$/.test(header.trim())) return Number(header) * 1000

    const date = Date.parse(header)

    return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now())
  }
}

export class CustomAxiosError extends AxiosError<AdditionalAxiosErrorData> {
  data!: {
    message?: string
    code?: number | string
  }
}

declare module 'axios-retry' {
  interface IAxiosRetryConfig {
    operationStartedAt?: number
    nextRetryDelayMs?: number
  }
}

type RequestRetry = {
  status?: number[]
  logger: ILoggerAdapter
  axios: AxiosInstance
}

type AdditionalAxiosErrorData = {
  description?: string
  error?: {
    message?: string
    code?: number | string
  }
  code?: number | string
  message?: string
  status?: number
}
