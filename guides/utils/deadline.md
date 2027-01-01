# Deadline

`Deadline` represents how much time is left for the current inbound HTTP request. The local limit comes from the route's `@RequestTimeout` decorator or `TimeoutBudget.HTTP_REQUEST_TIMEOUT_MS`; an earlier upstream `X-Request-Deadline` can shorten it, but never extend the local limit. Outbound dependencies (HTTP calls, retries) consult it so they cannot be given more time than the inbound request has left.

It's propagated through the request's async call chain using [`AsyncContext`](./async-context.md), so any code reached from the request handler can read the current deadline without it being passed down as a parameter.

## Where it's created

[`RequestTimeoutInterceptor`](../../src/middlewares/interceptors/request-timeout.interceptor.ts) creates the deadline used by the handler and the RxJS `timeout()` operator:

```ts
const localTimeout = requestTimeout ?? TimeoutBudget.HTTP_REQUEST_TIMEOUT_MS
const upstreamDeadline = Deadline.fromHeader(request.headers['x-request-deadline'])
const deadline = resolveEffectiveDeadline(upstreamDeadline, localTimeout)

// The upstream deadline can shorten, but never extend, the local maximum.
```

The deadline is available through the async handler chain — controller, use case,
repository, and outbound HTTP client. This interceptor runs after guards, so its
timeout does not cancel or bound work performed by guards.

## Distributed propagation

`X-Request-Deadline` carries the deadline as Unix epoch milliseconds. `HttpBuilder` automatically forwards the active deadline on outbound requests,
alongside `x-correlation-id` and `x-trace-id`. OpenTelemetry HTTP
instrumentation separately propagates the distributed trace context using its
configured propagator. See [Request Context](./request-context.md) for the
meaning of each identifier.
The receiving service validates the header and takes the earlier of it and its own
route/global timeout. An invalid value returns `502`; an expired deadline returns `408`.

Because this is an absolute timestamp, services should have synchronized clocks.
Treat it as untrusted input: it can reduce the caller's own budget, but cannot raise
the receiving service's configured maximum.

## Where it's read

[`TimeoutBudget.getDependencyTimeoutMs()`](../../src/utils/request/timeout-budget.ts) reads the current deadline and returns the lower of the static dependency timeout and the time remaining after the response safety margin. Use it when integrating a dependency that accepts a per-call timeout:

```ts
static getDependencyTimeoutMs(): number {
  const deadline = Deadline.getCurrent()

  if (!deadline) return TimeoutBudget.DEPENDENCY_TIMEOUT_MS

  return Math.min(TimeoutBudget.getDependencyRemainingMs(deadline), TimeoutBudget.DEPENDENCY_TIMEOUT_MS)
}
```

The helper returns `0` when the deadline has no usable time left; it does not
start or reject dependency work. The custom integration must handle that case.
The HTTP client performs this check before sending a request.

The HTTP client applies the same rule with its own inputs:

- [`HttpBuilder.execute()`](../../src/infra/http/http-builder.ts) — caps the configured Axios timeout (explicit `.timeout(ms)`, instance default, or `DEPENDENCY_TIMEOUT_MS`) to the deadline's remaining time minus `RESPONSE_SAFETY_MARGIN_MS`.
- [`HttpResilienceService`](../../src/infra/http/service.ts) — caps the retry budget at `DEPENDENCY_TIMEOUT_MS`; retries also stop at the active deadline with the response margin preserved. An explicit `retryBudgetMs` can only shrink that configured budget.

Without an active deadline, the default timeout and retry budget use
`DEPENDENCY_TIMEOUT_MS`. Explicit HTTP timeout overrides can change the
request timeout outside an inbound request.

## API

```ts
const deadline = Deadline.fromTimeout(5_000) // expires 5s from now

deadline.remainingMs()      // milliseconds left, clamped to 0
deadline.hasExpired()       // remainingMs() === 0
deadline.getTimeoutMs(2_000) // min(remainingMs(), 2_000) — never exceeds either limit
```

The interceptor attaches the deadline to the request's async call chain, and any code inside that chain can read it back:

```ts
deadline.run(() => next.handle()) // RequestTimeoutInterceptor

Deadline.getCurrent() // the current request's deadline, or undefined in jobs/cron/scripts
TimeoutBudget.getDependencyTimeoutMs() // time left for a dependency call, capped at DEPENDENCY_TIMEOUT_MS
```

`remainingMs()` is clamped to `0` rather than going negative, so
`getTimeoutMs()` never returns a negative value. For dependency work that must
leave time to send a response, use `TimeoutBudget.getDependencyTimeoutMs()`
instead of passing the full remaining deadline.

## Related

- [Timeout Budget](../infra/timeout-budget.md) — the static ceilings (`HTTP_REQUEST_TIMEOUT_MS`, `DEPENDENCY_TIMEOUT_MS`) that `Deadline` is measured against.
- [Async Context](./async-context.md) — the generic `AsyncLocalStorage` wrapper `Deadline` is propagated through.
