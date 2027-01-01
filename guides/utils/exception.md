# Exception

`BaseException` is the base class for the project's API exceptions. It provides
consistent status, metadata, cause, and operation handling for errors processed
by the global exception filter. Third-party and runtime errors do not inherit
from it automatically.

## Purpose

Use the project API exceptions when an error should follow the application's
standard HTTP response and logging behavior. The global filter also handles
other thrown errors and normalizes them for its response.

## BaseException - Foundation for API Exceptions

`BaseException` extends NestJS `HttpException` and carries API exception
metadata:

```typescript
export class BaseException extends HttpException {
  [CORRELATION_ID_HEADER]!: string
  operation!: string
  readonly statusCode: number // HTTP status code
  readonly code?: string // Optional error code
  readonly metadata: ParametersType = {}

  constructor(message: MessageType, status: HttpStatus, parameters?: ParametersType) {
    // Extends NestJS HttpException with enhanced capabilities
  }
}
```

**Key Features:**

- ✅ **Observability**: The global filter adds request and OpenTelemetry identifiers to API errors
- ✅ **Consistent Structure**: All errors have the same format
- ✅ **Rich Context**: Detailed error information for debugging
- ✅ **Frontend Details**: `details` field shown to users in frontend
- ✅ **Operation Tracking**: `operation` identifies where the error occurred in logs
- ✅ **Type Safety**: Full TypeScript support with proper types
- ✅ **Stack Traces**: Automatic stack trace capture

## Built-in Exception Types

The system provides pre-defined exceptions for common HTTP scenarios:

```typescript
// Standard HTTP error types available
ApiInternalServerException // 500 - Server errors
ApiNotFoundException // 404 - Resource not found
ApiConflictException // 409 - Business logic conflicts
ApiUnprocessableEntityException // 422 - Validation errors
ApiUnauthorizedException // 401 - Authentication required
ApiBadRequestException // 400 - Invalid request format
ApiForbiddenException // 403 - Permission denied
ApiTimeoutException // 408 - Request timeout
```

### Constructor signatures

The built-in `Api...Exception` classes take an `ApiExceptionOptions` object,
not a message string:

```typescript
throw new ApiNotFoundException({ message: 'userNotFound' })
throw new ApiUnprocessableEntityException({
  message: 'cannotUpdateDeletedUser',
  metadata: { operation: `${UserEntity.name}.updateEmail` }
})
```

Custom exception classes define their own constructor signatures. A custom
`ApiPaymentException` may accept a string, for example, while
`ExternalServiceException` may accept a service name, message, and metadata.
Follow the constructor of the exception being used; do not assume custom
exceptions share the built-in `ApiExceptionOptions` signature.

## Critical Fields for Frontend Integration

### details - User-Visible Error Details

The `details` parameter is **directly shown to users in the frontend**. This field is perfect for validation errors, missing fields, or any user-actionable information.

**Practical Example - Zod Validation Errors:**

```typescript
export class UserCreateUsecase implements IUsecase {
  async execute(input: UserCreateInput): Promise<UserCreateOutput> {
    try {
      // Validate input with Zod
      const validatedInput = userCreateSchema.parse(input)
    } catch (zodError) {
      // Transform Zod errors to user-friendly details
      const validationDetails = zodError.errors.map((err) => ({
        field: err.path.join('.'),
        message: err.message,
        value: err.code
      }))

      throw new ApiBadRequestException({
        message: 'validationFailed',
        metadata: {
          operation: `${UserCreateUsecase.name}.execute`,
          details: validationDetails
        }
      })
    }
  }
}
```

**What the Frontend Receives:**

```json
{
  "error": {
    "code": "validationFailed",
    "message": ["Validation failed"],
    "details": [
      {
        "field": "email",
        "message": "Invalid email format",
        "value": "invalid_string"
      },
      {
        "field": "password",
        "message": "Password must be at least 8 characters",
        "value": "too_small"
      },
      {
        "field": "age",
        "message": "Age must be a positive number",
        "value": "invalid_type"
      }
    ]
  }
}
```

**Other Practical Uses for details:**

