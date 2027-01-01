# Use Case

Use Cases are the **core of Clean Architecture**. They orchestrate the flow of data and business rules, representing a single **user intention** or **system operation**.

## A Note on Clean Architecture: Input Validation Inside the Use Case

This implementation differs from traditional Clean Architecture in one important aspect: **input validation happens inside the use case**, not in an external layer.

In classic Clean Architecture, validation typically occurs in a separate "Input Boundary" or "Request Model" layer before reaching the use case. Here, we chose a different approach — the `@ValidateSchema` decorator validates input **as the first step of the use case execution**.

### Why This Design Decision?

**1. The Use Case Must Be Self-Contained**

A use case should be **complete and testable in isolation**. If validation lives outside, you can't test the use case without also setting up the validation layer. That feels wrong — a use case that accepts invalid data isn't a real use case.

```typescript
// ✅ Self-contained — validation is part of the use case
@ValidateSchema(CatCreateSchema)
async execute(input: CatCreateInput): Promise<CatCreateOutput>

// ❌ Dependent — use case trusts external validation blindly
async execute(input: CatCreateInput): Promise<CatCreateOutput>
```

**2. Input Validation IS Business Logic**

What constitutes "valid input" is a **business decision**:

- "Name must be between 1 and 200 characters" — business rule
- "Age must be between 0 and 30" — business rule
- "Email must be unique" — business rule

These aren't just technical constraints — they're domain knowledge. They belong in the core, not in the HTTP layer.

**3. Tests Become Meaningful**

When testing a use case, the **first test is always input validation**:

```typescript
import { MockUtils, TestUtils } from '@/utils/test'

test('when no input is specified, should expect an error', async () => {
  await TestUtils.expectZodError(
    () => usecase.execute({} as CatCreateInput),
    (issues) => {
      expect(issues).toEqual([...])
    }
  )
})
```

This test would be meaningless if validation happened elsewhere. The use case **defines** what valid input looks like — so it should **enforce** it too.

**4. Single Source of Truth**

The Schema lives next to the use case, and the Input type is derived from it:

```typescript
export const CatCreateSchema = CatEntitySchema.pick({ name: true, breed: true, age: true })
export type CatCreateInput = InferSchema<typeof CatCreateSchema>
```

One file. One schema. One type. No duplication. No drift.

**5. Framework Independence**

Even though `@ValidateSchema` is a decorator, it's **our decorator** — not a framework feature. The validation logic (Zod) is pure TypeScript. You could run this use case from a CLI, a message queue, or a test — and validation would still work identically.

---

## VS Code Snippet

Before diving into patterns, there's a **snippet** that generates the entire use case structure automatically:

```
1. Create a new file: cat-create.ts
2. Type: usecase
3. Press Tab
4. Done! ✨
```

The snippet is located at `.vscode/usecase.code-snippets` and generates:

- Import statements
- Schema derived from entity
- Class implementing `IUsecase`
- `@ValidateSchema` decorator
- Input/Output types at the bottom

This ensures every use case follows the **exact same pattern** from day one.

---

## Use Cases vs Services

In traditional architectures, you often see a `Service` pattern:

```typescript
// ❌ Traditional Service - Multiple responsibilities
@Injectable()
export class CatService {
  async create(input) {
    /* ... */
  }
  async update(input) {
    /* ... */
  }
  async delete(input) {
    /* ... */
  }
  async getById(input) {
    /* ... */
  }
  async list(input) {
    /* ... */
  }
  async importFromCsv(input) {
    /* ... */
  }
  async exportToPdf(input) {
    /* ... */
  }
  // 500+ lines, growing forever...
}
```

**Problems:**

- Single file becomes massive (god class)
- Hard to test individual operations
- Changes in one method can break others
- Multiple developers conflict on same file
- Unclear boundaries between operations

```typescript
// ✅ Use Case Pattern - Single Responsibility
cat-create.ts     → CatCreateUsecase
cat-update.ts     → CatUpdateUsecase
cat-delete.ts     → CatDeleteUsecase
cat-get-by-id.ts  → CatGetByIdUsecase
cat-list.ts       → CatListUsecase
```

**Benefits:**

- **One file = One operation** — Easy to find, test, modify
- **Single Responsibility** — Each use case does exactly one thing
- **Parallel development** — Multiple devs, no conflicts
- **Clear boundaries** — Input → Process → Output
- **Testable** — Small, focused unit tests

---

## Architecture Role

The diagram shows runtime collaboration. It does not impose a source-import
direction; Core may import project contracts such as those in `infra/`.

