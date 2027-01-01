# Logger

Structured logging service built on **Pino** with automatic shipping to **Grafana Loki**, request correlation metadata, **cURL generation** for requests, and **pretty console output** in development.

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           LOGGING FLOW                                      │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  Your Code                                                                  │
│      │                                                                      │
│      │ logger.info({ message: '...' })                                      │
│      ▼                                                                      │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │  LoggerService (Pino)                                                │   │
│  │                                                                      │   │
│  │  Enriches with:                                                      │   │
│  │  • x-correlation-id (from the current request context, when present) │   │
│  │  • application name                                                  │   │
│  │  • context (controller/method)                                       │   │
│  │  • createdAt timestamp                                               │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                    │                                                        │
│          ┌────────┴────────┐                                               │
│          ▼                 ▼                                               │
│   ┌─────────────┐   ┌─────────────┐                                        │
│   │  Console    │   │  Loki       │                                        │
│   │  (Pretty)   │   │  (JSON)     │                                        │
│   │             │   │             │                                        │
│   │  level:     │   │  level:     │                                        │
│   │  trace+     │   │  info+      │                                        │
│   └─────────────┘   └─────────────┘                                        │
│         │                 │                                                │
│         ▼                 ▼                                                │
│   Terminal Output    Grafana Loki                                          │
│   (Development)      (Production)                                          │
│                           │                                                │
│                           ▼                                                │
│                      ┌─────────────┐                                       │
│                      │  Grafana    │                                       │
│                      │  Dashboard  │                                       │
│                      └─────────────┘                                       │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

## Log Levels

| Level   | Method           | When to Use                 | Sent to Loki |
| ------- | ---------------- | --------------------------- | ------------ |
| `trace` | -                | Internal pino level         | ❌           |
| `debug` | `logger.debug()` | Development debugging       | ❌           |
| `info`  | `logger.info()`  | Normal operations           | ✅           |
| `warn`  | `logger.warn()`  | Potential issues            | ✅           |
| `error` | `logger.error()` | Errors (caught)             | ✅           |
| `fatal` | `logger.fatal()` | Critical errors (app exits) | ✅           |
| `silent` | - | Suppresses Pino log output | ❌ |

## ILoggerAdapter Interface

```typescript
import type { AppHttpLogger, ErrorType, LogMessageOptions } from '@/infra/logger/types'
import { LogLevelEnum } from '@/infra/logger/types'

abstract class ILoggerAdapter {
  abstract logger: AppHttpLogger
  abstract connect<TLevel = LogLevelEnum>(logLevel?: TLevel): void
  abstract setApplication(app: string): void
  abstract log(message: string): void
  abstract debug(input: LogMessageOptions): void
  abstract info(input: LogMessageOptions): void
  abstract warn(input: LogMessageOptions): void
  abstract error(error: ErrorType, message?: string): void
  abstract fatal(error: ErrorType, message?: string): void
}
```

## Usage Examples

### `logger.info()` — Normal Operations

```typescript
@Injectable()
export class OrderService {
  constructor(private readonly logger: ILoggerAdapter) {}

  async createOrder(data: CreateOrderDTO) {
    this.logger.info({
      message: 'Creating new order',
      metadata: {
        operation: `${OrderService.name}.createOrder`,
        userId: data.userId,
        itemsCount: data.items.length,
        totalValue: data.totalValue
      }
    })

    // ... create order

    this.logger.info({
      message: 'Order created successfully',
      metadata: { operation: `${OrderService.name}.createOrder`, orderId: order.id }
    })
  }
}
```

**Output (Console):**

```
INFO [2025-12-17 10:30:45]: [nestjs-microservice-boilerplate-api] Creating new order
```

**Output (Loki JSON):**

```json
{
  "level": "info",
  "message": "Creating new order",
  "context": "OrderService.createOrder",
  "x-correlation-id": "corr-abc-123",
  "application": "nestjs-microservice-boilerplate-api",
  "createdAt": "2025-12-17T10:30:45.000Z",
  "userId": "user-123",
  "itemsCount": 3,
  "totalValue": 299.99
}
```

