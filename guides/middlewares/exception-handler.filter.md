# Exception Handler Filter

Global exception filter that **standardizes and sanitizes** all API error responses. Every error that occurs in the application passes through this filter, ensuring consistent and secure error output.

## The Problem

```
❌ Without Exception Handler:
- Inconsistent error formats across endpoints
- Sensitive information leaking in errors
- Stack traces exposed to clients
- Different error structures from different sources (Zod, Axios, etc.)

✅ With Exception Handler:
- Unified error response format
- Sensitive errors hidden with generic messages
- All error types normalized
- Traceability through a nested `observability` object
```

## Error Response Structure

Every error follows this robust structure:

```typescript
{
  error: {
    code: "USER_NOT_FOUND",
    status: 404,
    name: "ApiNotFoundException",
    message: ["User not found"],
    timestamp: "2025-01-15T10:30:00.000Z",
    path: "/api/users/123",
    observability: {
      correlationId: "corr-abc",
      requestId: "req-abc",
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      spanId: "00f067aa0ba902b7"
    }
  }
}
```

`observability` is an [`ApiObservabilityError`](../utils/exception.md#apiobservabilityerror).
`correlationId` links an operation across components, `requestId` identifies
this HTTP request, `traceId` identifies the OpenTelemetry trace, and `spanId`
identifies one span in that trace. The filter builds this object from the
current request context; error paths without a populated context may not have
all values.

### Example Responses

**404 - Not Found:**

```json
{
  "error": {
    "code": "USER_NOT_FOUND",
    "status": 404,
    "name": "ApiNotFoundException",
    "message": ["User with ID 123 not found"],
    "timestamp": "2025-01-15 10:30:00",
    "path": "/api/users/123",
    "observability": {
      "correlationId": "corr-abc-123",
      "requestId": "req-abc-123",
      "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
      "spanId": "00f067aa0ba902b7"
    }
  }
}
```

**400 - Validation Error (Zod):**

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "status": 400,
    "name": "ApiBadRequestException",
    "message": ["email: Invalid email", "password: String must contain at least 8 character(s)"],
    "timestamp": "2025-01-15 10:30:00",
    "path": "/api/users",
    "observability": {
      "correlationId": "corr-def-456",
      "requestId": "req-def-456",
      "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
      "spanId": "00f067aa0ba902b7"
    }
  }
}
```

## Error Sanitization with DefaultErrorMessage

Some errors should **never expose internal details** to clients. The `DefaultErrorMessage` map replaces sensitive error messages with generic ones:

```typescript
// src/utils/http-status.ts
export const DefaultErrorMessage: { [key: string]: string } = {
  ECONNREFUSED: 'Connection Refused',
  403: 'You Shall Not Pass',
  405: 'Method Not Allowed',
  500: 'Internal Server Error.',
  502: 'Bad Gateway',
  503: 'Service Unavailable'
  // ... more
}
```

### How It Works

```
┌────────────────────────────────────────────────────────────────────┐
│  Original Error: "ECONNREFUSED: Cannot connect to DB at 10.0.0.5" │
│                                                                    │
│                              ▼                                     │
│                                                                    │
│  DefaultErrorMessage['ECONNREFUSED'] = 'Connection Refused'       │
│                                                                    │
│                              ▼                                     │
│                                                                    │
│  Client sees: "Connection Refused"  ✅ (no IP leaked)             │
└────────────────────────────────────────────────────────────────────┘
```

### Security Benefits

| Original Error               | Sanitized Response       |
| ---------------------------- | ------------------------ |
| `ECONNREFUSED 10.0.0.5:5432` | `Connection Refused`     |
| `Error: DB password invalid` | `Internal Server Error.` |
| `TypeError: Cannot read...`  | `Internal Server Error.` |
| `403: JWT signature invalid` | `You Shall Not Pass`     |

## Error Type Handling

The filter intelligently handles different error sources:

### 1. Zod Validation Errors

```typescript
// Input: ZodError with issues
// Output: Formatted validation messages
{
  "message": [
    "email: Invalid email",
    "array position: 0, property: name: Required"
  ]
}
```

### 2. Axios Errors (External APIs)

```typescript
// Extracts message from external API response
// Or returns generic message if none available
{
  "message": ["External API request failed"]
}
```

### 3. Base Exceptions

```typescript
// Your custom exceptions with proper formatting
throw new ApiNotFoundException({
  message: 'User not found',
  metadata: {
    operation: `${UserService.name}.findById`,
    details: ['No user found for the requested ID']
  }
})
```

## Tracing

When the request has a span (created by the [Tracing Interceptor](./tracing.interceptor.md)), the filter ends it with the error:

- `http.status_code`: the same status sent in the response
- `error.message`: the exception message
- span status `ERROR`, then `finish()`

The filter is the one place that receives every error, including the `ApiTimeoutException` raised by the [Request Timeout Interceptor](./request-timeout.interceptor.md) after it cancels the handler. That is why spans are closed here instead of in an interceptor. `finish()` is idempotent, so a span already ended on success is not ended again.

Errors thrown by guards happen before the Tracing Interceptor creates the request span. Guards record those with `finishTracingWithError` ([`guards/utils.ts`](../../src/middlewares/guards/utils.ts)), which creates and ends a span of its own, so the filter has no span to end for them.

## Registration

The filter is registered globally in `main.ts`:

```typescript
// src/main.ts
const loggerService = app.get(ILoggerAdapter)
app.useGlobalFilters(new ExceptionHandlerFilter(loggerService))
```

## Summary

| Feature             | Description                                          |
| ------------------- | ---------------------------------------------------- |
| **Standardization** | All errors follow same JSON structure                |
| **Sanitization**    | Sensitive errors hidden via `DefaultErrorMessage`    |
| **Traceability**    | Errors expose the available IDs in `observability`   |
| **Multi-source**    | Handles Zod, Axios, HttpException, and custom errors |
| **Logging**         | All errors automatically logged                      |

**Exception Handler Filter** - _Secure, consistent error responses for your API._
