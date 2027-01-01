# Request

Type definitions and utilities for standardizing request handling across the application, providing consistent access to user context, tracing, and request data.

## Core Types

### ApiRequest

Default interface used by all controller methods throughout the application.

```typescript
export interface ApiRequest {
  readonly body: unknown
  tracing: TracingType
  readonly user: UserRequest
  readonly params: { [key: string]: string | number }
  readonly query: { [key: string]: string | number }
  readonly headers: Headers & { authorization: string } & Partial<CorrelationIdField>
  readonly url: string
  readonly files: {
    buffer: Buffer
    encoding: string
    fieldname: string
    mimetype: string
    originalname: string
    size: number
  }[]
}
```

**Where Used**: Standard pattern for all controller methods via `@Req()` decorator destructuring.

**Purpose**: Every controller method receives `ApiRequest` as the default request type, allowing consistent access to `body`, `params`, `query`, `user`, and `tracing` across all endpoints without framework-specific dependencies.

**Example Usage**:

```typescript
@Controller('cats')
export class CatController {
  @Post()
  @Permission('cat:create')
  async create(@Req() { body, user, tracing }: ApiRequest): Promise<CatCreateOutput> {
    // body: request payload
    // user: authenticated user info (id, email, name)
    // tracing: for logging events and monitoring
    return await this.createUsecase.execute(body, { user, tracing })
  }

  @Get(':id')
  @Permission('cat:getbyid')
  async getById(@Req() { params }: ApiRequest): Promise<CatGetByIdOutput> {
    // params: URL parameters like { id: "123" }
    return await this.getByIdUsecase.execute(params)
  }

  @Get()
  @Permission('cat:list')
  async list(@Req() { query }: ApiRequest): Promise<CatListOutput> {
    // query: query string parameters for filtering/sorting
    return await this.listUsecase.execute(query)
  }
}
```

The `user` property contains the **authenticated user information** (extracted from JWT token), and `tracing` provides **monitoring capabilities** for logging business events and performance tracking.

## Path Generalization

`generalizePath()` replaces dynamic UUID and MongoDB ObjectId path segments
before they are used in trace names. This prevents one trace series per
resource ID while preserving the route shape:

```typescript
generalizePath('/users/550e8400-e29b-41d4-a716-446655440000')
// '/users/:uuid'

generalizePath('/cats/507f1f77bcf86cd799439011')
// '/cats/:objectid'

generalizePath('/orders/123/items/456')
// '/orders/:number/items/:number'

generalizePath('/users/550e8400-e29b-41d4-a716-446655440000/roles/507f1f77bcf86cd799439011')
// '/users/:uuid/roles/:objectid'
```

### Request and Trace Identifiers

```typescript
export const REQUEST_ID_HEADER = 'x-request-id'
export const CORRELATION_ID_HEADER = 'x-correlation-id'
export const TRACE_ID_HEADER = 'x-trace-id'
```

Use these constants instead of string literals. They must stay lowercase,
because Node and Fastify normalize incoming header names to lowercase.

| Identifier | Meaning | Source and propagation |
| --- | --- | --- |
| `correlationId` | Correlates one operation across application components and services. | Read from `x-correlation-id`, or generated with `UUIDUtils.v4()` if absent. `HttpBuilder` forwards it on outbound calls. |
| `requestId` | Identifies one HTTP request handled by a service. | Read from `x-request-id`, or generated with `UUIDUtils.v4()` if absent. `ensureTraceFields()` also assigns it to `request.id`. An outbound HTTP request gets its own ID if it has no `x-request-id`. |
| `traceId` | Identifies an OpenTelemetry distributed trace. | Read from the active OpenTelemetry span context; trace context propagation is handled by OpenTelemetry HTTP instrumentation. `x-trace-id` is a convenience header carrying this value, not the trace-context propagation protocol. |
| `spanId` | Identifies one span within a trace. | Read from the OpenTelemetry span context. It changes for each span and is not the correlation ID or request ID. |

`ensureTraceFields()` only fills `x-correlation-id` and `x-request-id`, writes
them back to the HTTP request, and synchronizes `request.id` with the request
ID. It does not generate or normalize the OpenTelemetry `traceId` or `spanId`.
See [Request Context](./request-context.md) for the full lifecycle.

### TracingType

The tracing interface available in every request context.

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

- `addEvent` records an event on the request span. Span event attributes should be simple values.
- `addAttribute` adds metadata to the request span.
- `withSpan` runs a function inside a child span. It records the exception and marks the span as `ERROR` on failure, rethrows the error and always ends the span.

```typescript
const user = await tracing.withSpan('find-user', () => this.userRepository.findById(id))

tracing.addEvent('user-found', { action: 'read', entity: user.id })
```

**Where Used**: Passed to use cases through `ApiTracingInput`.

Outbound HTTP calls don't need `tracing` to propagate context: requests built
with [`IHttpBuilder`](../infra/http.md) attach the `x-correlation-id` and
`x-trace-id` headers from the current context, while OpenTelemetry propagates
the trace context. Forwarding `authorization` is opt-in, via
`.propagateAuthorization()`. See [Request Context](./request-context.md).

### UserRequest

Simplified user representation extracted from the authenticated user context.

```typescript
export type UserRequest = PickProperties<UserEntity, 'email' | 'name' | 'id'> & { sid: string }
```

**Where Used**: Controllers and use cases that need user context for business operations and audit trails.

**Purpose**: Provides essential user information without exposing the complete user entity, maintaining security and performance.

### ApiTracingInput

Specialized type that extracts only tracing and user context from requests.

```typescript
export type ApiTracingInput = PickProperties<ApiRequest, 'user' | 'tracing'>
```

**Where Used**: Use case `execute()` methods as the second parameter for operations that need user context and tracing.

**Purpose**: Provides a clean interface for passing observability and user context to business logic without coupling to HTTP concerns.

## Usage Context

### Controller Layer

Controllers receive `ApiRequest` through the `@Req()` decorator, providing access to all request data, user authentication, and tracing capabilities.

### Use Case Layer

Use cases receive `ApiTracingInput` to access user context for business rules and tracing for observability, without being coupled to HTTP request details.

### File Upload Support

The `files` property supports file upload scenarios with complete file metadata including buffer, encoding, mimetype, and size information.

### Framework Independence

These types abstract away NestJS/Express request objects, making the core business logic framework-agnostic while providing all necessary request context.
