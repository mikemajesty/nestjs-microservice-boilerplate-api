# TracingInterceptor

The **heart of distributed tracing** in the application. This interceptor automatically creates spans for each HTTP request and provides a complete API for instrumentation. The `traceid` of the current request is automatically propagated to every outbound HTTP call made through the shared [`IHttpAdapter`](../infra/http.md) — no `tracing`-specific API needed for that.

## The Distributed Tracing Problem

In microservice architectures, tracing a request that crosses multiple services is a nightmare:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        ❌ WITHOUT DISTRIBUTED TRACING                       │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  User Request                                                               │
│       │                                                                     │
│       ↓                                                                     │
│  ┌─────────┐    HTTP    ┌─────────┐    HTTP    ┌─────────┐                 │
│  │ API     │ ────────→  │ Orders  │ ────────→  │ Payment │                 │
│  │ Gateway │            │ Service │            │ Service │                 │
│  └─────────┘            └─────────┘            └─────────┘                 │
│       │                      │                      │                       │
│       ↓                      ↓                      ↓                       │
│   Log: "Error"          Log: "Error"           Log: "Error"                │
│   ID: ???               ID: ???                ID: ???                      │
│                                                                             │
│   🤷 How do we know if the errors are related?                             │
│   🤷 What was the order of the calls?                                      │
│   🤷 How long did each service take?                                       │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

## The Solution: TracingInterceptor

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         ✅ WITH DISTRIBUTED TRACING                         │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  User Request ─────────────── traceid: abc-123 ──────────────────────────  │
│       │                                                                     │
│       ↓                                                                     │
│  ┌─────────┐    HTTP    ┌─────────┐    HTTP    ┌─────────┐                 │
│  │ API     │ ────────→  │ Orders  │ ────────→  │ Payment │                 │
│  │ Gateway │  abc-123   │ Service │  abc-123   │ Service │                 │
│  └─────────┘            └─────────┘            └─────────┘                 │
│       │                      │                      │                       │
│       ↓                      ↓                      ↓                       │
│   Span: 150ms           Span: 80ms             Span: 60ms                  │
│   traceid: abc-123      traceid: abc-123       traceid: abc-123            │
│                                                                             │
│   ✅ All logs connected by the same traceid                                │
│   ✅ Visual timeline in Zipkin/Jaeger                                      │
│   ✅ Time of each service measured automatically                           │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

## TracingType API

The interceptor injects the `tracing` object into each request with the following API:

```typescript
type TracingType = {
  span: Span // Current OpenTelemetry span
  tracer: Tracer // Tracer to create child spans
  traceid: string // The unique traceid of the request

  // Methods
  setStatus: (status) => void // Set span status
  addEvent: (name, attrs?) => void // Add event to span
  addAttribute: (key, value) => void // Add attribute to span
  withSpan: (name, fn) => Promise<T> // Run fn inside a child span
  finish: () => void // End the span
}
```

## HTTP with Automatic TraceId ⭐

**You don't need any `tracing`-specific API for this.** Any [`IHttpBuilder`](../infra/http.md) obtained from the shared `IHttpAdapter` — injected like any other provider — automatically injects the current request's `traceid` when `.execute()` runs, via [`RequestContext`](../utils/request-context.md):

```typescript
// ❌ WITHOUT TracingInterceptor - Need to set traceid manually EVERY TIME
@Post('create-order')
async createOrder(@Req() request: ApiRequest) {
  const traceid = request.headers.traceid // Get manually

  // Call 1 - Set header manually
  const user = await axios.get('http://users-service/user/123', {
    headers: { traceid, authorization: request.headers.authorization }
  })

  // Call 2 - Set header manually AGAIN
  const inventory = await axios.get('http://inventory-service/check', {
    headers: { traceid, authorization: request.headers.authorization }
  })

  // Call 3 - And again...
  const payment = await axios.post('http://payment-service/charge', data, {
    headers: { traceid, authorization: request.headers.authorization }
  })

  // 😫 Repetitive and easy to forget!
}
```

```typescript
// ✅ WITH TracingInterceptor - TraceId injected AUTOMATICALLY
@Controller('orders')
export class OrderController {
  constructor(private readonly httpAdapter: IHttpAdapter) {}

  @Post('create-order')
  async createOrder() {
    const http = this.httpAdapter.request() // traceid injected automatically

    // Forward the caller's token explicitly where it's actually needed
    const user = await http.get('http://users-service/user/123').propagateAuthorization().execute()
    const inventory = await http.get('http://inventory-service/check').execute()
    const payment = await http.post('http://payment-service/charge', data).execute()

    // 🎉 Clean, no repetition, impossible to forget the traceid!
  }
}
```

### Headers Injected

| Header          | Value                                    | When                                                       |
| --------------- | ---------------------------------------- | ---------------------------------------------------------- |
| `traceid`       | current request's traceid                | Always, automatically                                      |
| `authorization` | current request's `authorization` header | Only when `.propagateAuthorization()` is called explicitly |