```typescript
// File upload errors
throw new ApiBadRequestException({
  message: 'fileUploadFailed',
  metadata: {
    operation: `${FileUploadService.name}.uploadAvatar`,
    details: ['File too large (maximum 5 MB)', 'Invalid format (allowed: jpg, png)']
  }
})

// Business rule violations
throw new ApiUnprocessableEntityException({
  message: 'businessRuleViolation',
  metadata: {
    operation: `${OrderProcessUsecase.name}.validateOrder`,
    details: ['Minimum order amount not met', 'Product is out of stock']
  }
})

// Permission details
throw new ApiForbiddenException({
  message: 'insufficientPermissions',
  metadata: {
    operation: `${UserDeleteUsecase.name}.execute`,
    details: ['Missing admin_users_delete permission']
  }
})
```

### operation - Error Location Tracking

The `operation` field identifies **exactly where in your code** the error occurred. This is crucial for debugging and helps developers quickly locate issues.

**Common Patterns:**

```typescript
// Pattern: ClassName.methodName
throw new ApiNotFoundException({
  message: 'userNotFound',
  metadata: {
    operation: `${UserRepository.name}.findByEmail`,
    details: ['No user matched the supplied email']
  }
})

// Pattern: ClassName.methodName
throw new ApiTimeoutException({
  message: 'databaseTimeout',
  metadata: {
    operation: `${DatabaseService.name}.connectToMongo`,
    details: ['Connection timed out after 30 seconds']
  }
})

// A more specific method can identify a nested step when needed
throw new ApiConflictException({
  message: 'duplicateEntity',
  metadata: {
    operation: `${UserCreateUsecase.name}.validateUniqueEmail`,
    details: ['Email is already in use']
  }
})

throw new ExternalServiceException('PaymentAPI', 'gatewayUnavailable', {
  operation: `${PaymentService.name}.processCharge`,
  details: ['Stripe charge request failed']
})
```

For classes whose methods throw errors without an existing operation, prefer
the class-level [`WithErrorOperation`](../decorators/with-error-operation.md)
decorator. Set `metadata.operation` manually when a more specific step or
boundary is important. Use `ClassName.name` rather than repeating the class name
as a string. The operation is used for server-side logging; it is not included
in the current `ApiErrorType` response body.

**Benefits of Good Operation:**

- **Fast Debugging**: Developers know exactly where to look
- **Log Filtering**: Easy to filter logs by component or layer
- **Monitoring**: Track error patterns by operation
- **Team Communication**: Clear error location in bug reports

## Usage in Business Logic

```typescript
// Use case throwing business logic errors
export class UserCreateUsecase implements IUsecase {
  async execute(input: UserCreateInput): Promise<UserCreateOutput> {
    const existingUser = await this.userRepository.findByEmail(input.email)

    if (existingUser) {
      throw new ApiConflictException({
        message: 'userAlreadyExists',
        metadata: {
          operation: `${UserCreateUsecase.name}.execute`,
          details: [`Email ${input.email} is already in use`]
        }
      })
    }

    // Business logic continues...
  }
}

// Repository throwing not found errors
export class UserRepository implements IUserRepository {
  async findById(id: string): Promise<UserEntity> {
    const user = await this.model.findById(id)

    if (!user) {
      throw new ApiNotFoundException({
        message: 'userNotFound',
        metadata: {
          operation: `${UserRepository.name}.findById`,
          details: [`No user found for id ${id}`]
        }
      })
    }

    return new UserEntity(user)
  }
}
```

## Creating Custom Exceptions

For domain-specific errors, you can easily create custom exceptions:

```typescript
// Custom business domain exception
export class OrderProcessingException extends BaseException {
  static STATUS = HttpStatus.UNPROCESSABLE_ENTITY

  constructor(message?: MessageType, parameters?: ParametersType) {
    super(message ?? 'orderProcessingFailed', OrderProcessingException.STATUS, parameters)
  }
}

// Payment-specific exception
export class PaymentFailedException extends BaseException {
  static STATUS = HttpStatus.PAYMENT_REQUIRED // 402

  constructor(message?: MessageType, parameters?: ParametersType) {
    super(message ?? 'paymentProcessingFailed', PaymentFailedException.STATUS, parameters)
  }
}

// External service exception
export class ExternalServiceException extends BaseException {
  static STATUS = HttpStatus.BAD_GATEWAY // 502

  constructor(serviceName: string, message?: MessageType, parameters?: ParametersType) {
    super(message ?? `${serviceName}ServiceUnavailable`, ExternalServiceException.STATUS, {
      ...parameters,
      service: serviceName
    })
  }
}
```

### Using Custom Exceptions

