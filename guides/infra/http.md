# HTTP Service

HTTP client abstraction built on Axios with retries powered by `@nestjs/resilience`, better stack traces, error normalization, cURL generation, and a fluent request builder.

Application code should depend on `IHttpAdapter`, not on Axios directly.
`HttpModule` binds `IHttpAdapter` to `HttpResilienceService`.

The client uses `DEPENDENCY_TIMEOUT_MS` as its default timeout. This keeps
outbound HTTP calls below the global `HTTP_REQUEST_TIMEOUT_MS` budget. The
default can be changed per instance (`new HttpResilienceService({ loggerService, options: { timeout } })`) or
per request with `.timeout(ms)` / the Axios config passed to an HTTP verb. When
there is an inbound `Deadline`, the resolved timeout is capped to the remaining
time minus `RESPONSE_SAFETY_MARGIN_MS`, leaving time to send the response. If no
dependency time remains, the request is not sent and an `ApiTimeoutException`
(408) is thrown.

Every request automatically carries the current `correlationId` and
OpenTelemetry `traceId`, and respects the remaining
[`Deadline`](../utils/deadline.md) for both the request timeout and retry
budget. See [Automatic observability and opt-in authorization
propagation](#automatic-observability-and-opt-in-authorization-propagation).

## Public API

```typescript
export abstract class IHttpAdapter {
  abstract request(): IHttpBuilder<unknown>
}

export abstract class IHttpBuilder<Response = unknown, FallbackData = Response> {
  abstract get<NextResponse = Response>(
    url: string,
    config?: AxiosRequestConfig
  ): IHttpBuilder<NextResponse, NextResponse>
  abstract post<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): IHttpBuilder<NextResponse, NextResponse>
  abstract put<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): IHttpBuilder<NextResponse, NextResponse>
  abstract patch<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): IHttpBuilder<NextResponse, NextResponse>
  abstract delete<NextResponse = Response>(
    url: string,
    config?: AxiosRequestConfig
  ): IHttpBuilder<NextResponse, NextResponse>

  abstract headers(headers: Record<string, string>): IHttpBuilder<Response, FallbackData>
  abstract header(key: string, value: string): IHttpBuilder<Response, FallbackData>
  abstract timeout(ms: number): IHttpBuilder<Response, FallbackData>
  abstract retry(input: HttpRetryInput): IHttpBuilder<Response, FallbackData>
  abstract circuitBreaker(input: HttpCircuitBreakerInput): IHttpBuilder<Response, FallbackData>
  abstract fallback(input: HttpFallbackInput<FallbackData>): IHttpBuilder<Response, FallbackData>
  abstract propagateAuthorization(): IHttpBuilder<Response, FallbackData>

  abstract execute(): Promise<Response>
}
export abstract class ICircuitBreakerHttpEvents {
  abstract readonly events$: Observable<CircuitBreakerEvent>
}
```

## Basic usage

```typescript
@Injectable()
export class PaymentService {
  constructor(private readonly http: IHttpAdapter) {}

  async getUser(id: string): Promise<User> {
    return this.http.request().get<User>(`https://api.example.com/users/${id}`).execute()
  }

  async createOrder(data: CreateOrderDTO): Promise<Order> {
    return this.http.request().post<Order>('https://api.example.com/orders', data).execute()
  }
}
```

## Headers and timeout

```typescript
const order = await this.http
  .request()
  .post<Order>('https://api.example.com/orders', data)
  .header('X-Api-Key', apiKey)
  .header('X-Request-Id', requestId)
  .timeout(5000)
  .execute()
```

## Automatic observability and opt-in authorization propagation

Every request executed through `IHttpBuilder` automatically attaches the current
inbound `x-correlation-id` and `x-trace-id` headers — no explicit call is
needed. OpenTelemetry's HTTP instrumentation separately propagates the trace
context (including the parent span) using its configured propagator. The
outbound request receives its own `x-request-id` if it does not already have
one; the caller's request ID is not copied. See
[`RequestContext`](../utils/request-context.md) for the distinction between
these identifiers and how they are produced.

When a request deadline is active, `IHttpBuilder` also forwards it as
`X-Request-Deadline` (Unix epoch milliseconds). The receiving API combines it with
its own route/global timeout and only honors it if it shortens that local limit.
See [Deadline](../utils/deadline.md) for validation, clock-skew, and timeout behavior.

Forwarding the caller's `authorization` header, however, is **opt-in**, via
`.propagateAuthorization()`:

```typescript
const user = await this.http
  .request()
  .get<User>(`https://internal-user-service/users/${id}`)
  .propagateAuthorization()
  .execute()
