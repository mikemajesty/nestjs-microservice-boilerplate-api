# Adapter

Adapters define **contracts for use cases** — abstract classes that specify exactly what input goes in and what output comes out.

## A Note on Terminology: Adapter as a Contract Convention

When a contract is useful, this codebase commonly names it an **Adapter** —
not necessarily in the classic Gang of Four "Adapter Pattern" sense, but as a
simplified mental model:

> **Adapter = Abstraction with a contract adapted to be consumed**

In traditional Hexagonal Architecture, you have:

- **Ports** — Contracts at the boundary that owns or consumes them
- **Adapters** — Implementations that connect to external systems

Here, we **unify both concepts under "Adapter"**:

```
Traditional                    Our Approach
───────────────────────────────────────────────
Port (interface)        →     I{Name}Adapter
Adapter (implementation)      (bound in Module)
```

Current module-scoped use-case contracts use names such as `ICatCreate`
without an `Adapter` suffix; infrastructure contracts commonly retain names
such as `IHttpAdapter`.

The name does not mandate where a contract must live. Domain-specific
contracts may live in `core/`, shared provider contracts in `infra/`, and
module-scoped contracts in `modules/`. Core is allowed to import contracts
from `infra/` and other project areas; choose a location by ownership and
reuse, not by a universal dependency-direction rule.

**Why?** Simplicity. Contracts are named by their boundary and ownership. In
this repository, module use-case tokens follow `I{Domain}{Action}` (for
example, `ICatCreate`), while many infrastructure contracts use
`I{Name}Adapter` and repositories use `I{Name}Repository`.

This is a naming convention for contracts that exist, not a requirement to
create one for every service. If a single implementation has no useful
substitution or boundary to expose, using the concrete class is acceptable.

---

## Location & Naming Conventions

| Convention | Pattern                    | Example             |
| ---------- | -------------------------- | ------------------- |
| **Folder** | `src/modules/{domain}/`    | `src/modules/cat/`  |
| **File**   | `interfaces.ts` (current module convention) | `interfaces.ts` |
| **Class**  | `I{Domain}{Action}` | `ICatCreate` |

---

## Anatomy of an Adapter

```typescript
import { CatCreateInput, CatCreateOutput } from '@/core/cat/use-cases/cat-create'
import { ApiTracingInput } from '@/utils/request'
import { IUsecase } from '@/utils/domain/usecase'

export abstract class ICatCreate implements IUsecase {
  abstract execute(input: CatCreateInput, trace: ApiTracingInput): Promise<CatCreateOutput>
}
```

**Key elements:**

1. **`abstract class`** — Not `interface` (see why below)
2. **`implements IUsecase`** — Follows the use case contract
3. **`abstract execute()`** — Method signature must match the use case
4. **Input/Output from Use Case** — Types come directly from the use case file

---

## Why `abstract class` Instead of `interface`?

This is a **Node.js/TypeScript limitation**, not a design preference.

TypeScript interfaces are **erased at runtime** — they don't exist in the compiled JavaScript. NestJS Dependency Injection needs a **token** to identify what to inject:

```typescript
// ❌ Interface — erased at runtime, can't be used as DI token
interface ICatCreate {
  execute(input: CatCreateInput): Promise<CatCreateOutput>
}

// Would force us to use string tokens:
{ provide: 'ICatCreate', useFactory: ... }  // Ugly, error-prone

// ✅ Abstract class — exists at runtime, works as DI token
export abstract class ICatCreate implements IUsecase {
  abstract execute(input: CatCreateInput): Promise<CatCreateOutput>
}

// Clean DI registration:
{ provide: ICatCreate, useFactory: ... }  // Type-safe
```

**With abstract class:**

- The class exists at runtime as a constructor function
- NestJS can use it directly as a provider token
- Full type safety — no magic strings
- IDE autocomplete and refactoring work correctly

**With interface + string token:**

- Have to remember exact string names
- No compile-time checking if string matches
- Refactoring doesn't update strings automatically
- Easy to introduce typos

---

## Mandatory: Input and Output Types

**Always** use the Input and Output types exported from the use case:

```typescript
// ✅ Import from the use case
import { CatCreateInput, CatCreateOutput } from '@/core/cat/use-cases/cat-create'

export abstract class ICatCreate implements IUsecase {
  abstract execute(input: CatCreateInput, trace: ApiTracingInput): Promise<CatCreateOutput>
}

// ❌ Never redefine types
export abstract class ICatCreate implements IUsecase {
  abstract execute(input: { name: string }, trace: ApiTracingInput): Promise<{ id: string }>
}
```

This ensures:

- **Type consistency** between adapter, use case, and controller
- **Single source of truth** — types live in the use case
- **Compile-time safety** — mismatches are caught immediately

---

## Complete Example

```typescript
import { CatCreateInput, CatCreateOutput } from '@/core/cat/use-cases/cat-create'
import { CatDeleteInput, CatDeleteOutput } from '@/core/cat/use-cases/cat-delete'
import { CatGetByIdInput, CatGetByIdOutput } from '@/core/cat/use-cases/cat-get-by-id'
import { CatListInput, CatListOutput } from '@/core/cat/use-cases/cat-list'
import { CatUpdateInput, CatUpdateOutput } from '@/core/cat/use-cases/cat-update'
import { ApiTracingInput } from '@/utils/request'
import { IUsecase } from '@/utils/domain/usecase'

export abstract class ICatCreate implements IUsecase {
  abstract execute(input: CatCreateInput, trace: ApiTracingInput): Promise<CatCreateOutput>
}

export abstract class ICatUpdate implements IUsecase {
  abstract execute(input: CatUpdateInput, trace: ApiTracingInput): Promise<CatUpdateOutput>
}

export abstract class ICatGetById implements IUsecase {
  abstract execute(input: CatGetByIdInput): Promise<CatGetByIdOutput>
}

export abstract class ICatList implements IUsecase {
  abstract execute(input: CatListInput): Promise<CatListOutput>
}

export abstract class ICatDelete implements IUsecase {
  abstract execute(input: CatDeleteInput, trace: ApiTracingInput): Promise<CatDeleteOutput>
}
```

---

## With or Without Tracing

Some use cases need tracing context, others don't:

```typescript
// With tracing — for operations that log events or need user context
export abstract class ICatCreate implements IUsecase {
  abstract execute(input: CatCreateInput, trace: ApiTracingInput): Promise<CatCreateOutput>
}

// Without tracing — for simple read operations
export abstract class ICatGetById implements IUsecase {
  abstract execute(input: CatGetByIdInput): Promise<CatGetByIdOutput>
}
```

Match the signature to what the use case actually needs.

---

## How It All Connects

```
┌─────────────────────────────────────────────────────────────────┐
│                        ADAPTER FLOW                             │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│   Controller                                                    │
│   └── Injects: ICatCreate                                      │
│                    │                                            │
│                    ▼                                            │
│   Module                                                        │
│   └── Binds: ICatCreate → CatCreateUsecase                     │
│                    │                                            │
│                    ▼                                            │
│   Use Case (core/)                                              │
│   └── CatCreateUsecase implements IUsecase                     │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

The Adapter is the **contract** that the Controller depends on, and the Module **binds** to the concrete Use Case.

---

## Related Links

- [Module](./module.md) — Where adapters are bound to use cases
- [Controller](./controller.md) — Where adapters are injected
- [Use Case](../core/usecase.md) — The implementation
- [IUsecase](../utils/usecase.md) — Base interface
