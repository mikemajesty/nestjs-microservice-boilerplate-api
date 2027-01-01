# Tracing

[`src/utils/tracing.ts`](../../src/utils/tracing.ts) configures and starts the
OpenTelemetry Node SDK when imported. It exports `shutdown()` for graceful
shutdown. The project instruments HTTP, MongoDB, PostgreSQL, Redis, and Node.js
runtime metrics.

## Export path

The SDK exports traces and metrics using OTLP gRPC. The local OpenTelemetry
Collector receives them on port `4317`, sends traces to Zipkin, and exposes
metrics for Prometheus on port `9464`. The Collector configuration is in
[`.docker/collector/collector-config.yaml`](../../.docker/collector/collector-config.yaml).

Incoming `/health`, `/favicon.ico`, and `/api-docs` paths are excluded from
HTTP request spans. Span names normalize UUID, ObjectId, and numeric path
segments; see [Request](./request.md).

## Request-scoped tracing

`TracingType` is defined in `src/utils/request/index.ts` and is attached to
`ApiRequest`. Use `ApiTracingInput` when a use case needs the request's user and
tracing context. Its available methods include:

- `addEvent(name, attributes)` for a named event; `action` is required.
- `addAttribute(key, value)` for span attributes.
- `withSpan(name, callback)` for a child span. It ends the span and records
  errors before rethrowing them.
- `setStatus(status)` and `finish()` for request-span lifecycle management.
  The tracing interceptor and exception filter own that lifecycle; use cases
  should not call `finish()` themselves.

```typescript
tracing.addEvent('user-created', { action: 'created', entity: user.id })

await tracing.withSpan('load-profile', () => this.repository.findById(user.id))
```

Automatic instrumentation handles dependency spans; use manual events or child
spans only when they add useful business context. Avoid high-cardinality or
sensitive attributes.

See [Request Context](./request-context.md) for trace, span, request, and
correlation ID distinctions.