```

This is opt-in by design: most outbound calls (third-party integrations, public
APIs, webhooks) must **not** receive the caller's token — forwarding it
automatically everywhere would be a credential-leak risk. Only call
`.propagateAuthorization()` when the target is a trusted internal service meant
to act on behalf of the current user.

Headers set explicitly via `.header()`/`.headers()` always win over the
automatic correlation/trace headers and the opt-in `authorization`, so you can
override them per call if needed.

## Axios config

Each HTTP verb accepts an optional `AxiosRequestConfig` for advanced options:

```typescript
const users = await this.http
  .request()
  .get<User[]>('https://api.example.com/users', {
    params: { page: 1, limit: 20 }
  })
  .execute()
```

## Retry per request

Retry is **opt-in and disabled by default** — enabling it requires an explicit
`.retry()` call on the request:

```typescript
const result = await this.http
  .request()
  .post<Result>('https://api.example.com/process', payload)
  .retry({ retries: 3, retryStatusCodes: [408, 429, 503], retryBudgetMs: 4000 })
  .execute()
```

`retryBudgetMs` bounds the whole operation — first attempt, backoff delays and
retries — measured from the start of the first attempt. It must be a positive
integer and defaults to (and is capped at) `DEPENDENCY_TIMEOUT_MS`; the timeout
for every attempt, including the first, is capped to the remaining budget. It is
further limited by the inbound
`Deadline` when there is one. Before each retry, the jittered backoff is drawn
and the retry is only scheduled if that wait fits in the remaining budget;
otherwise the current error is propagated. Each retry attempt also has its
timeout capped to the remaining budget, so a retry never runs past it.
When provided, `retryStatusCodes` must contain integer HTTP status codes from
100 through 599. An empty list disables status-based retries but still permits
retries for network errors. Retries do not add an idempotency key; for
non-idempotent operations, use server-side deduplication as described in the
[Idempotency guide](./idempotency.md).

## Circuit breaker per dependency

Circuit breakers are opt-in. Calls using the same stable `name` share one circuit
inside the `HttpResilienceService` instance. Different names keep independent
state. A breaker is local to the process; separate workers and replicas do not
share state.

```typescript
const result = await this.http
  .request()
  .get<User>(`https://api.example.com/users/${id}`)
  .circuitBreaker({
    name: 'users-api',
    failureRateThreshold: 50,
    minimumCalls: 10,
    slidingWindow: { type: 'count', size: 20 },
    openDuration: '30s',
    halfOpenMaxCalls: 1
  })
  .retry({ retries: 2, retryBudgetMs: 4000 })
  .execute()
```

`name` is required and should identify a stable dependency group, not a request
or variable URL. Reusing a name with conflicting effective options throws an
`ApiInternalServerException`; use one consistent configuration for each name.
The defaults are a 50% failure threshold, 10 minimum calls, a 20-call window,
30 seconds open, and one half-open probe. The default failure filter ignores
ordinary 4xx responses but counts 408, 429, 5xx, and network errors. Local
request-size failures do not count; oversized upstream responses do.

With retries, each attempt passes through the breaker (`retry(breaker(Axios))`).
An open breaker rejects immediately with `ApiServiceUnavailableException`
(503), code `CIRCUIT_OPEN`, breaker name, and `retryAfterMs` metadata. It does
not wait for `openDuration` or for `retryAfterMs`; `openDuration` is the cooldown
before a later request can probe the dependency. A half-open probe closes the
circuit on success and reopens it on failure. The breaker does not add a call
timeout: `.timeout(ms)`, `retryBudgetMs`, and an active distributed `Deadline`
continue to bound Axios attempts and retries. The deadline also caps fallback
execution.

### Breaker events

`HttpModule` exports `ICircuitBreakerHttpEvents`, whose `events$` emits the public
`CircuitBreakerEvent` union. Subscribe to the observable to monitor transitions
and blocked calls; there is no callback option on `.circuitBreaker()`:

```typescript
constructor(private readonly circuitBreakerEvents: ICircuitBreakerHttpEvents) {}

