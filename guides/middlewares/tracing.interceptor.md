# Tracing Interceptor

The tracing integration uses OpenTelemetry HTTP instrumentation for incoming
and outgoing HTTP spans. The Nest interceptor exposes the route span through
`ApiRequest.tracing`, allowing controllers and use cases to add events,
attributes, and child spans.

## Identifier responsibilities

The IDs are related but not interchangeable:

| Identifier | Responsibility |
| --- | --- |
| `correlationId` | Application-level correlation across components and services. Carried in `x-correlation-id`; generated with UUIDv4 if absent. |
| `requestId` | Identifies one HTTP request handled by a service. Carried in `x-request-id`; generated with UUIDv4 if absent and assigned to `request.id`. |
| `traceId` | Identifies the OpenTelemetry distributed trace. Read from the active span context and propagated by OpenTelemetry's configured trace-context propagator. |
| `spanId` | Identifies one span inside that trace. Each service operation/span has its own value. |

`x-trace-id` is a convenience header that carries the OpenTelemetry `traceId`.
It is not the correlation ID and is not the protocol used to continue an
OpenTelemetry trace. OpenTelemetry HTTP instrumentation propagates the actual
trace context separately. See [Request Context](../utils/request-context.md)
for the request lifecycle and headers.

## HTTP instrumentation and request context

The HTTP instrumentation request hook calls `ensureTraceFields()`. That helper
only preserves or generates `x-correlation-id` and `x-request-id`; it also
sets `request.id` to the request ID. The hook reads `traceId` and `spanId` from
the OpenTelemetry span context, then attaches all four values to the raw
request for Fastify's `onRequest` hook to place in `RequestContextStore`.

Fastify returns `x-correlation-id` and `x-request-id` to the caller. It adds
`x-trace-id` to the response when a trace ID is available. Outbound calls
through `IHttpBuilder` attach the current `x-correlation-id` and `x-trace-id`;
OpenTelemetry instrumentation propagates the distributed trace context.
Outbound requests get their own `requestId` if one is not already set.
Authorization is forwarded only when `.propagateAuthorization()` is called.

## Tracing API

The request's `tracing` property has this shape:

```typescript
export type TracingType = {
  span: Span
  tracer: Tracer
  setStatus: (status: SpanStatus) => void
  addEvent: (name: string, metadata: { action: string } & Attributes) => void
  addAttribute: (key: string, value: AnyValue) => void
  withSpan: <T>(name: string, fn: (span: Span) => Promise<T> | T) => Promise<T>
  finish: () => void
}
```

Use an event for a point-in-time business occurrence and an attribute for
searchable metadata:

```typescript
tracing.addAttribute('order.id', order.id)
tracing.addEvent('order-created', { action: 'create', 'order.id': order.id })
```

Use `withSpan` when a distinct operation needs its own duration and status:

```typescript
const user = await tracing.withSpan('load-user', (span) => {
  span.setAttribute('user.id', userId)
  return this.userRepository.findById(userId)
})
```

`withSpan` creates a child span, makes it active while the callback runs,
records and marks thrown errors, rethrows the same error, and always ends the
child span. The request span is ended on success by the interceptor and on
errors by the exception filter.

## Related

- [Request Context](../utils/request-context.md) — identifier meanings and propagation.
- [HTTP Service](../infra/http.md) — outbound headers, retries, and authorization forwarding.
- [Exception Handler Filter](./exception-handler.filter.md) — error responses include `ApiObservabilityError`.