Forwarding `authorization` is opt-in by design: most outbound calls (third-party integrations, public APIs) must **not** receive the caller's token. Only call `.propagateAuthorization()` for calls to trusted internal services that are meant to act on behalf of the current user.

### TraceId Propagation Flow

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                      AUTOMATIC TRACEID PROPAGATION                           │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  Frontend/Mobile App                                                         │
│         │                                                                    │
│         │ POST /orders  (no traceid)                                         │
│         ↓                                                                    │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │  API Gateway (Fastify onRequest + TracingInterceptor)                 │    │
│  │                                                                      │    │
│  │  1. Fastify onRequest generates traceid: "abc-123-def-456"          │    │
│  │  2. Stores traceid in RequestContext before guards run               │    │
│  │  3. TracingInterceptor creates the OpenTelemetry span                │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│         │                                                                    │
│         │ http.get('http://orders-service/...').execute()                   │
│         │ (traceid read automatically from RequestContext)                  │
│         │                                                                    │
│         │ Headers: { traceid: "abc-123-def-456" }                           │
│         ↓                                                                    │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │  Orders Service (TracingInterceptor)                                 │    │
│  │                                                                      │    │
│  │  1. Detects traceid in header → USES THE SAME ONE!                  │    │
│  │  2. Creates child span with same traceid                            │    │
│  │  3. Continues propagating in subsequent calls                       │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│         │                                                                    │
│         │ http.post('http://payment-service/...').execute()                 │
│         │                                                                    │
│         │ Headers: { traceid: "abc-123-def-456" }                           │
│         ↓                                                                    │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │  Payment Service (TracingInterceptor)                                │    │
│  │                                                                      │    │
│  │  1. Same traceid: "abc-123-def-456"                                 │    │
│  │  2. All logs connected!                                             │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│                                                                              │
│  📊 In Zipkin/Jaeger: A single timeline showing ALL services                │
│                                                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

## HTTP retries