```
┌─────────────────────────────────────────────────────────────────────┐
│                    USE CASE RUNTIME COLLABORATION                   │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│   ┌─────────────────────────────────────────────────────────────┐  │
│   │  Controller (modules/)                                       │  │
│   │  HTTP layer - receives request, calls use case               │  │
│   └──────────────────────────┬──────────────────────────────────┘  │
│                              │                                      │
│                              ▼                                      │
│   ┌─────────────────────────────────────────────────────────────┐  │
│   │  Use Case (core/)                                            │  │
│   │  Business logic - validates, orchestrates, returns           │  │
│   │                                                              │  │
│   │  • Receives input from controller                            │  │
│   │  • Validates with @ValidateSchema                            │  │
│   │  • Uses Entity for business rules                            │  │
│   │  • Uses Repository for persistence                           │  │
│   │  • Returns typed output                                      │  │
│   └──────────────────────────┬──────────────────────────────────┘  │
│                              │                                      │
│              ┌───────────────┼───────────────┐                     │
│              ▼               ▼               ▼                     │
│   ┌──────────────┐  ┌──────────────┐  ┌──────────────┐            │
│   │   Entity     │  │  Repository  │  │    Libs      │            │
│   │   (core/)    │  │   (core/)    │  │  (infra/)    │            │
│   └──────────────┘  └──────────────┘  └──────────────┘            │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

The Use Case is the **orchestrator** — it knows **what** needs to happen, but delegates **how** to other components.

---

## Location & Naming Conventions

| Convention      | Pattern                        | Example                   |
| --------------- | ------------------------------ | ------------------------- |
| **Folder**      | `src/core/{domain}/use-cases/` | `src/core/cat/use-cases/` |
| **File**        | `{domain}-{action}.ts`         | `cat-create.ts`           |
| **Class**       | `{Domain}{Action}Usecase`      | `CatCreateUsecase`        |
| **Schema**      | `{Domain}{Action}Schema`       | `CatCreateSchema`         |
| **Input Type**  | `{Domain}{Action}Input`        | `CatCreateInput`          |
| **Output Type** | `{Domain}{Action}Output`       | `CatCreateOutput`         |

---

## Anatomy of a Use Case

```typescript
// src/core/cat/use-cases/cat-create.ts

// 1️⃣ External imports first
import { CreatedModel } from '@/infra/repository'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'
import { UUIDUtils } from '@/utils/uuid'

// 2️⃣ Internal imports (same domain)
import { CatEntity, CatEntitySchema } from '../entity/cat'
import { ICatRepository } from '../repository/cat'

// 3️⃣ Schema - derived from Entity schema
export const CatCreateSchema = CatEntitySchema.pick({
  name: true,
  breed: true,
  age: true
})

export type CatCreateUsecaseArgs = {
  readonly repository: ICatRepository
}

// 4️⃣ Use Case class
@WithErrorOperation()
export class CatCreateUsecase implements IUsecase {
  private readonly args: CatCreateUsecaseArgs

  constructor(args: CatCreateUsecaseArgs) {
    this.args = args
  }

  // 6️⃣ Single method with validation decorator
  @ValidateSchema(CatCreateSchema)
  async execute(input: CatCreateInput): Promise<CatCreateOutput> {
    // 7️⃣ Business logic
    const entity = new CatEntity({ id: UUIDUtils.v4(), ...input })
    const created = await this.args.repository.create(entity.toData())

    return created
  }
}

// 8️⃣ Types at the bottom - exported first, private after
export type CatCreateInput = InferSchema<typeof CatCreateSchema>
export type CatCreateOutput = CreatedModel
```

---

## Key Components

### `IUsecase` Interface

Every use case implements `IUsecase`:

```typescript
export interface IUsecase {
  execute(...input: unknown[]): Promise<unknown>
}
```

See [UseCase Utils](../utils/usecase.md) for details.

### `@ValidateSchema` Decorator

**Mandatory** on every `execute()` method:

```typescript
@ValidateSchema(CatCreateSchema)
async execute(input: CatCreateInput): Promise<CatCreateOutput>
```

Validates input before execution. See [ValidateSchema](../decorators/validate-schema.md).

### `@WithErrorOperation()`

Apply this decorator at the use-case class level when errors should identify
the failing `ClassName.methodName`. It adds operation metadata only when the
error does not already have a more specific operation. Do not apply it to
controllers; wrapping controller handlers can break Nest route discovery.
See [WithErrorOperation](../decorators/with-error-operation.md).

### `ApiTracingInput`

For operations that need tracing or user context:

```typescript
async execute(input: CatCreateInput, { tracing, user }: ApiTracingInput)
```

See [Request Utils](../utils/request.md).

### `ICatRepository`

Passed in the use case's named args object — the abstract interface from `core/`:

```typescript
export type CatCreateUsecaseArgs = {
  readonly repository: ICatRepository
}