```typescript
export class OrderPaymentUsecase implements IUsecase {
  async execute(input: OrderPaymentInput): Promise<OrderPaymentOutput> {
    // Domain-specific error handling
    const order = await this.orderRepository.findById(input.orderId)

    if (order.status !== 'pending') {
      throw new OrderProcessingException('orderNotPayable', {
        operation: `${OrderPaymentUsecase.name}.execute`,
        details: [`Order ${order.id} cannot be paid while in ${order.status} status`]
      })
    }

    try {
      // Process payment with external service
      const payment = await this.paymentService.charge(input.amount)
    } catch (error) {
      // Transform external errors to our format
      throw new PaymentFailedException('creditCardDeclined', {
        operation: `${OrderPaymentUsecase.name}.execute`,
        details: [`Payment failed for order ${order.id}`],
        cause: error
      })
    }
  }
}

export class ExternalApiUsecase implements IUsecase {
  async execute(input: ApiInput): Promise<ApiOutput> {
    try {
      const response = await this.httpClient.get('/external-api')
      return response.data
    } catch (error) {
      // Standardize external service errors
      throw new ExternalServiceException('PaymentGateway', 'serviceTimeout', {
        operation: `${ExternalApiUsecase.name}.execute`,
        details: ['Request to /external-api timed out after 30 seconds']
      })
    }
  }
}
```

## ApiObservabilityError

`ApiObservabilityError` is the observability object added to an API error by
`ExceptionHandlerFilter` from the current `RequestContextStore`:

```typescript
export type ApiObservabilityError = {
  traceId: string
  correlationId: string
  spanId: string
  requestId: string
}
```

The fields are intentionally distinct:

- `correlationId` associates one application operation across components and services.
- `requestId` identifies the individual HTTP request handled by this service.
- `traceId` identifies the OpenTelemetry distributed trace.
- `spanId` identifies this particular span within that trace.

The correlation and request IDs use `x-correlation-id` and `x-request-id`.
OpenTelemetry supplies `traceId` and `spanId`; `x-trace-id` is a convenience
header containing the trace ID, not a replacement for OpenTelemetry trace
context propagation.

## Error Response Structure

The global filter returns the error details under `error` and the four IDs
under its nested `observability` property:

```typescript
export type ApiErrorType = {
  error: {
    code: ParametersType['code']
    status: string | number
    message: string[]
    details?: ParametersType['details']
    name: string
    timestamp: string
    path: string
    observability: ApiObservabilityError
  }
}
```

### Example Error Response

```json
{
  "error": {
    "code": "USER_ALREADY_EXISTS",
    "status": 409,
    "message": ["User with this email already exists"],
    "name": "ApiConflictException",
    "timestamp": "2024-01-15T10:30:00Z",
    "path": "/api/v1/users",
    "observability": {
      "correlationId": "corr-...",
      "requestId": "req-...",
      "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
      "spanId": "00f067aa0ba902b7"
    }
  }
}
```

## Benefits of Centralization

### Consistency

- All errors follow the same structure and format
- Standardized tracing integration across all exceptions
- Uniform API responses for frontend consumption

### Debugging & Monitoring

- API errors include the available correlation, request, trace, and span IDs in `observability`
- Rich context information for troubleshooting
- Structured error data for monitoring and alerting

### Type Safety

- Full TypeScript support with proper error types
- Compile-time validation of error parameters
- IDE autocompletion for error details

### Maintainability

- Single place to modify error handling behavior
- Easy to add new custom exceptions following the same pattern
- Consistent error handling across different domains

### Frontend Integration

- Predictable error structure for API consumers
- Standard error codes for specific handling
- Rich error details when needed for user feedback

## Exception Factory - Converting External Errors

For scenarios where you need to **transform external HTTP responses or third-party errors** into your standardized exception format, the `toApiException` factory provides seamless conversion.

### When to Use Exception Factory

**Perfect for these scenarios:**

- 🔗 **External API Integration**: Transform third-party API errors
- 📡 **HTTP Client Responses**: Convert generic HTTP status codes
- 🔄 **Error Forwarding**: Keep operation attribution while mapping service errors
- 🎯 **Microservice Communication**: Standardize inter-service error handling

### Basic Usage