this.circuitBreakerEvents.events$.subscribe((event) => {
  if (event.type === 'circuit-rejected') {
    this.logger.warn({ breaker: event.name, retryAfterMs: event.retryAfterMs })
  }
})
```

The events are `circuit-open`, `circuit-half-open`, `circuit-closed`, and
`circuit-rejected`. Transition events include `from` and `to`; rejection events
include `retryAfterMs`. They do not contain the underlying Axios error. The
stream connects to `@nestjs/resilience` diagnostics channels only while it has
subscribers and delivers notifications asynchronously so observers do not run
inside the HTTP request's synchronous policy path. It does not emit one event
for every failure counted by the breaker.

## Fallback per request

Fallback is opt-in. It runs once after the HTTP request and all configured
retries fail; chaining `.fallback()` before or after `.retry()` does not change
that order:

```typescript
const user = await this.http
  .request()
  .get<User>(`https://api.example.com/users/${id}`)
  .fallback({
    timeoutMs: 750,
    handler: async () => (await this.userCache.get(id)) ?? { id, name: 'Unknown' }
  })
  .retry({ retries: 2 })
  .execute()
```

The handler receives the final request failure converted to a `BaseException`,
including `CircuitOpenError` normalized to a 503 exception. By default, errors
classified as client errors are not replaced; `handleIf` can select a different
policy.
The handler's returned value is passed through `.schema()` when one is
configured, so its value is validated and transformed just like an upstream
success response. This works in either order. Configuring `.schema()` before
`.fallback()` also types the handler return value as the schema input; in the
opposite order the handler is not typed by the schema, but its value is still
validated at runtime. Invalid
fallback data throws `ApiInternalServerException`; invalid upstream data throws
`ApiBadGatewayException`. Errors thrown by the handler propagate to the caller.
The fallback itself is not retried or included in `retryBudgetMs`. Its timeout
covers both the handler and configured response schema validation, and
defaults to `DEPENDENCY_TIMEOUT_MS`, the same limit as the request itself, so a
fallback does not consume the safety margin left for the application to
respond. `timeoutMs` replaces that default:

| Context                           | Without `timeoutMs`                              | With `timeoutMs`                     |
| --------------------------------- | ------------------------------------------------ | ------------------------------------ |
| Inbound `Deadline` (HTTP request) | `min(DEPENDENCY_TIMEOUT_MS, remaining deadline - RESPONSE_SAFETY_MARGIN_MS)` | `min(timeoutMs, remaining deadline - RESPONSE_SAFETY_MARGIN_MS)` |
| No deadline (jobs, cron tasks)    | `DEPENDENCY_TIMEOUT_MS`                          | `timeoutMs`, without an upper bound  |

Set `timeoutMs` when a job needs a longer fallback; it never extends an active
request deadline.

With an active deadline, the request, its retries and the fallback all stop
`RESPONSE_SAFETY_MARGIN_MS` (200ms) before it, so the response can reach the
caller in time. If the request consumes the deadline down to that margin, the
fallback does not run and the request fails with `ApiTimeoutException` (408).
See [Timeout budget](./timeout-budget.md).

The handler's `AbortSignal` is aborted if the caller cancels, the inbound
`Deadline` expires, or the fallback timeout is reached. Caller cancellation rejects
`execute()` with `ApiRequestCancelledException` (499, the non-standard NGINX
`Client Closed Request` status), not a timeout. Pass the signal to cancellable
work so it stops too; otherwise, `execute()` rejects at the limit, but the
underlying handler work may continue. An asynchronous schema refinement already
running at that point also cannot be canceled. `.timeout(ms)` only bounds the HTTP call.

## Response schema

`.schema()` validates the successful response body and any fallback value with
zod, and types the result from the schema. Both are checked at the boundary
instead of in the use case:

```typescript
const UserSchema = Schema.object({ id: Schema.number(), name: Schema.string() })

const user = await this.http.request().get('https://api.example.com/users/1').schema(UserSchema).execute()
// user: { id: number; name: string }
```

- Call it after the verb; changing the verb resets it.
- The parsed value is returned: transforms and defaults apply, unknown keys are
  stripped. Avoid `.strict()` on external data so new fields don't break the
  integration.
- An upstream mismatch throws `ApiBadGatewayException` (502), not 400: the
  dependency broke the contract, not the caller. The client gets `Bad Gateway`;
  the zod issues go to `parameters.upstreamIssues`, which is logged but never
  returned (unlike `details`). A fallback mismatch throws
  `ApiInternalServerException` (500), since it indicates invalid local data;
  its issues are available in `parameters.fallbackIssues`.
- Mismatches are never retried. Error responses (4xx/5xx) are not validated.

Retrying `POST`/`PATCH` can run the operation twice if the first attempt
reached the server but the response was lost. Only retry them when the
dependency supports an idempotency key, and send one derived from a business
ID:

```typescript
await this.http
  .request()
  .post('https://payments.example.com/charges', payload)
  .header('Idempotency-Key', `charge-${order.id}`)
  .retry({ retries: 2 })
  .execute()