### `logger.debug()` — Development Only

```typescript
async processPayment(orderId: string) {
  this.logger.debug({
    message: 'Payment processing started',
    metadata: { operation: `${PaymentService.name}.processPayment`, orderId, gateway: 'stripe' }
  })

  // Debug logs are NOT sent to Loki (level: trace in console only)
}
```

### `logger.warn()` — Potential Issues

```typescript
async findUser(id: string) {
  const user = await this.userRepository.findById(id)

  if (!user.emailVerified) {
    this.logger.warn({
      message: 'User accessing system without verified email',
      metadata: { operation: `${UserService.name}.findUser`, userId: id, email: user.email }
    })
  }

  return user
}
```

**Output (Loki JSON):**

```json
{
  "level": "warn",
  "message": "User accessing system without verified email",
  "context": "UserService.findUser",
  "x-correlation-id": "corr-abc-123",
  "application": "nestjs-microservice-boilerplate-api",
  "createdAt": "2025-12-17T10:30:45.000Z",
  "userId": "user-123",
  "email": "john@example.com"
}
```

### `logger.error()` — Caught Errors

```typescript
async chargeCustomer(customerId: string, amount: number) {
  try {
    await this.paymentGateway.charge(customerId, amount)
  } catch (error) {
    this.logger.error(error as ErrorType, 'Payment charge failed')
    throw new ApiPaymentException('Payment failed')
  }
}
```

**Output (Loki JSON):**

```json
{
  "level": "error",
  "message": ["Payment charge failed"],
  "context": "PaymentService.chargeCustomer",
  "type": "ApiPaymentException",
  "application": "nestjs-microservice-boilerplate-api",
  "createdAt": "2025-12-17T10:30:45.000Z",
  "statusCode": 402,
  "stack": "Error: Payment failed at PaymentService.chargeCustomer..."
}
```

### `logger.fatal()` — Critical (App Exits)

```typescript
async connectDatabase() {
  try {
    await this.database.connect()
  } catch (error) {
    this.logger.fatal(error as ErrorType, 'Database connection failed - cannot start application')
    // App exits with process.exit(1) after fatal log
  }
}
```

## Request and trace identifiers in logs

The Fastify `onRequest` hook stores request context in `AsyncLocalStorage`
before guards run. `LoggerService.debug()`, `info()`, and `warn()` add the
current `x-correlation-id` to their metadata when one is present. The Pino HTTP
request log includes `requestId` and an `observability` object with
`correlationId`, `requestId`, and `traceId`. Error responses and the exception
filter's error log use `ApiObservabilityError`, which also contains `spanId`.

These values have different roles: `correlationId` links an operation across
services, `requestId` identifies one HTTP request, `traceId` identifies an
OpenTelemetry trace, and `spanId` identifies one span in that trace. See
[Request Context](../utils/request-context.md).

```typescript
// The logger reads correlationId from the current async request context:
this.logger.info({ message: 'Processing order' })
// Output includes: { "x-correlation-id": "corr-abc-123", ... }

this.logger.warn({ message: 'Low inventory' })
// Output includes the same correlation ID while inside the same request.

this.logger.error(error)
// Error logs include observability IDs when the exception filter attached them.
```

Use `correlationId` to find application logs across service boundaries and
`traceId` to inspect the distributed span tree in the tracing backend. A
correlation ID is not an OpenTelemetry trace ID.

For a background job, establish a correlation ID without changing global
logger bindings:

```typescript
import { RequestContextStore } from '@/utils/request/context'

await RequestContextStore.runWithCorrelationId(job.id, async () => {
  this.logger.info({ message: 'Processing job' })
  await this.processJob(job)
})
```

