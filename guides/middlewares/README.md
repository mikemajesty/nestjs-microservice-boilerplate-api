# Middlewares

> **Note:** The `middlewares` folder is purely an **organizational grouping**. It contains NestJS Guards, Interceptors, and Filters — each with distinct roles in the request lifecycle. The choice to group them under a single folder was made solely for **project organization purposes**.

## Request Lifecycle

```
Request → Guards → Interceptors (before) → Handler → Interceptors (after) → Filters (on error) → Response
```

| Type | Purpose | When Runs |
|------|---------|-----------|
| **Guards** | Authorization, access control | Before handler |
| **Interceptors** | Transform request/response, logging, tracing | Before & after handler |
| **Filters** | Error handling, exception formatting | On exceptions |

## Guards

| Guide | Implementation | Description |
|-------|----------------|-------------|
| [Authentication Guard](./authentication.guard.md) | [authentication.guard.ts](../../src/middlewares/guards/authentication.guard.ts) | JWT validation and active-session checks |
| [Authorization Guard](./authorization.guard.md) | [authorization.guard.ts](../../src/middlewares/guards/authorization.guard.ts) | RBAC permission checking via `@Permission` decorator |

## Interceptors

| Guide | Implementation | Description |
|-------|----------------|-------------|
| [Tracing Interceptor](./tracing.interceptor.md) | [tracing.interceptor.ts](../../src/middlewares/interceptors/tracing.interceptor.ts) | Route spans and OpenTelemetry request tracing |
| [Request Timeout Interceptor](./request-timeout.interceptor.md) | [request-timeout.interceptor.ts](../../src/middlewares/interceptors/request-timeout.interceptor.ts) | Per-route timeout control |

## Fastify request hooks

These request-lifecycle hooks are configured in `main.ts`, rather than as
NestJS interceptors. Their guides stay in this folder because they document
cross-cutting request behavior.

| Guide | Implementation | Description |
|-------|----------------|-------------|
| [Request Context](../utils/request-context.md) | [main.ts](../../src/main.ts) | Stores request IDs and OpenTelemetry IDs for logging and outbound calls |
| [HTTP Metrics](./metrics.interceptor.md) | [main.ts](../../src/main.ts) | Collects HTTP metrics for matched routes |

## Filters

| Guide | Implementation | Description |
|-------|----------------|-------------|
| [Exception Handler Filter](./exception-handler.filter.md) | [exception-handler.filter.ts](../../src/middlewares/filters/exception-handler.filter.ts) | Standardizes and sanitizes all API error responses, and ends the request span on errors |