```typescript
import { toApiException } from '@/utils/exception'

export class PaymentService {
  async processPayment(data: PaymentData): Promise<PaymentResult> {
    try {
      const response = await this.paymentGateway.charge(data)
      return response.data
    } catch (externalError) {
      // Transform external error to our standard format
      throw toApiException({
        status: externalError.status, // HTTP status from external API
        message: 'paymentProcessingFailed', // Our standardized message
        metadata: {
          operation: `${PaymentService.name}.processPayment`,
          cause: externalError,
          details: [
            `Stripe failed transaction ${data.transactionId} for amount ${data.amount}`
          ]
        }
      })
    }
  }
}
```

### Advanced Examples

**External API Integration:**

```typescript
export class UserSyncService {
  async syncUserFromCRM(userId: string): Promise<UserEntity> {
    const response = await fetch(`${this.crmBaseUrl}/users/${userId}`)

    if (!response.ok) {
      // Convert HTTP response to our exception format
      throw toApiException({
        status: response.status, // 404, 401, 500, etc.
        message: 'externalUserNotFound',
        metadata: {
          operation: `${UserSyncService.name}.syncUserFromCRM`,
          details: [`CRM returned status ${response.status} for user ${userId}`]
        }
      })
    }

    return new UserEntity(await response.json())
  }
}
```

**Microservice Error Forwarding:**

```typescript
export class OrderService {
  async validateInventory(items: OrderItem[]): Promise<void> {
    try {
      await this.inventoryService.checkAvailability(items)
    } catch (inventoryError) {
      // Forward inventory service error with its cause and this operation
      throw toApiException({
        status: inventoryError.statusCode,
        message: 'inventoryValidationFailed',
        metadata: {
          operation: `${OrderService.name}.validateInventory`,
          details: ['Inventory service rejected the availability check'],
          cause: inventoryError
        },
      })
    }
  }
}
```

**Database Connection Errors:**

```typescript
export class DatabaseHealthService {
  async checkConnection(): Promise<HealthStatus> {
    try {
      await this.connection.ping()
      return { status: 'healthy' }
    } catch (dbError) {
      // Convert database errors to HTTP format
      const httpStatus = this.mapDatabaseErrorToHttp(dbError.code)

      throw toApiException({
        status: httpStatus,
        message: 'databaseConnectionFailed',
        metadata: {
          operation: `${DatabaseHealthService.name}.checkConnection`,
          details: [`Database connection failed with code ${dbError.code}`],
          cause: dbError
        },
      })
    }
  }

  private mapDatabaseErrorToHttp(errorCode: string): number {
    const errorMap = {
      ECONNREFUSED: 503, // Service Unavailable
      ETIMEDOUT: 408, // Request Timeout
      ENOTFOUND: 502, // Bad Gateway
      ECONNRESET: 503 // Service Unavailable
    }
    return errorMap[errorCode] ?? 500
  }
}
```

### Status Code Mapping

The factory automatically maps HTTP status codes to appropriate exception classes:

```typescript
// Automatic mapping examples:
toApiException({ status: 400 }) // → ApiBadRequestException
toApiException({ status: 401 }) // → ApiUnauthorizedException
toApiException({ status: 403 }) // → ApiForbiddenException
toApiException({ status: 404 }) // → ApiNotFoundException
toApiException({ status: 408 }) // → ApiTimeoutException
toApiException({ status: 409 }) // → ApiConflictException
toApiException({ status: 422 }) // → ApiUnprocessableEntityException
toApiException({ status: 999 }) // → ApiInternalServerException (fallback)
```

### Preserving the original cause

Pass the caught error as `metadata.cause` to preserve it for server-side
diagnostics. The API response does not expose the cause or the `operation`:

```typescript
const externalError = new Error('Payment gateway timeout')
const ourException = toApiException({
  status: 408,
  message: 'paymentTimeout',
  metadata: {
    operation: `${PaymentService.name}.processPayment`,
    cause: externalError
  }
})

expect(ourException.cause).toBe(externalError)
```

### Benefits of Exception Factory

**Consistency Across Integrations:**

- All external errors follow the same format as internal errors
- Unified error handling in controllers and filters
- Standard `details` and operation metadata for errors

**Debugging & Monitoring:**

- Preserves original error information for troubleshooting
- Clear separation between operation metadata and the original error cause
- Correlation and OpenTelemetry trace context remain distinct across service boundaries

**Type Safety:**

- Full TypeScript support for external error transformation
- Compile-time validation of status codes and parameters
- IDE autocompletion for error factory options
