# Request Context

[`RequestContextStore`](../../src/utils/request/context.ts) stores request-scoped
values in `AsyncLocalStorage`, so logging and outbound HTTP calls can read them
without passing them through every method. Its IDs have distinct purposes:

| Field | Meaning |
| --- | --- |
| `correlationId` | Application-level identifier used to associate one operation across components and services. It is carried in `x-correlation-id`. |
| `requestId` | Identifier for one HTTP request received by a service. It is carried in `x-request-id` and also assigned to Fastify's `request.id`. |
| `traceId` | OpenTelemetry ID shared by spans in one distributed trace. The app also exposes it as `x-trace-id`. |
| `spanId` | OpenTelemetry ID for a specific span within that trace. |
| `authorization` | The inbound authorization value. Outbound forwarding is opt-in. |

## How an HTTP request gets these values

1. OpenTelemetry's HTTP instrumentation creates or continues the span context.
   The standard trace context propagation is handled by OpenTelemetry; the
   custom `x-trace-id` header is not used to continue a trace.
2. Its request hook calls `ensureTraceFields()`. That helper preserves existing
   `x-correlation-id` and `x-request-id` values, generates UUIDv4 values when
   either header is absent, writes the headers back, and sets `request.id` to
   the request ID.
3. The same hook reads `traceId` and `spanId` from the OpenTelemetry span
   context and attaches all four values to the raw HTTP request.
4. Fastify's `onRequest` hook stores those values in `RequestContextStore`.
   It also returns `x-correlation-id` and `x-request-id` to the caller.
   `x-trace-id` is added to the response when the trace ID is available.

`ensureTraceFields()` does not create, fill, or normalize `traceId` or
`spanId`; those belong to OpenTelemetry. It is also used for instrumented
outbound HTTP requests, ensuring they have correlation and request headers.
An outbound request gets its own `requestId` when one is not already set.

## Outbound calls

`HttpBuilder` forwards the current `correlationId` as `x-correlation-id` and
the current OpenTelemetry `traceId` as `x-trace-id`. OpenTelemetry's HTTP
instrumentation separately propagates the actual trace context, including the
parent span information. The next service therefore gets the same `traceId`
when the standard trace context is present, but a new `spanId` for its own
span. Request IDs are per request and are not copied from the caller's
`RequestContext`.

The caller's authorization header is not forwarded by default. Use
`.propagateAuthorization()` only for a trusted internal dependency that must
act on behalf of that caller.

`RequestContextStore.runWithCorrelationId(id, callback)` can attach an
application correlation ID to a background task. It does not create an
OpenTelemetry trace or span. Use OpenTelemetry tracing APIs separately when a
background task needs a trace.

See [Async Context](./async-context.md), [HTTP Service](../infra/http.md), and
[Exception](./exception.md#apiobservabilityerror).