constructor(args: CatCreateUsecaseArgs) {
  this.args = args
}
```

See [Repository (Core)](./repository.md).

---

## Schema Patterns

### Why Schema is Required

Every use case **must** have a Schema, even for simple operations. Derive the
input type with `InferSchema<typeof Schema>`:

1. **Type Safety** — Input type is inferred from Schema via `InferSchema<typeof Schema>`
2. **Validation** — `@ValidateSchema` uses it to validate input at runtime
3. **Mock Generation** — The mock library can generate test data from the Schema automatically

```typescript
// ✅ Schema + Infer = Type safety + Mock generation
export const CatDeleteSchema = CatEntitySchema.pick({ id: true })

export type CatDeleteInput = InferSchema<typeof CatDeleteSchema>
```

With this pattern, you can generate mocks in tests:

```typescript
// The mock lib reads the Schema and generates valid test data
const input = Schema.mock(CatDeleteSchema).generate()
// { id: '550e8400-e29b-41d4-a716-446655440000' }
```

See [Mock Utils](../tests/mock.md) for details.

---

### Derive Schema from Entity (Best Practice)

**Always** derive use case schemas from the Entity schema when properties match:

```typescript
// ✅ Derived from Entity — single source of truth
export const CatCreateSchema = CatEntitySchema.pick({
  name: true,
  breed: true,
  age: true
})

// ❌ Duplicated — will drift over time
export const CatCreateSchema = z.object({
  name: z.string().min(2).max(200),
  breed: z.string().min(2).max(200),
  age: z.number().min(0).max(200)
})
```

**Why this matters:**

1. **Single Source of Truth** — Entity defines the domain rules, use case reuses them
2. **No Drift** — Change validation in Entity, all use cases update automatically
3. **Less Code** — `.pick()`, `.omit()`, `.partial()` instead of rewriting
4. **Consistency** — Same validation rules everywhere

Use Zod's composition methods:

- `.pick({ field: true })` — Select specific fields
- `.omit({ field: true })` — Exclude specific fields
- `.partial()` — Make all fields optional
- `.and()` — Combine schemas

---

### Pick from Entity (Create)

```typescript
export const CatCreateSchema = CatEntitySchema.pick({
  name: true,
  breed: true,
  age: true
})
```

### Pick ID only (GetById, Delete)

```typescript
export const CatGetByIdSchema = CatEntitySchema.pick({
  id: true
})
```

### Separate body and route params (Update)

```typescript
export const CatUpdateSchema = CatEntitySchema.omit({ id: true }).partial()
export const CatUpdateParamsSchema = CatEntitySchema.pick({ id: true })

export type CatUpdateInput = InferSchema<typeof CatUpdateSchema>
export type CatUpdateParamsInput = InferSchema<typeof CatUpdateParamsSchema>

@ValidateSchema(CatUpdateSchema, CatUpdateParamsSchema)
async execute(input: CatUpdateInput, params: CatUpdateParamsInput): Promise<CatUpdateOutput>
```

The body and route parameters are validated independently, so the use case
keeps `input` (the body) distinct from `params` (the route data).

### Pagination + Search + Sort (List)

```typescript
export const CatListSchema = Schema.intersection(PaginationSchema, SortSchema).and(SearchSchema)
```

---

## Type Organization

**Rule:** Exported types come first, private types after.

```typescript
// ✅ Correct order
export type CatCreateInput = InferSchema<typeof CatCreateSchema>
export type CatCreateOutput = CreatedModel

type InternalHelper = { ... }  // Private types after
```

---

## Common Patterns

### Use Domain Entities Returned by Repositories

Repository methods map persistence records to domain entities. Use the returned
entity directly; do not wrap an already-mapped entity in another `new Entity()`:

```typescript
const cat = await this.catRepository.findById(id)
if (!cat) throw new CatNotFoundException({ identifier: id })

cat.merge(input)
await this.catRepository.updateOne({ id: cat.id }, cat.toData())
```

**Why this matters:**

1. The repository has already mapped database fields such as MongoDB `_id` to
   the entity's `id`.
2. The returned entity provides domain methods such as `merge()`,
   `deactivate()`, and `toData()`.
3. Persistence-specific mapping stays in the repository, not the use case.

---

### Create

```typescript
export type CatCreateUsecaseArgs = {
  readonly repository: ICatRepository
}

@WithErrorOperation()
export class CatCreateUsecase implements IUsecase {
  private readonly args: CatCreateUsecaseArgs