```

See [Axios](../utils/axios.md#idempotency-key) for the details, plus retry
defaults and backoff behavior.

## Error conversion

`execute()` throws project exceptions instead of leaking raw Axios errors:

| HTTP status | Exception                                     |
| ----------- | --------------------------------------------- |
| 400         | `ApiBadRequestException`                      |
| 401         | `ApiUnauthorizedException`                    |
| 403         | `ApiForbiddenException`                       |
| 404         | `ApiNotFoundException`                        |
| 408         | `ApiTimeoutException`                         |
| 409         | `ApiConflictException`                        |
| 422         | `ApiUnprocessableEntityException`             |
| 499         | `ApiRequestCancelledException` (non-standard) |
| 502         | `ApiBadGatewayException`                      |
| 503         | `ApiServiceUnavailableException`              |
| Other       | `ApiInternalServerException`                  |

Errors without an HTTP response fall back to `ApiInternalServerException`,
except client-side timeouts (`CLIENT_TIMEOUT_CODES`: `ECONNABORTED`,
`ETIMEDOUT`), which become `ApiTimeoutException` (408), `ECONNREFUSED`, which
becomes `ApiServiceUnavailableException` (503), and responses over the size
limit, which become `ApiBadGatewayException` (502).

An upstream `429` becomes `ApiServiceUnavailableException` (503): the
dependency rate-limiting us means this service is unavailable, not that our
client is being limited. The original status is kept in
`parameters.upstreamStatus` for every converted error. Retry decisions still
use the original `429`.

## Payload size limits

Axios has no size limit by default, so a huge response would be fully loaded
into memory. `HttpResilienceService` sets defaults that can be overridden per instance or
per request (the request wins):

| Limit         | Default                                                         | Per request               | Axios option       |
| ------------- | --------------------------------------------------------------- | ------------------------- | ------------------ |
| Response body | `HttpResilienceService.DEFAULT_MAX_RESPONSE_SIZE_BYTES` (10 MB) | `.maxResponseSize(bytes)` | `maxContentLength` |
| Request body  | `HttpResilienceService.DEFAULT_MAX_REQUEST_SIZE_BYTES` (10 MB)  | `.maxRequestSize(bytes)`  | `maxBodyLength`    |

```typescript
import { ByteSize } from '@/utils/byte-size'

const report = await this.http
  .request()
  .get<Report>('https://api.example.com/reports/2026')
  .maxResponseSize(ByteSize.fromMegabytes(50))
  .execute()
```

`ByteSize` conversions use 1024-based units, so one megabyte is `1024 * 1024`
bytes.

- The response limit applies to the **decompressed** body (protects against gzip bombs).
- Response over the limit → `ApiBadGatewayException` (502). Request over the
  limit → `ApiInternalServerException` (500), and the body is never sent.
- Size errors are **never retried**, even with `.retry()`: the payload would be
  just as big on the next attempt.
- `.maxResponseSize(Infinity)` / `.maxResponseSize(-1)` (same for
  `.maxRequestSize`) disables the limit. It is allowed on purpose (e.g. large
  downloads) but every such request logs `HTTP request without payload size
limit`, so it stays visible.
- Invalid values (`0`, negatives other than `-1`, fractions, `NaN`) throw
  `ApiInternalServerException`.

The original Axios error is preserved as `cause` in the exception metadata.

## Google OAuth example

```typescript
type GoogleTokenResponse = {
  access_token: string
}

type GoogleProfile = {
  name: string
  email: string
}

const tokenResponse = await this.http
  .request()
  .post<GoogleTokenResponse>('https://oauth2.googleapis.com/token', {
    client_id,
    client_secret,
    code,
    redirect_uri,
    grant_type: 'authorization_code'
  })
  .execute()

const profile = await this.http
  .request()
  .get<GoogleProfile>('https://www.googleapis.com/oauth2/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenResponse.access_token}` }
  })
  .execute()
```

## Related

- [AxiosUtils](../utils/axios.md)
- [TracingInterceptor](../middlewares/tracing.interceptor.md)
- [RequestContext](../utils/request-context.md)
- [Deadline](../utils/deadline.md)
