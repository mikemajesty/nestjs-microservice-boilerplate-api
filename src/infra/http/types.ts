/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/http.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { CircuitBreakerOptions } from '@nestjs/resilience'
import type { AxiosRequestConfig, AxiosResponse } from 'axios'

import type { BaseException } from '@/utils/exception'
import type { OmitProperties } from '@/utils/types'

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

export type HttpData = Record<string, unknown> | string | number | boolean | null | undefined

export type HttpCircuitBreakerInput = OmitProperties<CircuitBreakerOptions, 'name'> & { name: string }

export type CircuitBreakerEvent =
  | { type: 'circuit-open'; name: string; from: 'closed' | 'half-open'; to: 'open' }
  | { type: 'circuit-half-open'; name: string; from: 'open'; to: 'half-open' }
  | { type: 'circuit-closed'; name: string; from: 'open' | 'half-open'; to: 'closed' }
  | { type: 'circuit-rejected'; name: string; retryAfterMs: number }

/**
 * Input for configuring HTTP request retries.
 */
export type HttpRetryInput = {
  /**
   * The number of times to retry the request.
   */
  retries: number
  /**
   * The HTTP status codes that should trigger a retry. Defaults to `DEFAULT_RETRY_STATUS`.
   */
  retryStatusCodes?: number[]
  /**
   * Maximum time in milliseconds for the retry operation, including backoff delays.
   * Defaults to `DEPENDENCY_TIMEOUT_MS`. Must be a positive integer.
   */
  retryBudgetMs?: number
}

export type HttpSendInput = {
  config: AxiosRequestConfig
  retry: HttpRetryInput | undefined
  circuitBreaker: HttpCircuitBreakerInput | undefined
}

/** Callback used by the HTTP builder to send a configured request. */
export type HttpSend = (input: HttpSendInput) => Promise<AxiosResponse>

/**s
 * Input for configuring a fallback result after an HTTP request fails.
 */
export type HttpFallbackInput<FallbackInput> = {
  /**
   * Whether the fallback should handle the given error, already converted to a project exception.
   * Defaults to handling errors other than client errors.
   */
  handleIf?: (error: BaseException) => boolean
  /**
   * Maximum time in milliseconds to wait for fallback processing, including response schema validation.
   * Defaults to `DEPENDENCY_TIMEOUT_MS`, and is always capped by the remaining
   * request deadline when one is active. Must be a positive integer.
   */
  timeoutMs?: number
  /**
   * Returns the fallback input. When `.schema()` is configured, this value is
   * validated and transformed before being returned.
   */
  handler: (error: BaseException, context: HttpFallbackContext) => FallbackInput | PromiseLike<FallbackInput>
}

export type HttpFallbackContext = {
  /**
   * Aborted when the caller cancels, the request deadline expires, or the
   * fallback timeout is reached. Handlers should pass this signal to cancellable work.
   */
  signal: AbortSignal
}
