# Request types and helpers

[`src/utils/request/index.ts`](../../src/utils/request/index.ts) defines the
shared request types and identity helpers used at the controller boundary.
Use only the request data a controller needs; pass typed inputs and context to
the use case rather than passing the whole HTTP request into core logic.

## `ApiRequest`

`ApiRequest` exposes `body` (`unknown`), string-valued `params` and `query`,
headers, URL, uploaded files, authenticated `user`, and `tracing`.
`UserRequest` contains `id`, `email`, `name`, `sid`, and `roles`. Each uploaded
file includes its `buffer`, `encoding`, `fieldname`, `mimetype`,
`originalname`, and `size`.

The controller extracts values and passes separate arguments when their
validation rules differ:

```typescript
@Put(':id')
async update(@Req() { body, params }: ApiRequest): Promise<RoleUpdateOutput> {
  return this.updateUsecase.execute(body as RoleUpdateInput, {
    id: String(params.id)
  })
}
```

The use case defines and validates the body and params independently:

```typescript
export const RoleUpdateSchema = RoleEntitySchema.pick({ name: true }).partial()
export const RoleUpdateParamsSchema = RoleEntitySchema.pick({ id: true })

export type RoleUpdateInput = InferSchema<typeof RoleUpdateSchema>
export type RoleUpdateParamsInput = InferSchema<typeof RoleUpdateParamsSchema>

@ValidateSchema(RoleUpdateSchema, RoleUpdateParamsSchema)
async execute(input: RoleUpdateInput, params: RoleUpdateParamsInput): Promise<RoleUpdateOutput> {
  // input is the body; params contains the validated route ID.
}
```

`@ValidateSchema` applies schemas by argument position: schema 0 validates
`input`, schema 1 validates `params`. Arguments without a matching schema are
left unchanged. See [Use Case](./usecase.md) and
[`@ValidateSchema`](../decorators/validate-schema.md).

## User and tracing context

`ApiTracingInput` is `PickProperties<ApiRequest, 'user' | 'tracing'>`. A
controller passes it to a use case that needs the authenticated user or
request-scoped tracing:

```typescript
@Post()
async create(@Req() { body, user, tracing }: ApiRequest): Promise<UserCreateOutput> {
  return this.createUsecase.execute(body as UserCreateInput, { user, tracing })
}
```

When an operation also has separate route params, pass the context as a later
argument; `@ValidateSchema` only validates the positions for which schemas were
provided. Do not pass the full request object into the use case.

`TracingType` provides the active span and tracer, `addEvent`,
`addAttribute`, `withSpan`, `setStatus`, and `finish`. The tracing interceptor
and exception filter own the request-span lifecycle; use cases should not call
`finish()` themselves. See [Tracing](./tracing.md) for event and child-span
examples.

## Request identifiers

Use `CORRELATION_ID_HEADER`, `REQUEST_ID_HEADER`, and `TRACE_ID_HEADER` rather
than repeating header strings. Header names are lowercase because Node and
Fastify normalize incoming names.

| Identifier | Meaning |
| --- | --- |
| `correlationId` | Application-level ID for associating an operation across components and services. |
| `requestId` | ID for one HTTP request handled by this service; also assigned to `request.id`. |
| `traceId` | OpenTelemetry distributed trace ID. `x-trace-id` is a convenience header, not trace-context propagation. |
| `spanId` | ID for one span within a trace. |

`ensureTraceFields()` creates correlation and request IDs only when their
headers are absent, writes them back, and synchronizes `request.id`. It does
not create OpenTelemetry trace or span IDs. See [Request Context](./request-context.md)
for the full propagation lifecycle.

`generalizePath(path)` replaces UUID, 24-character hexadecimal ObjectId, and
numeric path segments with `:uuid`, `:objectid`, and `:number` to keep trace
names from varying for every resource ID:

```typescript
generalizePath('/users/550e8400-e29b-41d4-a716-446655440000/roles/507f1f77bcf86cd799439011')
// '/users/:uuid/roles/:objectid'
```