  constructor(args: CatCreateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(CatCreateSchema)
  async execute(input: CatCreateInput): Promise<CatCreateOutput> {
    const entity = new CatEntity({ id: UUIDUtils.v4(), ...input })
    return this.args.repository.create(entity.toData())
  }
}
```

> **Note:** Follow the entity constructor's input contract. This project passes an ID explicitly when creating a cat.

### GetById

```typescript
export type CatGetByIdUsecaseArgs = {
  readonly repository: ICatRepository
}

@WithErrorOperation()
export class CatGetByIdUsecase implements IUsecase {
  private readonly args: CatGetByIdUsecaseArgs

  constructor(args: CatGetByIdUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(CatGetByIdSchema)
  async execute({ id }: CatGetByIdInput): Promise<CatGetByIdOutput> {
    const cat = await this.args.repository.findById(id)
    if (!cat) throw new CatNotFoundException({ identifier: id })
    return cat.toData()
  }
}
```

### Update

```typescript
export type CatUpdateUsecaseArgs = {
  readonly repository: ICatRepository
  readonly logger: ILoggerAdapter
}

@WithErrorOperation()
export class CatUpdateUsecase implements IUsecase {
  private readonly args: CatUpdateUsecaseArgs

  constructor(args: CatUpdateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(CatUpdateSchema, CatUpdateParamsSchema)
  async execute(input: CatUpdateInput, params: CatUpdateParamsInput): Promise<CatUpdateOutput> {
    const cat = await this.args.repository.findById(params.id)
    if (!cat) throw new CatNotFoundException({ identifier: params.id })

    cat.merge(input)

    await this.args.repository.updateOne({ id: cat.id }, cat.toData())
    this.args.logger.info({ message: 'cat updated.', metadata: { cat: input } })

    const updated = await this.args.repository.findById(cat.id)
    return updated!.toData()
  }
}
```

### Delete (Soft Delete)

```typescript
export type CatDeleteUsecaseArgs = {
  readonly repository: ICatRepository
}

@WithErrorOperation()
export class CatDeleteUsecase implements IUsecase {
  private readonly args: CatDeleteUsecaseArgs

  constructor(args: CatDeleteUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(CatDeleteSchema)
  async execute({ id }: CatDeleteInput): Promise<CatDeleteOutput> {
    const cat = await this.args.repository.findById(id)
    if (!cat) throw new CatNotFoundException({ identifier: id })

    cat.deactivate()
    await this.args.repository.softRemove({ id: cat.id })
    return cat.toData()
  }
}
```

### List

```typescript
export type CatListUsecaseArgs = {
  readonly repository: ICatRepository
}

@WithErrorOperation()
export class CatListUsecase implements IUsecase {
  private readonly args: CatListUsecaseArgs

  constructor(args: CatListUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(CatListSchema)
  async execute(input: CatListInput): Promise<CatListOutput> {
    return await this.args.repository.paginate(input)
  }
}
```

---

## Connecting Use Case to the Application

Use cases live in `core/` and own the operation's business behavior. They are
usually plain TypeScript classes without Nest provider wiring, but may depend
on project contracts and utilities, including items from `infra/`. To expose
them to the HTTP layer, we use two things in `modules/`:

### 1. Adapter — The Contract

An **Adapter** defines the use case contract for dependency injection:

```typescript
// modules/cat/interfaces.ts
export abstract class ICatCreate implements IUsecase {
  abstract execute(input: CatCreateInput, trace: ApiTracingInput): Promise<CatCreateOutput>
}
```

See [Adapter](../modules/adapter.md) for details.

### 2. Module — The Binding

The **Module** binds the abstract Adapter to the concrete Use Case:

```typescript
// modules/cat/module.ts
{
  provide: ICatCreate,
  useFactory: (repository: ICatRepository) => new CatCreateUsecase({ repository }),
  inject: [ICatRepository]
}
```

See [Module](../modules/module.md) for details.

### 3. Controller — The Consumer

The **Controller** injects the Adapter (not the Use Case directly):

```typescript
// modules/cat/controller.ts
constructor(private readonly createUsecase: ICatCreate) {}

@Post()
async create(@Req() { body, user, tracing }: ApiRequest): Promise<CatCreateOutput> {
  return await this.createUsecase.execute(body as CatCreateInput, { user, tracing })
}
```

See [Controller](../modules/controller.md) for details.

---

## Related Links

- [IUsecase](../utils/usecase.md) — Use case interface
- [ValidateSchema](../decorators/validate-schema.md) — Input validation decorator
- [Entity](./entity.md) — Domain entity
- [Repository](./repository.md) — Data access abstraction
- [Schema](../utils/schema.md) — shared Zod schemas and inferred types
- [Request](../utils/request.md) — ApiTracingInput
- [Adapter](../modules/adapter.md) — Use case contract for DI
- [Module](../modules/module.md) — Where use case meets adapter
- [Controller](../modules/controller.md) — HTTP entry point
