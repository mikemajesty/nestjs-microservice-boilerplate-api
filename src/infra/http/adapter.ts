/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/http.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { AxiosRequestConfig } from 'axios'
import type { Observable } from 'rxjs'

import type { BaseZodType, InferSchema, InferSchemaInput } from '@/utils/schema'

import type { CircuitBreakerEvent, HttpCircuitBreakerInput, HttpData, HttpFallbackInput, HttpRetryInput } from './types'

/**
 * Public event stream for circuit breakers managed by the HTTP module.
 *
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/http.md#breaker-events
 */
export abstract class ICircuitBreakerHttpEvents {
  /**
   * Emits breaker transitions and rejections while at least one consumer is subscribed.
   * The stream does not replay events emitted before subscription.
   */
  abstract readonly events$: Observable<CircuitBreakerEvent>
}

export abstract class IHttpAdapter {
  /**
   * Creates a new HTTP request builder.
   *
   * @returns A new builder instance configured for an HTTP request.
   */
  abstract request(): IHttpBuilder<unknown>
}

/**
 * Fluent builder for configuring and executing HTTP requests.
 *
 * Each HTTP method creates a new builder instance, preserving the existing
 * configuration while isolating subsequent request configurations.
 *
 * Configuration methods modify the current builder instance and support
 * method chaining.
 */
export abstract class IHttpBuilder<Response = unknown, FallbackData = Response> {
  /**
   * Configures a GET request.
   *
   * @param url - The target URL.
   * @param config - Optional Axios request configuration.
   * @returns A new builder instance configured with the GET request.
   */
  abstract get<NextResponse = Response>(
    url: string,
    config?: AxiosRequestConfig
  ): IHttpBuilder<NextResponse, NextResponse>

