# Use Case Interface

Simple contract that ensures consistency across all business logic operations throughout the application, maintaining clean separation between core domain logic and application layers.

## Purpose

The `IUsecase` interface serves as the foundation for all business operations in the application, enforcing a consistent pattern for executing domain logic while maintaining architectural boundaries.

## Use Case Responsibilities and Wiring

### Core Layer Usage

All use cases in the **core layer** implement `IUsecase` directly:

```typescript
// src/core/user/use-cases/user-create.ts
export class UserCreateUsecase implements IUsecase {
  @ValidateSchema(UserCreateSchema)
  async execute(input: UserCreateInput, tracing: ApiTrancingInput): Promise<UserCreateOutput> {
    // Use project dependencies from the use case's args as needed.
    // Their contracts may live in core/, infra/, utils/, or another project area.
  }
}
```

### Application Layer Separation

HTTP controllers normally consume module-level adapter contracts rather than
injecting core use cases directly. The module itself imports the core use case
to bind it to that contract; this is the composition point:

```typescript
// src/modules/user/adapter.ts - Adapter also implements IUsecase
export abstract class IUserCreateAdapter implements IUsecase {
  abstract execute(input: UserCreateInput, trace: ApiTrancingInput): Promise<UserCreateOutput>
}
```

### Connecting Adapters to Use Cases

The connection between adapters and actual use cases happens in the module's `module.ts` file:

```typescript
// src/modules/user/module.ts
@Module({
  providers: [
    // Bind adapter interface to actual core use case
    { provide: IUserCreateAdapter, useClass: UserCreateUsecase },
    { provide: IUserUpdateAdapter, useClass: UserUpdateUsecase },
    { provide: IUserDeleteAdapter, useClass: UserDeleteUsecase }
  ]
})
export class UserModule {}
```

**Key Point**: Both the adapter (interface) and the use case (implementation) implement `IUsecase`, ensuring:

- **Consistent contract**: Same interface for both abstraction and implementation
- **Type safety**: TypeScript ensures matching signatures
- **Clean injection**: NestJS can seamlessly bind abstract to concrete classes

This separation ensures:

- **Clear responsibilities**: Core owns use-case behavior; modules own NestJS wiring
- **Useful abstractions**: Use contracts where they help decouple providers or clarify a boundary
- **Testability**: Core logic can be tested independently
- **Maintainability**: Explicit dependencies make changes and provider choices visible

## How to Use

### Creating a New Use Case

1. **Define in Core Layer**:

```typescript
export class ProductCreateUsecase implements IUsecase {
  private readonly args: ProductCreateUsecaseArgs

  constructor(args: ProductCreateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(ProductCreateSchema)
  async execute(input: ProductCreateInput, { tracing }: ApiTrancingInput): Promise<ProductCreateOutput> {
    // 1. Validate business rules
    // 2. Create domain entities
    // 3. Persist through repository interface
    // 4. Log events
    // 5. Return result
  }

  type ProductCreateUsecaseArgs = {
    readonly repository: IProductRepository
    readonly logger: ILoggerAdapter
  }
}
```

2. **Create Adapter in Module Layer**:

```typescript
export abstract class IProductCreateAdapter implements IUsecase {
  abstract execute(input: ProductCreateInput, trace: ApiTrancingInput): Promise<ProductCreateOutput>
}
```

3. **Wire in Module and Controller**:

```typescript
// src/modules/product/module.ts - Connect adapter to use case
@Module({
  providers: [{ provide: IProductCreateAdapter, useClass: ProductCreateUsecase }]
})
export class ProductModule {}

// src/modules/product/controller.ts - Use adapter in controller
@Controller('products')
export class ProductController {
  constructor(private readonly productCreateAdapter: IProductCreateAdapter) {}

  @Post()
  async create(@Req() { body }: ApiRequest) {
    return this.productCreateAdapter.execute(body)
  }
}
```

## Benefits for Developers

### Consistency

Every business operation follows the same pattern:

- Single `execute` method
- Typed inputs and outputs
- Standardized error handling
- Uniform tracing integration

### Type Safety

```typescript
export type ProductCreateInput = InferSchematypeof ProductCreateSchema>
export type ProductCreateOutput = CreatedModel

// TypeScript ensures correct usage throughout the application
```

### Testing Simplification

```typescript
// Mock any use case easily
const mockUseCase: IUsecase = {
  execute: jest.fn().mockResolvedValue(expectedResult)
}
```

### Dependency Injection

The interface makes it easy to swap implementations:

```typescript
// Development
providers: [{ provide: IUserCreateAdapter, useClass: UserCreateUsecase }]

// Testing
providers: [{ provide: IUserCreateAdapter, useClass: MockUserCreateUsecase }]
```

## Architectural Benefits

### Clean Boundaries

- **Core**: Contains business logic, implements `IUsecase` directly
- **Application**: Uses adapters that implement `IUsecase` for contracts
- **Infrastructure**: Owns shared provider contracts and implementations where appropriate

### Framework Independence

`IUsecase` standardizes the execution shape; it is not the use case's only
dependency. Core use cases may import project contracts and utilities,
including contracts from `infra/`. Keeping NestJS provider wiring out of a
use case makes it easier to test without Nest, without requiring the use case
to have zero project dependencies.

### Scalability

Adding new business operations is straightforward - just implement `IUsecase` and follow the established patterns for validation, logging, and error handling.