This only sets `correlationId`; it does not create an OpenTelemetry trace or
span. The context is isolated from other concurrent jobs. Use OpenTelemetry
tracing APIs separately when a background job needs a trace.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                  CORRELATION ID IN LOGS                                     │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  Request arrives                                                            │
│      │                                                                      │
│      │ x-correlation-id: "corr-abc-123" (from header or generated)          │
│      ▼                                                                      │
│  TracingInterceptor                                                         │
│      │                                                                      │
│      │ AsyncLocalStorage.run({ correlationId: "corr-abc-123" }, ...)        │
│      ▼                                                                      │
│  Subsequent LoggerService calls include x-correlation-id                    │
│                                                                             │
│  Log 1: { x-correlation-id: "corr-abc-123", message: "Processing order" } │
│  Log 2: { x-correlation-id: "corr-abc-123", message: "Validating user" }   │
│  Log 3: { x-correlation-id: "corr-abc-123", message: "Charging payment" }  │
│                                                                             │
│  In Grafana: Filter by correlation ID across the application logs           │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

**Grafana Loki Query:**

```
{job="nestjs"} |= "corr-abc-123"
```

## Automatic cURL Generation on Errors

Every time an error occurs, the logger automatically generates a **cURL command** to reproduce the exact request. This is powered by [convert-pino-request-to-curl](https://github.com/mikemajesty/convert-pino-request-to-curl).

**Without this feature:**

```
❌ Error logged: "Validation failed"

   Developer: "What was the request body? Headers? URL?"
   *Manually reconstructs curl from scattered log data*
   *Wastes 10 minutes*
```

**With automatic cURL:**

```
✅ Error logged with ready-to-use curl:

curl -X POST 'http://localhost:3000/users' \
  -H 'Content-Type: application/json' \
  -H 'x-correlation-id: corr-abc-123' \
  -d '{"email":"john@example.com","name":"John"}'

   Developer: *Copy, paste, test* ✨
```

### Sensitive Fields Omission

You can configure which fields to hide from the generated cURL:

```typescript
PinoRequestConverter.getCurl(request, ['password', 'cpf', 'authorization', 'token'])
```

The cURL will be generated **without** these sensitive values, making it safe to share in logs.

For more details, see the [library documentation](https://github.com/mikemajesty/convert-pino-request-to-curl).

## HTTP Request Logging

The logger automatically logs HTTP requests with:

| Field       | Description                           |
| ----------- | ------------------------------------- |
| `method`    | HTTP method (GET, POST, etc)          |
| `curl`      | cURL command to reproduce the request |
| `path`      | Full URL path                         |
| `timeTaken` | Response time in ms                   |
| `requestId` | ID assigned to this HTTP request      |
| `observability` | `correlationId`, `requestId`, `traceId`, and `spanId` for the request |

**Automatic cURL Generation:**

```json
{
  "request": {
    "method": "POST",
    "curl": "curl -X POST 'http://localhost:3000/users' -H 'Content-Type: application/json' -d '{\"email\":\"john@example.com\"}'"
  }
}
```

Sensitive fields (`password`, `cpf`) are automatically filtered from the cURL.

## Loki Integration

Logs are shipped to Grafana Loki with:

```typescript
lokiTransport({
  host: process.env.LOKI_URL,
  labels: { job: 'nestjs' },
  interval: 5 // Batch logs every 5 seconds
})
```

**Grafana Queries:**

```logql
# All error logs
{job="nestjs"} | json | level="error"

# Errors for specific user
{job="nestjs"} | json | level="error" | userId="user-123"

# Slow requests (> 1000ms)
{job="nestjs"} | json | timeTaken > 1000

# All logs for a trace
{job="nestjs"} |= "abc-trace-id"

# Logs from specific context
{job="nestjs"} | json | context="OrderService.createOrder"
```

## Related

- [Request Context](../utils/request-context.md) — ID meanings and propagation
- [TracingInterceptor](../middlewares/tracing.interceptor.md) — Distributed tracing with OpenTelemetry
- [Secrets](./secrets.md) — `LOKI_URL` and `LOG_LEVEL` configuration