  /**
   * Configures a POST request.
   *
   * @param url - The target URL.
   * @param data - Optional request payload.
   * @param config - Optional Axios request configuration.
   * @returns A new builder instance configured with the POST request.
   *
   * @remarks
   * POST requests are generally non-idempotent. Use automatic retries with caution
   * to avoid creating duplicate resources or triggering repeated operations.
   */
  abstract post<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): IHttpBuilder<NextResponse, NextResponse>

  /**
   * Configures a PUT request.
   *
   * @param url - The target URL.
   * @param data - Optional request payload.
   * @param config - Optional Axios request configuration.
   * @returns A new builder instance configured with the PUT request.
   *
   * @remarks
   * PUT requests are generally idempotent, but implementations may still produce
   * repeated side effects when the same request is executed multiple times.
   */
  abstract put<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): IHttpBuilder<NextResponse, NextResponse>

  /**
   * Configures a PATCH request.
   *
   * @param url - The target URL.
   * @param data - Optional request payload.
   * @param config - Optional Axios request configuration.
   * @returns A new builder instance configured with the PATCH request.
   *
   * @remarks
   * PATCH requests are not necessarily idempotent. Their behavior depends on
   * the patch operation being performed. Use automatic retries with caution.
   */
  abstract patch<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): IHttpBuilder<NextResponse, NextResponse>

  /**
   * Configures a DELETE request.
   *
   * @param url - The target URL.
   * @param config - Optional Axios request configuration.
   * @returns A new builder instance configured with the DELETE request.
   *
   * @remarks
   * DELETE requests are idempotent by HTTP semantics. However, repeated requests
   * may still trigger application-level side effects depending on the implementation.
   */
  abstract delete<NextResponse = Response>(
    url: string,
    config?: AxiosRequestConfig
  ): IHttpBuilder<NextResponse, NextResponse>

  /**
   * Adds multiple headers to the current request.
   *
   * Existing headers with matching names are overwritten.
   *
   * @param headers - Headers to add or update.
   * @returns The current builder instance for method chaining.
   */
  abstract headers(headers: Record<string, string>): IHttpBuilder<Response, FallbackData>

  /**
   * Adds or updates a single request header.
   *
   * @param key - Header name.
   * @param value - Header value.
   * @returns The current builder instance for method chaining.
   */
  abstract header(key: string, value: string): IHttpBuilder<Response, FallbackData>

  /**
   * Sets the network timeout for the HTTP request in milliseconds.
   *
   * @param ms - Timeout duration in milliseconds.
   * @returns The current builder instance for method chaining.
   *
   * @remarks
   * If a request deadline is available, the effective timeout is constrained
   * by the remaining deadline. Otherwise, the configured timeout or default
   * dependency timeout is used.
   */
  abstract timeout(ms: number): IHttpBuilder<Response, FallbackData>

  /**
   * Sets the maximum allowed decompressed response size in bytes.
   *
   * @param bytes - Maximum response size in bytes.
   * @returns The current builder instance for method chaining.
   *
   * @remarks
   * Exceeding the limit throws a 502 Bad Gateway exception and is never retried.
   * Passing `Infinity` or `-1` disables the limit and logs a warning.
   */
  abstract maxResponseSize(bytes: number): IHttpBuilder<Response, FallbackData>

  /**
   * Sets the maximum allowed request body size in bytes.
   *
   * @param bytes - Maximum request body size in bytes.
   * @returns The current builder instance for method chaining.
   *
   * @remarks
   * Exceeding the limit throws a 500 Internal Server Error exception before
   * sending the request.
   * Passing `Infinity` or `-1` disables the limit and logs a warning.
   */
  abstract maxRequestSize(bytes: number): IHttpBuilder<Response, FallbackData>

  /**
   * Configures automatic retries for failed HTTP requests.
   *
   * @param input - Retry configuration.
   * @returns The current builder instance for method chaining.
   *
   * @remarks
   * **Warning:** Use automatic retries with caution when dealing with
   * non-idempotent operations. If the server processes a request but the
   * response is lost or times out, retrying may execute the operation more
   * than once.
   *
   * Methods requiring special attention:
   * - `POST` - May create duplicate resources or trigger repeated actions.
   * - `PATCH` - Idempotency depends on the operation being performed.
   * - `PUT` - Generally idempotent, but implementations may produce repeated side effects.
   *
   * Generally idempotent HTTP methods:
   * - `GET`
   * - `HEAD`
   * - `OPTIONS`
   * - `PUT`
   * - `DELETE`
   *
   * For non-idempotent operations, consider using idempotency keys or
   * server-side deduplication mechanisms.
   *
   * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
   */
  abstract retry(input: HttpRetryInput): IHttpBuilder<Response, FallbackData>

  /**
   * Configures a circuit breaker shared by HTTP calls with the same stable name.
   *
   * @param input - Breaker name and options.
   * @returns The current builder instance for method chaining.
   */
  abstract circuitBreaker(input: HttpCircuitBreakerInput): IHttpBuilder<Response, FallbackData>

  /**
   * Configures a result to return when the HTTP request fails.
   *
   * @param input - Error filter and fallback handler.
   * @returns The current builder instance for method chaining.
   *
   * @remarks
   * The fallback runs once after all configured retries fail. By default,
   * client errors are not replaced. When `.schema()` is configured, the handler
   * result is validated and transformed in either order; configuring `.schema()`
   * first also types the handler return value as the schema input.
   * `timeoutMs` limits the fallback. Without it, the fallback uses
   * `DEPENDENCY_TIMEOUT_MS`, like the request itself. An active request
   * deadline always caps it; `timeoutMs` never extends that deadline.
   */
  abstract fallback(input: HttpFallbackInput<FallbackData>): IHttpBuilder<Response, FallbackData>

  /**
   * Enables forwarding the authorization header from the current inbound request.
   *
   * @returns The current builder instance for method chaining.
   *
   * @remarks
   * Authorization propagation is opt-in for security reasons.
   * The inbound authorization header is never forwarded automatically,
   * as most outbound requests (e.g. third-party integrations) should not
   * receive the caller's credentials.
   *
   * If no inbound authorization header is available, nothing is forwarded.
   */
  abstract propagateAuthorization(): IHttpBuilder<Response, FallbackData>

  /**
   * Sets a Zod schema to validate the upstream response and fallback value.
   *
   * @param schema - Schema used to validate and infer the response type.
   * @returns A new builder instance with the inferred response type.
   *
   * @throws ApiBadGatewayException When the upstream response does not match
   * the expected schema. Validation issues are available in
   * `parameters.upstreamIssues`.
   *
   * @remarks
   * Must be called after the HTTP method configuration, since configuring
   * a new HTTP method resets the previously assigned response schema.
   *
   * Schema validation failures are never retried. Invalid upstream data throws
   * `ApiBadGatewayException`; invalid fallback data throws
   * `ApiInternalServerException`.
   */
  abstract schema<Schema extends BaseZodType>(
    schema: Schema
  ): IHttpBuilder<InferSchema<Schema>, InferSchemaInput<Schema>>

  /**
   * Executes the configured HTTP request.
   *
   * @returns A promise resolving to the response payload.
   *
   * @throws ApiTimeoutException When the request timeout or propagated deadline is exceeded.
   * @throws ApiServiceUnavailableException When the upstream service is unavailable.
   * @throws ApiBadGatewayException When the upstream response is invalid or exceeds the response size limit.
   * @throws ApiInternalServerException When the request fails due to an internal error or exceeds the request size limit.
   *
   * @remarks
   * The request includes configured headers and automatically propagated
   * request context, such as the trace ID and deadline.
   *
   * The authorization header is forwarded only when explicitly enabled
   * through `propagateAuthorization()`.
   *
   * Upstream errors are converted into application-specific exceptions.
   */
  abstract execute(): Promise<Response>
}