Retries are opt-in through `.retry()` and are implemented by `HttpResilienceService`
with `@nestjs/resilience`; requests are not retried automatically. The policy
uses exponential backoff with jitter and respects `Retry-After`, the retry
budget, and the request `Deadline`. Each attempt retains the propagated
`traceid`. See the [HTTP service retry guide](../infra/http.md#retry-per-request).

## axios-better-stacktrace

The interceptor uses the `axios-better-stacktrace` package to **improve stack traces** from Axios errors:

```typescript
// Without axios-better-stacktrace ❌
AxiosError: Request failed with status code 500
    at settle (node_modules/axios/lib/core/settle.js:19:12)
    at handleLoad (node_modules/axios/lib/adapters/xhr.js:87:7)
    // 😫 Useless stack trace - doesn't show WHERE you called axios!

// With axios-better-stacktrace ✅
AxiosError: Request failed with status code 500
    at OrderService.createOrder (src/modules/order/service.ts:45:23)
    at OrderController.create (src/modules/order/controller.ts:28:18)
    // 🎉 Shows exactly where the error originated in YOUR code!
```

## Error Sanitization + cURL Generation

When an HTTP error occurs, the `interceptAxiosResponseError` from [AxiosUtils](../utils/axios.md) does:

1. **Cleans the stack trace** removing internal Axios noise
2. **Extracts status** from multiple possible sources
3. **Extracts message** from multiple possible sources
4. **Generates cURL** of the failed request (for debugging)

### Automatic cURL Generation

```typescript
// Original error
AxiosError: Request failed with status code 401

// After sanitization - now has .curl!
{
  message: "Unauthorized",
  status: 401,
  curl: "curl -X POST 'https://payment-service/charge' -H 'Content-Type: application/json' -H 'traceid: abc-123' -d '{\"amount\":100}'"
}
```

### Sensitive Fields Removed from cURL

The generated cURL **automatically removes** sensitive data:

| Field           | Reason                    |
| --------------- | ------------------------- |
| `password`      | Credentials               |
| `cpf`           | Personal data (LGPD/GDPR) |
| `authorization` | JWT tokens                |
| `token`         | Various tokens            |

```typescript
// Original request
{
  body: { password: "secret123", email: "user@email.com" },
  headers: { authorization: "Bearer eyJ..." }
}

// Generated cURL (sensitive data filtered)
curl -X POST 'https://api/login' \
  -H 'Content-Type: application/json' \
  -d '{"email":"user@email.com"}'
```

## Creating Custom Spans

Use `withSpan` to instrument internal operations. It creates a child span, runs your function and returns its result:

```typescript
@Controller('process')
export class ProcessController {
  constructor(private readonly http: IHttpAdapter) {}

  @Post()
  async heavyProcess(@Req() request: ApiRequest) {
    const { tracing } = request

    const users = await tracing.withSpan('database-query', () => this.userRepository.findAll())

    const result = await tracing.withSpan('data-processing', (span) => {
      span.setAttribute('users.count', users.length)
      return this.processData(users)
    })

    await tracing.withSpan('external-api-call', () =>
      this.http.request().post('https://external-api.com/notify', result).execute()
    )

    return result
  }
}
```

### What `withSpan` does

1. Creates a span that is a child of the request span.
2. Makes it the active span while the function runs, so spans from automatic instrumentation are nested under it.
3. On error, records the exception, marks the span as `ERROR` and rethrows the same error.
4. Ends the span, on success or failure.

It always returns a `Promise`, even when the function is synchronous.

### Visualization in Zipkin

```
┌─ POST /process ─────────────────────────────────────────────────── 250ms ─┐
│                                                                           │
│  ├─ database-query ────────────────────────────── 80ms ─┤                │
│                                                                           │
│            ├─ data-processing ─────────── 50ms ─┤                        │
│                                                                           │
│                        ├─ external-api-call ───────────────── 120ms ─┤   │
│                                                                           │
└───────────────────────────────────────────────────────────────────────────┘
```

## Adding Events and Attributes

```typescript
@Controller('order')
export class OrderController {
  constructor(private readonly http: IHttpAdapter) {}

  @Post()
  async createOrder(@Req() request: ApiRequest) {
    const { tracing, body } = request

    // Attributes - span metadata
    tracing.addAttribute('order.items_count', body.items.length)
    tracing.addAttribute('order.total_value', body.totalValue)
    tracing.addAttribute('user.id', request.user.id)

    // Events - timestamps
    tracing.addEvent('order.validated')

    const order = await this.orderService.create(body)
    tracing.addEvent('order.created', { orderId: order.id })

    await this.http.request().post('http://notification-service/send', { orderId: order.id }).execute()
    tracing.addEvent('notification.sent')

    return order
  }
}
```

## Complete Example: Microservice Communication

```typescript
// orders-service/order.controller.ts
@Controller('orders')
export class OrderController {
  constructor(private readonly http: IHttpAdapter) {}

  @Post()
  async create(@Req() request: ApiRequest) {
    const { tracing, body } = request

    tracing.addAttribute('order.value', body.totalValue)

    // 1. Validate user in user-service
    tracing.addEvent('validating-user')
    const user = await tracing.withSpan('user-service.validate', () =>
      this.http.request().get<User>(`http://user-service/users/${body.userId}`).propagateAuthorization().execute()
    )
    tracing.addAttribute('user.id', user.id)

    // 2. Check inventory in inventory-service
    tracing.addEvent('checking-inventory')
    await tracing.withSpan('inventory-service.check', () =>
      this.http.request().post('http://inventory-service/check', { items: body.items }).execute()
    )

    // 3. Process payment in payment-service
    tracing.addEvent('processing-payment')
    const payment = await tracing.withSpan('payment-service.charge', () =>
      this.http
        .request()
        .post<Payment>('http://payment-service/charge', { amount: body.totalValue, userId: body.userId })
        .execute()
    )
    tracing.addAttribute('payment.id', payment.id)

    // 4. Create order
    const order = await this.orderService.create(body)
    tracing.addEvent('order.created', { orderId: order.id })

    // 5. Notify (fire and forget with same traceid)
    this.http
      .request()
      .post('http://notification-service/send', {
        type: 'order_created',
        orderId: order.id
      })
      .execute()
      .catch(() => {}) // Best effort

    return order
  }
}
```

### Resulting Timeline in Zipkin

```
traceid: abc-123-def-456

├─ POST /orders ────────────────────────────────────────────────────── 450ms
│   │
│   ├─ user-service.validate ──────────────────── 45ms
│   │   └─ GET /users/123 ──────────────────────── 42ms (user-service)
│   │
│   ├─ inventory-service.check ────────────────── 65ms
│   │   └─ POST /check ─────────────────────────── 62ms (inventory-service)
│   │
│   ├─ payment-service.charge ─────────────────── 180ms
│   │   └─ POST /charge ────────────────────────── 175ms (payment-service)
│   │       └─ external-gateway.process ─────────── 150ms (payment makes external call)
│   │
│   └─ notification-service.send ──────────────── 25ms
│       └─ POST /send ──────────────────────────── 22ms (notification-service)

Events:
  • validating-user      @ 0ms
  • checking-inventory   @ 47ms
  • processing-payment   @ 115ms
  • order.created        @ 300ms

Attributes:
  • order.value: 299.99
  • user.id: usr_abc123
  • payment.id: pay_abc123
```

## Automatic Attributes

The interceptor automatically adds these attributes to each span:

| Attribute          | Example                 | Description       |
| ------------------ | ----------------------- | ----------------- |
| `http.method`      | `POST`                  | HTTP method       |
| `http.url`         | `/users/:uuid`          | Generalized path  |
| `context`          | `UserController.create` | Controller.method |
| `traceid`          | `abc-123-def-456`       | Unique tracing ID |
| `http.status_code` | `201`                   | Response status   |

## Related

- [AxiosUtils](../utils/axios.md) — Retry and error sanitization
- [TracingType](../utils/request.md) — Complete tracing type
- [HttpLoggerInterceptor](./http-logger.interceptor.md) — Traceid propagation to logs
- [ExceptionHandlerFilter](./exception-handler.filter.md) — Span finalization on error, including request timeouts
