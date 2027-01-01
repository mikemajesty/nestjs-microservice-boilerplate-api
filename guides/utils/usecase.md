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
  async execute(input: UserCreateInput, tracing: ApiTracingInput): Promise<UserCreateOutput> {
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
// src/modules/user/interfaces.ts - Module contract implements IUsecase
export abstract class IUserCreate implements IUsecase {
  abstract execute(input: UserCreateInput, trace: ApiTracingInput): Promise<UserCreateOutput>
}
```

### Connecting Adapters to Use Cases

The connection between adapters and actual use cases happens in the module's `module.ts` file:

```typescript
// src/modules/user/module.ts
@Module({
  providers: [
    {
      provide: IUserCreate,
      useFactory: (repository: IUserRepository, logger: ILoggerAdapter) =>
        new UserCreateUsecase({ repository, logger }),
      inject: [IUserRepository, ILoggerAdapter]
    }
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

## Validate body and route params separately

`@ValidateSchema` applies schemas to method arguments by position. When a
request body and route params have different contracts, define a schema and
inferred input type for each argument instead of combining them into one input:

```typescript
export const ProductUpdateSchema = ProductEntitySchema.pick({ name: true }).partial()
export const ProductUpdateParamsSchema = ProductEntitySchema.pick({ id: true })

export type ProductUpdateInput = InferSchema<typeof ProductUpdateSchema>
export type ProductUpdateParamsInput = InferSchema<typeof ProductUpdateParamsSchema>

@ValidateSchema(ProductUpdateSchema, ProductUpdateParamsSchema)
async execute(input: ProductUpdateInput, params: ProductUpdateParamsInput): Promise<ProductUpdateOutput> {
  const product = await this.repository.findById(params.id)
  product.merge(input)
  return product.toData()
}
```

The first schema validates `input` (typically the body); the second validates
`params` (typically route parameters). The controller passes them as separate
arguments. This keeps their validation independent and makes their roles
explicit inside the use case. Any later argument, such as `ApiTracingInput`,
is left unchanged unless another schema is supplied for that position.

See [`@ValidateSchema`](../decorators/validate-schema.md) for how validation
issues from multiple arguments are collected.

---

## How to Use

### Creating a New Use Case

1. **Define in Core Layer**:

```typescript
type ProductCreateUsecaseArgs = {
  readonly repository: IProductRepository
  readonly logger: ILoggerAdapter
}

export class ProductCreateUsecase implements IUsecase {
  private readonly args: ProductCreateUsecaseArgs

  constructor(args: ProductCreateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(ProductCreateSchema)
  async execute(input: ProductCreateInput, { tracing }: ApiTracingInput): Promise<ProductCreateOutput> {
    // 1. Validate business rules
    // 2. Create domain entities
    // 3. Persist through repository interface
    // 4. Log events
    // 5. Return result
  }
}
```

2. **Create Adapter in Module Layer**:

```typescript
export abstract class IProductCreate implements IUsecase {
  abstract execute(input: ProductCreateInput, trace: ApiTracingInput): Promise<ProductCreateOutput>
}
```

3. **Wire in Module and Controller**:

```typescript
// src/modules/product/module.ts - Connect contract to use case
@Module({
  providers: [
    {
      provide: IProductCreate,
      useFactory: (repository: IProductRepository, logger: ILoggerAdapter) =>
        new ProductCreateUsecase({ repository, logger }),
      inject: [IProductRepository, ILoggerAdapter]
    }
  ]
})
export class ProductModule {}

// src/modules/product/controller.ts - Use contract in controller
@Controller('products')
export class ProductController {
  constructor(private readonly productCreate: IProductCreate) {}

  @Post()
  async create(@Req() { body, user, tracing }: ApiRequest) {
    return this.productCreate.execute(body as ProductCreateInput, { user, tracing })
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
export type ProductCreateInput = InferSchema<typeof ProductCreateSchema>
export type ProductCreateOutput = CreatedModel

// TypeScript ensures correct usage throughout the application
```

### Testing Simplification

```typescript
// Mock any use case easily
const mockUseCase: IUsecase = {
  execute: MockUtils.mockResolvedValue<unknown>(expectedResult)
}
```

### Dependency Injection

The interface makes it easy to swap implementations:

```typescript
// Development
providers: [{ provide: IUserCreate, useFactory: (...args) => new UserCreateUsecase(args) }]

// Testing
providers: [{ provide: IUserCreate, useClass: MockUserCreateUsecase }]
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
