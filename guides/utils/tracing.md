# Tracing

Distributed tracing system that automatically instruments your application and sends telemetry data to Zipkin, providing complete visibility into request flows and performance bottlenecks.

## What It Does

The tracing system automatically captures and sends detailed information about:

- **HTTP requests/responses** - Both incoming and outgoing
- **Database operations** - MongoDB, PostgreSQL queries
- **Cache operations** - Redis commands
- **Custom business events** - Manual events you add in use cases

All data is exported to **Zipkin** via OTLP (OpenTelemetry Protocol) for visualization and analysis.

## Automatic Instrumentation

The system automatically instruments these components without any code changes:

### HTTP Requests

```typescript
// Automatically traces all HTTP calls
app.get('/users', handler) // ✅ Traced
app.post('/products', handler) // ✅ Traced
```

### Database Operations

```typescript
// MongoDB operations automatically traced
await User.findOne({ email }) // ✅ Traced as "mongodb => operation-{id}"

// PostgreSQL queries automatically traced
await db.query('SELECT * FROM users') // ✅ Traced as "postgres => query-{id}"

// Redis operations automatically traced
await redis.get('user:123') // ✅ Traced as "redis => command-{id}"
```

### Ignored Endpoints

Some endpoints are automatically excluded from tracing:

- `/health` - Health checks
- `/favicon.ico` - Browser favicon requests
- `/api-docs` - API documentation

## Manual Tracing in Use Cases

Every use case receives a `tracing` object that you can use to add custom events and attributes:

### Available Methods

```typescript
export type TracingType = {
  // Add custom events with optional context
  addEvent: (name: string, attributesOrStartTime?: Attributes | TimeInput) => void

  // Add custom attributes to the current span
  addAttribute: (key: string, value: AnyValue) => void

  // Set span status (success/error)
  setStatus: (status: SpanStatus) => void

  // Run a function inside a child span
  withSpan: <T>(name: string, fn: (span: Span) => Promise<T> | T) => Promise<T>

  // Additional utilities
  span: Span
  tracer: Tracer
  tracerId: string
  finish: () => void
}
```

### Real Usage Examples

Here's how the system is currently used in your use cases:

```typescript
// Cat operations
export class CatCreateUsecase implements IUsecase {
  async execute(input: CatCreateInput, { tracing, user }: ApiTrancingInput): Promise<CatCreateOutput> {
    const entity = new CatEntity({ id: UUIDUtils.v4(), ...input })
    const created = await this.catRepository.create(entity.toData())

    // Log business event with context
    tracing.addEvent('cat-created', { 'user.id': user.id })

    return created
  }
}
```

### Child Spans

For complex operations that need detailed tracing, use `withSpan` to track specific sub-operations:

```typescript
export class OrderProcessUsecase implements IUsecase {
  async execute(input: OrderInput, { tracing }: ApiTrancingInput): Promise<OrderOutput> {
    tracing.addEvent('order-processing-started')

    await tracing.withSpan('payment-processing', async (span) => {
      span.setAttribute('payment.amount', input.totalAmount)
      span.setAttribute('payment.method', input.payment.method)
      await this.processPayment(input.payment)
      span.addEvent('payment-completed')
    })

    await tracing.withSpan('inventory-reservation', async (span) => {
      await this.reserveInventory(input.items)
      span.addEvent('inventory-reserved', { items: input.items.length })
    })

    const order = await this.orderRepository.create(input)
    tracing.addEvent('order-completed')
    return { orderId: order.id }
  }
}
```

`withSpan` creates the child span, keeps it active while the function runs and always ends it. If the function throws, the exception is recorded, the span is marked as `ERROR` and the same error is rethrown.

**When to Use Child Spans:**

- **Complex operations** with multiple distinct phases
- **External API calls** that need separate timing
- **Heavy computations** that might become bottlenecks
- **Parallel operations** where you want individual metrics

### How to Add Custom Tracing

For most use cases, `addEvent()` is sufficient for tracking business events:

```typescript
export class UserRegistrationUsecase implements IUsecase {
  async execute(input: UserInput, { tracing, user }: ApiTrancingInput): Promise<UserOutput> {
    // Simple event logging - covers 90% of use cases
    tracing.addEvent('user-registration-started')

    const newUser = await this.userRepository.create(userData)

    tracing.addEvent('user-created', { 'user.id': newUser.id })

    return newUser
  }
}
```

## Configuration and Setup

### Automatic Initialization

The tracing system starts automatically when your application boots:

- Connects to OTLP endpoint for Zipkin export
- Configures metric and trace exporters
- Sets up automatic instrumentation

### Environment Considerations

```typescript
// Spans are named differently based on environment
// Development: "API => http://localhost:8080/v1/users"
// Production: "API => https://api.company.com/v1/users"
```

### Graceful Shutdown

The system automatically handles shutdown signals:

```bash
# SIGTERM or SIGINT triggers graceful tracing shutdown
# Ensures all spans are properly exported before exit
```

## Benefits for Developers

### Request Flow Visibility

- See the complete journey of each request across services
- Identify slow database queries or external API calls
- Understand dependencies between different components

### Performance Monitoring

- Automatic timing for all operations
- Database query performance tracking
- Redis cache hit/miss patterns

### Business Event Tracking

- Custom events for important business actions
- User activity tracking across different operations
- Audit trails for critical operations

### Debugging Support

- Correlate errors with specific request traces
- See exact sequence of operations leading to issues
- Track down performance bottlenecks quickly

## Best Practices

### Event Naming

```typescript
// ✅ Good - Clear, descriptive event names
tracing.addEvent('user-password-changed', { 'user.id': user.id })
tracing.addEvent('order-payment-failed', { amount })

// ❌ Avoid - Generic or unclear names
tracing.addEvent('event', { info: 'something happened' })
tracing.addEvent('debug', { user: user.toString() })
```

### Useful Attributes

```typescript
// Add context that helps with filtering and analysis
tracing.addAttribute('user.role', user.role)
tracing.addAttribute('operation.batch_size', items.length)
tracing.addAttribute('payment.method', paymentMethod)
```

### Error Handling

```typescript
try {
  await riskyOperation()
  tracing.addEvent('operation-succeeded')
} catch (error) {
  tracing.addEvent('operation-failed', { message: (error as Error).message })
  tracing.setStatus({ code: SpanStatusCode.ERROR })
  throw error
}
```
