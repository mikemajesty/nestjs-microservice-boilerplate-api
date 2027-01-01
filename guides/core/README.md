# Core Layer

The **Core Layer** contains domain entities and use cases. Core code is usually
plain TypeScript and keeps NestJS wiring and HTTP entry-point concerns in
`modules/`, but it is **not isolated from the rest of the project by a strict
dependency-direction rule**. It may import contracts and utilities from
`infra/`, `utils/`, and other project areas when that is useful.

## Structure

```
src/core/
├── cat/
│   ├── entity/
│   │   └── cat.ts              # CatEntity + CatEntitySchema
│   ├── repository/
│   │   └── cat.ts              # ICatRepository (abstraction)
│   └── use-cases/
│       ├── cat-create.ts       # CatCreateUsecase
│       ├── cat-update.ts       # CatUpdateUsecase
│       ├── cat-delete.ts       # CatDeleteUsecase
│       ├── cat-get-by-id.ts    # CatGetByIdUsecase
│       ├── cat-list.ts         # CatListUsecase
│       └── __tests__/          # Unit tests
│           ├── cat-create.spec.ts
│           └── ...
├── user/
│   └── ...
└── role/
    └── ...
```

Each **domain** (cat, user, role) has the same structure: `entity/`, `repository/`, `use-cases/`.

---

## Core Principles

### 1. Keep framework wiring out of use cases

Core use cases are ordinary TypeScript classes; NestJS module and provider
decorators belong in `modules/`. This convention does not prohibit imports
from project code such as `infra/` or `utils/`:

```typescript
// ✅ Core class — no NestJS provider or module wiring
type CatCreateUsecaseArgs = { readonly repository: ICatRepository }

export class CatCreateUsecase implements IUsecase {
  private readonly args: CatCreateUsecaseArgs

  constructor(args: CatCreateUsecaseArgs) {
    this.args = args
  }
}
```

Use cases define a `{UsecaseName}Args` type beside the class so their dependency
contract is explicit and can be passed as one object.

### 2. Use contracts where they help

Domain-specific contracts commonly live in `core/`, while shared provider
contracts may live in `infra/`. For example, `ICatRepository` is a core
contract built on the generic `IRepository` from `infra/`. Core is allowed to
import either location; do not move a contract just to satisfy an
inward-only-layer rule.

```typescript
// ✅ Core defines the contract
export abstract class ICatRepository extends IRepository<CatEntity> {
  abstract findByName(name: string): Promise<CatEntity | null>
}

// A provider implementation is bound where it is composed.
```

Use an abstraction when it provides meaningful decoupling, substitution, or
testability. Do not add an interface or adapter for every dependency just to
follow a layering convention. Contracts such as [`IHttpAdapter`](../infra/http.md)
and [`ICacheAdapter`](../infra/cache.md) are infra-owned and may be consumed by
Core code when appropriate.

### 3. Single Responsibility

Each use case does **exactly one thing**:

```
cat-create.ts     → Creates a cat
cat-update.ts     → Updates a cat
cat-delete.ts     → Deletes a cat (soft delete)
cat-get-by-id.ts  → Gets a cat by ID
cat-list.ts       → Lists cats with pagination
```

---

## Components

| Component      | Purpose                                          | Guide                            |
| -------------- | ------------------------------------------------ | -------------------------------- |
| **Entity**     | Domain object with business rules and Zod schema | [entity.md](./entity.md)         |
| **Repository** | Data access abstraction (interface only)         | [repository.md](./repository.md) |
| **Use Case**   | Single business operation                        | [usecase.md](./usecase.md)       |
| **Tests**      | Unit tests for use cases                         | [test.md](./test.md)             |

---

## Runtime Flow

This diagram shows runtime collaboration, not a restriction on source imports:

```
┌─────────────────────────────────────────────────────────────────┐
│                         CORE LAYER                              │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│   Input (from modules/)                                         │
│         │                                                       │
│         ▼                                                       │
│   ┌─────────────┐                                              │
│   │  Use Case   │ ◄── Validates with @ValidateSchema           │
│   └─────────────┘                                              │
│         │                                                       │
│         ├──────────────┐                                       │
│         ▼              ▼                                       │
│   ┌─────────┐    ┌──────────────┐                              │
│   │ Entity  │    │  Repository  │ ◄── Abstract interface       │
│   └─────────┘    └──────────────┘                              │
│         │              │                                       │
│         └──────┬───────┘                                       │
│                ▼                                                │
│   Output (to modules/)                                          │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## Creating a New Domain

1. **Create the folder structure:**

   ```
   src/core/product/
   ├── entity/
   ├── repository/
   └── use-cases/
       └── __tests__/
   ```

2. **Create the Entity** — See [entity.md](./entity.md)

3. **Create the Repository Interface** — See [repository.md](./repository.md)

4. **Create Use Cases** — Use the `usecase` snippet. See [usecase.md](./usecase.md)

5. **Create Tests** — Use the `testusecase` snippet. See [test.md](./test.md)

---

## Related Links

- [Entity](./entity.md) — Domain entity with Zod schema
- [Repository](./repository.md) — Data access abstraction
- [Use Case](./usecase.md) — Business operations
- [Test](./test.md) — Unit testing patterns
- [Modules Layer](../modules/README.md) — NestJS composition and provider wiring
