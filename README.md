<div align="center">
  <h1>🚀 NestJS Microservice Boilerplate API</h1>
  <p><strong>Enterprise-grade, production-ready NestJS boilerplate with modern architecture patterns</strong></p>

[![Node.js Version][node-image]][node-url]
[![TypeScript](https://img.shields.io/badge/TypeScript-7.1.2-blue.svg?style=flat-square)](https://www.typescriptlang.org/)
[![NestJS](https://img.shields.io/badge/NestJS-12.x.x-red.svg?style=flat-square&logo=nestjs)](https://nestjs.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)

[node-image]: https://img.shields.io/badge/node.js-%3E=_26.x-green.svg?style=flat-square
[node-url]: https://nodejs.org/en/download

  <h3>Code Coverage</h3>

| Statements                                                                               | Branches                                                                             | Functions                                                                              | Lines                                                                          |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| ![Statements](https://img.shields.io/badge/statements-100%25-brightgreen.svg?style=flat) | ![Branches](https://img.shields.io/badge/branches-100%25-brightgreen.svg?style=flat) | ![Functions](https://img.shields.io/badge/functions-100%25-brightgreen.svg?style=flat) | ![Lines](https://img.shields.io/badge/lines-100%25-brightgreen.svg?style=flat) |

</div>

---

## A Complete, Production-Ready Foundation

This repository ships the application together with everything needed to run
it in a real environment: databases, caching, observability, AWS
infrastructure, Kubernetes platform, GitOps delivery, and operational workflows.

The infrastructure is defined as code with Pulumi and deploys to AWS using
Amazon EKS, Karpenter, Argo CD, and Kubernetes. It also includes secure secret
integration, health checks, automated database migrations before application
rollouts, autoscaling, persistence, and monitoring.

Before using it in a specific environment, review the AWS account permissions,
network topology, security policies, domains, observability retention, backup
strategy, sizing, and environment-specific configuration.

For infrastructure setup and deployment instructions, see the
[Infrastructure as Code README](IaC/README.md).

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Architectural Identity](#architectural-identity)
- [The Pragmatic Principle](#the-pragmatic-principle)
- [Architecture Comparison](#architecture-comparison)
- [Design Decisions](#design-decisions)
- [Contract Naming Taxonomy](#contract-naming-taxonomy)
- [What to Avoid in Core](#what-to-avoid-in-core)
- [Entities, Sub-entities, and Value Objects](#entities-sub-entities-and-value-objects)
- [Layer Boundaries and Collaboration](#layer-boundaries-and-collaboration)
- [Project Structure](#project-structure)
- [Quick Start](#quick-start)
- [Load Testing](#load-testing)
- [User Flow](#user-flow)
- [Documentation Guides](#documentation-guides)
- [Key Features](#key-features)
- [Tech Stack](#tech-stack)
- [Contributing](#contributing)
- [License](#license)

---

## Architecture Overview

This project borrows ideas from Clean Architecture, Onion Architecture, Domain-Driven Design (DDD), and Hexagonal Architecture without implementing any one of them strictly. Its organization is pragmatic: contracts, use cases, and implementations are separated, but the folder layout does not enforce a textbook dependency rule.

### The Core Philosophy

The architecture is built around one fundamental principle: **protect your business logic**. Core code should depend on contracts rather than concrete database or service implementations. Some shared contracts currently live under `infra/`, so the project does not enforce strict inward-only imports by folder.

![Architecture Diagram](.img/OnionGraph.jpg)

---

## Architectural Identity

Where the classical patterns do not pay for their cost, this project makes its own decisions. Every deviation is deliberate and documented.

### What This Project Is Not

- A textbook implementation of Clean Architecture
- A strict DDD codebase with separate `value-objects/` and `aggregates/` folders
- A classical Hexagonal implementation with Ports and Adapters as separate concepts

### The Decisions That Define This Project

| Decision                   | Classical pattern says                                      | This project does                                                                                        | Why                                                                                                 |
| -------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Where "Adapter" lives      | On the implementation class                                 | On the contract                                                                                          | The class has no identity without the contract                                                      |
| Validation location        | Controller / Validator layer                                | Use Case (via `@ValidateSchema`)                                                                         | Validation is business logic; must be unit-testable                                                 |
| Service layer              | Domain Service + Application Service                        | Unified in `UseCase`                                                                                     | The split adds boilerplate without benefit here                                                     |
| Value Objects              | Separate classes in `value-objects/`, even without behavior | Live in `entity/{domain}-{subdomain}.ts`, extend `BaseValueObject`, **only when the value has behavior** | The Zod schema already covers validation; the base class and the `ValueObject` suffix mark the role |
| Aggregates                 | Separate `aggregates/` folder                               | The root entity **is** the aggregate                                                                     | One less folder; the root entity encapsulates the cluster                                           |
| Repository contract        | Interface                                                   | Abstract class                                                                                           | NestJS DI needs runtime tokens                                                                      |
| Interface naming           | Port / Adapter                                              | `I*Adapter` / `I*Repository` / `I{Domain}{Operation}`                                                    | Each suffix declares architectural role                                                             |
| `middlewares/` folder      | Split by concern                                            | Unified                                                                                                  | No better name found; all wrap HTTP lifecycle                                                       |
| External libraries in Core | Never                                                       | Zod allowed (conscious exception)                                                                        | Solves validation + types + mocks in one dependency                                                 |

### The Unifying Criterion

Every decision above follows the [Pragmatic Principle](#the-pragmatic-principle), described in the next section. If a decision cannot be justified by it, it does not belong in this project.

### How to Disagree

If you believe a decision is wrong, the README gives you the criteria to argue against it:

- The **declared position** and its **justification** are in the table above.
- The **conditions for revisiting** a decision are in [When Exceptions Become the Rule](#when-exceptions-become-the-rule).

That is the difference between a boilerplate and a dogma.

---

## The Pragmatic Principle

This architecture follows a simple rule: **optimize for what happens most, treat what happens least as an explicit, named exception.**

We do not change a pattern because of a case that "almost never happens." We simplify for the common path, and we handle the rare path with a documented, adapted exception — not by ignoring it, and not by over-engineering for it.

This means:

- The **common case** is light: no ceremony that does not pay for itself.
- The **rare case** is explicit: it has a name, a place, and a documented workaround.
- The **boundary** is monitored: if an exception grows beyond a threshold, it stops being an exception and the architecture is revisited.

**Examples in this project:**

| Decision                   | Common case (optimized)                              | Rare case (explicit exception)                                     |
| -------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------ |
| Validation                 | Business rules inside Use Case via `@ValidateSchema` | Transport format (query, sort, pagination) validated in Controller |
| Entities                   | Single root entity per domain                        | Sub-entities and Value Objects in `{domain}-{subdomain}.ts`        |
| Value Objects              | Field validated by the Zod schema + `InferSchema`    | `BaseValueObject` when the value has behavior of its own           |
| `any`                      | Never used                                           | `eslint-disable` with justification comment                        |
| External libraries in Core | Avoided                                              | Zod is a conscious exception (see below)                           |
| Domain Services            | Logic in Entity or Use Case                          | — (not needed in this architecture)                                |

The patterns are guides, not mandates.

### When Exceptions Become the Rule

"Explicit exception" only works if you measure when the exception stops being an exception. These are the signals we watch:

| Signal                                             | Suggested threshold | Action                                               |
| -------------------------------------------------- | ------------------- | ---------------------------------------------------- |
| Use Cases validating transport in Controller       | > 20% of Use Cases  | Revisit whether validation should leave the Use Case |
| Sub-entities with their own repository             | > 10% of domains    | Introduce a Unit of Work pattern                     |
| `any` with `eslint-disable`                        | > 5 occurrences     | Revisit typing or create a wrapper                   |
| `I*Adapter` contracts with a single implementation | > 6 months          | Evaluate whether the contract is premature           |
| External libraries in Core                         | > 1 (currently Zod) | Require an ADR for each addition                     |
| Same helper function around a schema field         | > 2 Use Cases       | Move the behavior into a Value Object                |

**The principle:** an exception is allowed, but it must be **visible**. If a threshold is crossed, the architecture is revisited — not silently patched.

---

## Architecture Comparison

### Clean Architecture

Clean Architecture organizes code into concentric circles where dependencies point inward. The innermost circle contains business rules, and outer circles contain implementation details.

**How this project borrows from it:**

- **Entities** live in `src/core/*/entity` and use shared schema/domain utilities; they are not an isolated framework-free package.
- **Use Cases** live in `src/core/*/use-cases` — application-specific business rules
- **Domain repository contracts** live in `src/core/*/repository`; the shared generic `IRepository` contract lives under `src/infra/repository`
- **NestJS and concrete infrastructure** are primarily composed in `src/modules`, `src/middlewares`, `src/main.ts`, and `src/infra`

Core avoids concrete database and service implementations, but some contracts
and shared exceptions are framework-coupled. This is not strict Clean
Architecture dependency isolation.

**What we simplified:**

- No explicit Interactors or Presenters
- No input/output boundary classes

### Onion Architecture

[Onion Architecture](https://jeffreypalermo.com/2008/07/the-onion-architecture-part-1/) was proposed by Jeffrey Palermo in 2008. The Domain Model sits at the center, surrounded by the **Application Core**, and infrastructure lives on the outer edge. All coupling points toward the center.

**How we implement it:**

- **The `core/` folder holds the domain model and use cases.** Some shared contracts used by Core live under `infra/`, so the folder structure is not a strict Onion dependency boundary.
- **Domain repository contracts live in `core/`; implementations live at the edge.** The shared generic `IRepository` and several service contracts currently live under `infra/`.
- **The database is external.** The application uses a database through an implementation of a core contract; it is not built around it.

**What we simplified:**

- **No Domain Services and Application Services layers inside the core.** Palermo's core has both around the Domain Model. We unify them in the `UseCase` (see [Service Layer Comparison](#service-layer-comparison-ddd-vs-this-architecture)), for the same reason we do it for DDD: the boundary between them is blurry and does not change the code.

### Domain-Driven Design (DDD)

DDD focuses on modeling your business domain. It introduces concepts like Entities, Value Objects, Aggregates, and Repositories.

**How we implement it:**

- **Entities**: Objects with identity that persist over time (`UserEntity`, `RoleEntity`)
- **Repository Pattern**: Abstract-class contracts defining data access
- **Use Cases**: Encapsulate business operations (similar to Application Services in DDD)
- **Domain grouping**: Features are grouped under domain folders and Nest modules. This organization does not by itself define or enforce DDD bounded contexts.

**What we simplified:**

- **No separate `value-objects/` or `aggregates/` folders** — everything lives in `entity/`
- **The root entity is the aggregate** — no separate `AggregateRoot` class
- **Unified service layer** (no Domain/Application Service split)

#### Service Layer Comparison: DDD vs. This Architecture

In traditional DDD, there are two types of services:

- **Domain Service:** Encapsulates domain logic that does not naturally fit within an Entity or Value Object.
- **Application Service:** Coordinates use cases, orchestrating entities, repositories, and domain services to fulfill business processes.

**In this architecture, both responsibilities are unified into a single component: the `UseCase`.**

- The `UseCase` acts as the application service, orchestrating business operations and dependencies.
- Domain logic that would be placed in a domain service is either implemented within entities or directly in the use case, depending on complexity.

This simplification reduces boilerplate and cognitive overhead, while still maintaining a clear separation between business logic and infrastructure. The result is a leaner, more maintainable service layer without sacrificing the core benefits of DDD.

### Hexagonal Architecture (Ports and Adapters)

Hexagonal Architecture separates the application from external concerns through Ports (contracts) and Adapters (implementations).

**How we implement it:**

```
┌──────────────────────────────────────────────────────────────┐
│                        ADAPTERS                              │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐   │
│  │ Controllers │  │ Repositories│  │ External Services   │   │
│  │ (modules/)  │  │ (modules/)  │  │ (infra/)            │   │
│  └──────┬──────┘  └──────┬──────┘  └──────────┬──────────┘   │
│         │                │                    │              │
│         ▼                ▼                    ▼              │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │                      PORTS                              │ │
│  │       (contracts; domain repositories in core/)         │ │
│  └─────────────────────────┬───────────────────────────────┘ │
│                            │                                 │
│                            ▼                                 │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │                       CORE                              │ │
│  │           Entities + Use Cases + Interfaces             │ │
│  │                     (src/core/)                         │ │
│  └─────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

**Contracts used as ports:**

- `ICatRepository` — defines what operations are available
- `IHttpAdapter` — defines HTTP client contract
- `ICacheAdapter` — defines caching contract

**Adapters (Implementations):**

- `CatRepository` in `modules/` — implements `ICatRepository` with TypeORM/Mongoose
- `HttpService` in `infra/` — implements `IHttpAdapter` with Axios
- `RedisService` in `infra/` — implements `ICacheAdapter` with Redis

#### Adapter: Classical Hexagonal vs. This Project

This is the most important conceptual difference between this project and classical Hexagonal Architecture. It is not an inversion — it is a deliberate **rescoping of the term "Adapter"**.

**Classical Hexagonal:**

```
┌──────────────────────────────────────────────────────────────┐
│                  HEXAGONAL (Traditional)                     │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│   Port (Interface)              Adapter (Implementation)     │
│   ─────────────────             ────────────────────────     │
│   IUserRepository        →      PostgresUserRepository       │
│   IEmailService          →      SendGridEmailService         │
│   ICacheService          →      RedisCacheService            │
│                                                              │
│   The Adapter is the CONCRETE CLASS.                         │
│   It is the thing that "adapts" to the Port contract.        │
└──────────────────────────────────────────────────────────────┘
```

**This project:**

```
┌──────────────────────────────────────────────────────────────┐
│                  THIS PROJECT (Rescoped)                     │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│   I*Adapter (Interface)         Implementation (Class)       │
│   ─────────────────────         ──────────────────────       │
│   IHttpAdapter            →     HttpService (Axios)          │
│   ICacheAdapter           →     RedisService                 │
│   IQueueAdapter           →     SqsQueueService              │
│                                                              │
│   The Adapter is the CONTRACT (the point of adaptation).     │
│   The implementation is just a class that plugs into it.     │
└──────────────────────────────────────────────────────────────┘
```

**Why the rescope?**

The word "Adapter" in classical Hexagonal describes **the class that adapts to a contract**. But the class alone has no architectural identity — it only exists _in relation to_ the contract. Without `IHttpAdapter`, `HttpService` is just a class.

This project inverts the perspective: **the point of adaptation is the contract itself**. `IHttpAdapter` is the boundary where any HTTP technology can plug in. It communicates: _"this is an extension point — multiple implementations can coexist."_ The implementation class carries no architectural role; it is a technology choice.

**What this means in practice:**

| Aspect                         | Classical Hexagonal                           | This Project                                           |
| ------------------------------ | --------------------------------------------- | ------------------------------------------------------ |
| Where the name "Adapter" lives | On the concrete class                         | On the contract                                        |
| What "Adapter" describes       | The class that adapts                         | The point of adaptation                                |
| Implementation naming          | `PostgresUserRepository`, `RedisCacheService` | `HttpService`, `RedisService` (technology-descriptive) |
| Signal to new developers       | "This class is an adapter"                    | "This contract is a plug point"                        |
| Consistency with DDD           | Port/Adapter split                            | Adapter = infra plug; Repository = domain contract     |

**Important:** This rescope applies **only to infrastructure contracts** (`I*Adapter`). Domain contracts (`I*Repository`) and application contracts (`I*Usecase`) follow their own naming semantics. See [Contract Naming Taxonomy](#contract-naming-taxonomy) for the full rule.

---

## Design Decisions

> ⚠️ **Important Notes About This Architecture**
>
> This section explains some deliberate choices that differ from traditional implementations. Understanding these decisions will help you work with the codebase effectively.

### Why We Call Interfaces "Adapters"

You may notice that some contracts in this project use the word "Adapter" (e.g., `IHttpAdapter`, `ICacheAdapter`). These are abstract classes used as DI tokens. This is a **deliberate rescope** of the term, not an inversion of classical Hexagonal Architecture.

**The key distinction:**

- In classical Hexagonal, the **Adapter is the concrete class** that adapts to a Port.
- In this project, the **Adapter is the contract** — the point where implementations plug in.

**Why?**

An implementation without its contract is just a class. It has no architectural identity. The implementation exists _in relation to_ the contract, not the other way around. So the name "Adapter" belongs on the boundary — the place where adaptation happens — not on the class that happens to implement it today.

```typescript
// Classical Hexagonal naming
interface IHttpClient {} // Port (contract)
class AxiosHttpClient {} // Adapter (implementation)

// This project's naming
interface IHttpAdapter {} // Adapter (contract — the point of adaptation)
class HttpService {} // Implementation (technology choice)
```

**What `I*Adapter` communicates:**

1. **Extension point** — multiple implementations can coexist (Axios, Fetch, Undici)
2. **Infrastructure concern** — this is a pluggable technology boundary, not a domain concept
3. **Generic by design** — the contract must be generic enough to accept any implementation

**What `I*Repository` and `I*Usecase` communicate (by contrast):**

- `I*Repository` — a **domain concept** (DDD Repository). The name is inherently abstract; it does not need an "Adapter" suffix to signal pluggability.
- `I*Usecase` / `I{Domain}{Operation}` — an **application operation**. The generic `IUsecase` already carries the role; the specific name carries the operation.

**The trade-off we accept:**

The word "Adapter" is a concrete noun in English — it reads as "a thing that adapts." So `IHttpAdapter` will always read, at first glance, as "an adapter." We accept this friction because:

1. The rescope is **declared and documented** (this section, plus the taxonomy below)
2. It is **consistent** — every infra contract follows `I*Adapter`
3. It **signals pluggability** more strongly than `I*Client` or `I*Service` would

**The rule that makes this falsifiable:** see [Contract Naming Taxonomy](#contract-naming-taxonomy). If a contract does not fit one of the three categories, it does not get a suffix from this taxonomy.

---

### Why We Use Abstract Classes Instead of Interfaces

Repository, infrastructure-adapter, and operation contracts use `abstract class` when Nest needs the contract itself as a runtime DI token. `IUsecase`, the common use-case shape, is a TypeScript `interface`:

```typescript
// What we use
export abstract class ICatRepository extends IRepository<CatEntity> {
  abstract findByBreed(breed: string): Promise<CatEntity[]>
}

// Instead of
export interface ICatRepository extends IRepository<CatEntity> {
  findByBreed(breed: string): Promise<CatEntity[]>
}
```

**Why?** NestJS dependency injection needs a runtime token. An abstract class is one option: it exists at runtime and can be used as the provider token. This is a project choice, not a NestJS limitation; symbol, string, and other class tokens are also possible.

TypeScript interfaces are erased at runtime, so an interface by itself cannot be the DI token. It can still be paired with a separate runtime token, such as a symbol, and `@Inject`. This project uses abstract classes where it wants the type contract and runtime token to be the same value:

```typescript
// Interface plus a separate symbol token
const CAT_REPOSITORY = Symbol('CAT_REPOSITORY')

@Module({
  providers: [
    {
      provide: CAT_REPOSITORY,
      useClass: CatRepository,
    },
  ],
})
class CatModule {}

class CatUsecase {
  constructor(@Inject(CAT_REPOSITORY) private readonly repository: ICatRepository) {}
}

// Abstract class — the class itself is the token
@Module({
  providers: [
    {
      provide: ICatRepository,
      useClass: CatRepository,
    },
  ],
})
```

**Benefits of abstract classes:**

1. **Type safety** — The contract is used directly as the token, avoiding duplicated string tokens
2. **Runtime existence** — The class exists in compiled JavaScript
3. **Contract behavior** — Can declare required methods like an interface
4. **Better DX** — IDE autocomplete and "Go to Definition" work properly

**The trade-off:** Abstract classes can contain implementation details. In this project they are used as contracts, not as shared implementations.

---

### Why the "Middlewares" Folder Contains More Than Middlewares

Yes, we know. The `src/middlewares/` folder contains:

- Middlewares (authentication)
- Guards (authorization)
- Interceptors (logging, tracing)
- Filters (exception handling)

**Why didn't we split them?**

Honestly? We couldn't find a better name. 🤷

We tried:

- `http-pipeline/` — too generic
- `request-handlers/` — not quite right
- `cross-cutting/` — sounds like a buzzword bingo winner
- `stuff-that-runs-before-and-after-your-code/` — accurate but... no

So we stuck with `middlewares/` because:

1. They all operate in the HTTP request/response lifecycle
2. They're all "things that wrap your controller logic"
3. Everyone knows where to find them

**If you have a better name, PRs are welcome!** Until then, just accept that `middlewares/` is a "creative interpretation" of the term. 😄

---

### Why Validations Live Inside Use Cases

This is a fundamental difference from many Clean Architecture implementations.

**The traditional approach (Clean Architecture):**

```
Controller → Validates Input → Use Case → Business Logic
```

Some Clean Architecture implementations validate at the Controller or an
input-boundary layer before reaching the Use Case. Clean Architecture itself
does not prescribe one universal validation location.

**Our approach:**

```
Controller → Use Case (Validates + Business Logic)
```

We validate inputs **inside** the Use Case using a declarative decorator — `@ValidateSchema`.

#### The Problem with Inline Validation

A naive implementation would call `schema.parse()` directly inside `execute()`:

```typescript
// ❌ WRONG - Inline validation pollutes the Use Case body
export class CatCreateUsecase implements IUsecase {
  private readonly args: CatCreateUsecaseArgs

  constructor(args: CatCreateUsecaseArgs) {
    this.args = args
  }

  async execute(input: CatCreateInput): Promise<CatCreateOutput> {
    const validated = CatCreateSchema.parse(input) // ← mechanical noise
    const entity = new CatEntity({ id: UUIDUtils.v4(), ...validated })
    return await this.args.repository.create(entity.toData())
  }
}
```

This works, but it mixes **declaration** (what is valid) with **mechanics** (how validation runs). The Use Case body should read like business logic, not like plumbing.

#### The Correct Approach: `@ValidateSchema`

```typescript
// ✅ CORRECT - Validation is declared, not implemented inline
export class CatCreateUsecase implements IUsecase {
  private readonly args: CatCreateUsecaseArgs

  constructor(args: CatCreateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(CatCreateSchema)
  async execute(input: CatCreateInput): Promise<CatCreateOutput> {
    const entity = new CatEntity({ id: UUIDUtils.v4(), ...input })
    return await this.args.repository.create(entity.toData())
  }
}
```

For an update with separate body and route-parameter rules, pass a schema and
input type for each argument:

```typescript
@ValidateSchema(RoleUpdateSchema, RoleUpdateParamsSchema)
async execute(input: RoleUpdateInput, params: RoleUpdateParamsInput): Promise<RoleUpdateOutput> {
  // input is the body; params contains the separately validated route ID.
}
```

**What `@ValidateSchema` does:**

1. **Validates** each argument against its Zod schema (supports multiple schemas for multiple arguments)
2. **Accumulates** all validation errors instead of failing on the first one
3. **Removes** top-level object properties whose parsed value is `undefined`
4. **Throws** an `ApiBadRequestException` with code `VALIDATE_SCHEMA` and structured issue details

**Framework coupling:** `@ValidateSchema` is a project-owned method decorator, not Nest's `ValidationPipe`. It parses arguments with Zod before calling the method. On failure it throws the project's `ApiBadRequestException`, which is based on Nest's `HttpException`; this choice preserves the same API error model when use cases are invoked from different entry points.

> 📖 **Full implementation and behavior:** [Validate Schema Guide](guides/decorators/validate-schema.md)

#### Why We Validate Inside the Use Case

1. **Testability (the decisive argument)**

   When you test a Use Case, you should test the complete behavior — including validation. It is **unacceptable** to assume the input is valid in a unit test. If validation lives in the Controller, you are forced to write end-to-end tests just to cover validation scenarios — which is slower, more fragile, and tests the wrong layer.

   ```typescript
   // Unit test covers validation — no e2e needed
   it('should throw validation error for invalid input', async () => {
     const useCase = new CatCreateUsecase({ repository: mockRepository })
     const input = { name: '', breed: 'Siamese', age: 3 }

     await expect(useCase.execute(input)).rejects.toThrow(ApiBadRequestException)
   })
   ```

2. **Use Case Integrity**

   A Use Case is a complete unit of business logic. If `CatCreateUsecase` requires a valid breed, that validation **is part of the use case** — not something external to it.

3. **Self-Documenting Code**

   Looking at a Use Case, you immediately see what inputs it expects and how they're validated. No need to hunt through multiple layers.

4. **Reduced Duplication**

   If multiple controllers call the same Use Case, validations are automatically applied. No risk of one controller forgetting to validate.

#### But Not All Validation Lives in the Use Case

We distinguish **two categories of validation**, each living in a different layer:

| Validation type                                                | Layer      | Mechanism                   | Why                                       |
| -------------------------------------------------------------- | ---------- | --------------------------- | ----------------------------------------- |
| **Business rule** (email format, age > 0, breed enum)          | Use Case   | `@ValidateSchema` decorator | Part of the domain; must be unit-testable |
| **Transport format** (query params, sort, pagination, headers) | Controller | Zod `parse` inline          | HTTP contract; not business logic         |

Example of transport validation in the Controller:

```typescript
// ✅ OK - Standardizing pagination inputs (transport format, not business logic)
@Get()
@Version('1')
@Permission('cat:list')
async list(@Req() { query }: ApiRequest): Promise<CatListOutput> {
  const input: CatListInput = {
    sort: SortHttpSchema.parse(query.sort),
    search: SearchHttpSchema.parse(query.search),
    limit: Number(query.limit),
    page: Number(query.page)
  }

  return await this.listUsecase.execute(input)
}
```

**The criterion:** if the validation rule is **about the business** (a cat must have a valid breed), it lives in the Use Case. If it is **about the transport** (a query param must be a number), it lives in the Controller.

#### Comparison with Other Approaches

| Approach              | Validation Location             | Pros                                 | Cons                                       |
| --------------------- | ------------------------------- | ------------------------------------ | ------------------------------------------ |
| **Traditional Clean** | Controller/Validator layer      | Thin use cases                       | Validation can be bypassed, harder to test |
| **DDD**               | Domain entities (Value Objects) | Rich domain model                    | Complex, verbose                           |
| **Our Approach**      | Inside Use Case (via decorator) | Complete testability, self-contained | See trade-offs below                       |

**The trade-off:**

If you need to consume a Use Case from multiple entry points with **different validation rules**, the Use Case validations might be too restrictive.

**Solution:** For those cases, move specific validations to the Application layer (Controller/Adapter). The Use Case can have minimal validations (or none), and each consumer applies its own rules:

```typescript
// Controller A - Web API (strict validation)
@Post()
async create(@Body() input: CreateUserInput): Promise<UserCreateOutput> {
  const validated = WebUserSchema.parse(input);
  return this.useCase.execute(validated);
}

// Controller B - Internal service (different validation)
async createFromInternal(input: InternalUserInput): Promise<UserCreateOutput> {
  const validated = InternalUserSchema.parse(input);
  return this.useCase.execute(validated);
}
```

**Our recommendation:** Start with validations inside Use Cases via `@ValidateSchema`. Only move them out when you have a concrete need for different validation rules per consumer.

---

## Contract Naming Taxonomy

This project uses **three categories of contracts**, each with its own naming convention. The suffix (or absence of one) is not cosmetic — it declares the contract's architectural role.

### The Three Categories

| Category                       | Naming Pattern                                 | Example                                          | What it represents                                                      |
| ------------------------------ | ---------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| **Infrastructure (pluggable)** | `I{Concept}Adapter`                            | `IHttpAdapter`, `ICacheAdapter`, `IQueueAdapter` | A point of adaptation — multiple technology implementations can plug in |
| **Domain persistence**         | `I{Domain}Repository`                          | `IUserRepository`, `ICatRepository`              | A DDD Repository — the domain's contract for data access                |
| **Application operation**      | `I{Domain}{Operation}` (implements `IUsecase`) | `ICatCreate`, `IUserUpdate`, `IOrderCancel`      | A use case contract — a single business operation                       |

### Decision Rule

Use this flowchart when creating a new contract:

```
Is this contract about plugging in different technologies
(HTTP clients, cache backends, queues, storage)?
│
├── YES → Use I{Concept}Adapter
│         (e.g., IHttpAdapter, ICacheAdapter, IStorageAdapter)
│
└── NO → Is this contract about accessing domain data?
          │
          ├── YES → Use I{Domain}Repository
          │         (e.g., IUserRepository, IOrderRepository)
          │
          └── NO → Is this contract about a business operation?
                    │
                    └── YES → Use I{Domain}{Operation}
                              (e.g., IUserCreate, IOrderCancel)
                              Must implement IUsecase.
```

### Why `I*Adapter` and Not `I*Port`?

The choice of `Adapter` over `Port` is deliberate:

- **`Port`** is a passive term — it describes a hole where something plugs in. It does not signal what kind of thing plugs in.
- **`Adapter`** is an active term — it signals that the contract exists **to enable adaptation**. It tells the reader: _"implementations of this contract adapt to this boundary."_

In classical Hexagonal, `Adapter` names the class that adapts. In this project, `Adapter` names the **boundary where adaptation happens**. The name is moved to the place where the architectural decision lives — the contract, not the implementation.

### Why `I*Repository` and Not `I*RepositoryAdapter`?

Because `Repository` is already a **domain concept** in DDD. It is inherently abstract — there is no "concrete Repository" in the domain model. Adding `Adapter` would be redundant and would blur the distinction between domain contracts and infrastructure contracts.

`IUserRepository` says: _"the domain needs a way to access users."_ The implementation (`UserRepository` in `modules/`) is a detail. The contract is domain-owned, not infrastructure-owned.

### Why `I{Domain}{Operation}` Without a Suffix?

Because the generic `IUsecase` already carries the role. Every use case contract implements `IUsecase`, so the specific name only needs to carry the operation:

```typescript
// The generic contract carries the role
export interface IUsecase {
  execute(...input: unknown[]): Promise<unknown>
}

// The specific contract carries the operation
export abstract class ICatCreate implements IUsecase<CatCreateInput, CatCreateOutput> {
  abstract execute(input: CatCreateInput): Promise<CatCreateOutput>
}
```

Adding `Usecase` to every specific name (`ICatCreateUsecase`) would be redundant. The pattern `I{Domain}{Operation}` is grep-friendly and reads naturally.

### Consistency Check

| Contract          | Suffix       | Why                                           |
| ----------------- | ------------ | --------------------------------------------- |
| `IHttpAdapter`    | `Adapter`    | Infra pluggable (HTTP client)                 |
| `ICacheAdapter`   | `Adapter`    | Infra pluggable (cache backend)               |
| `IUserRepository` | `Repository` | Domain persistence contract                   |
| `ICatRepository`  | `Repository` | Domain persistence contract                   |
| `ICatCreate`      | (none)       | Application operation (implements `IUsecase`) |
| `IUserUpdate`     | (none)       | Application operation (implements `IUsecase`) |
| `IUsecase`        | (none)       | Generic application operation contract        |

**If a contract does not fit one of these three categories, it should not use a suffix from this taxonomy.** This keeps the naming system falsifiable: you can always check whether a name follows the rule.

---

## What to Avoid in Core

The `core/` folder contains domain and application logic. Keep it independent
of concrete infrastructure implementations, while following the actual
project conventions for shared schemas, exceptions, utilities, and contracts.

### Entities: Avoid Anemic Models

An **anemic entity** is just a data container with no behavior — essentially a DTO. This is an anti-pattern because business logic ends up scattered across use cases and services.

| ❌ Avoid                    | ✅ Prefer                                                 |
| --------------------------- | --------------------------------------------------------- |
| Entity with only properties | Entity with properties **and** behavior                   |
| Business logic in Use Cases | Business logic **in the Entity** when it relates to state |
| Calculations outside entity | Calculations as entity methods                            |

**Ask yourself:** "Does this logic relate to the entity's state?" If yes, it belongs in the entity.

📖 **See detailed examples:** [Entity Guide](guides/core/entity.md) — includes Rich Entity vs Anemic Entity comparison

---

### Value Objects: Avoid Anemic Models

The same rule applies to Value Objects. **A Value Object exists for behavior, not for validation.** The Zod schema already centralizes validation and normalization, and `InferSchema` gives you the type. A Value Object that only validates is anemic: it duplicates the schema and adds ceremony.

| ❌ Avoid                                     | ✅ Prefer                                     |
| -------------------------------------------- | --------------------------------------------- |
| Value Object that only validates a field     | Zod schema in the entity + `InferSchema`      |
| Value Object to reuse a validation           | Reuse the schema (`EntitySchema.shape.field`) |
| Helper functions around a field in use cases | Value Object with that behavior as methods    |

**Ask yourself:** "Does this value have actions of its own (format, compare, calculate, combine)?" If not, the schema is enough.

📖 **See the full criterion:** [Value Object Guide](guides/utils/value-object.md#when-to-create-a-value-object)

---

### Entities and Value Objects: Use the Right Base Class

**The root entity of every domain must extend `BaseEntity`.** This is mandatory. Sub-entities **may** extend `BaseEntity` (if they need `toData()`, `clone()`, `merge()`, etc.). **Value Objects must extend `BaseValueObject`**, never `BaseEntity`, because they have no identity, no lifecycle (`createdAt`, `deletedAt`) and no domain events.

| Class                                    | Base class                         | Class suffix  | Calls `ensureID()`?   | Has `id`? |
| ---------------------------------------- | ---------------------------------- | ------------- | --------------------- | --------- |
| Root entity (`{domain}.ts`)              | `BaseEntity` ✅ **Mandatory**      | `Entity`      | ✅ **Mandatory**      | ✅ Yes    |
| Sub-entity (`{domain}-{subdomain}.ts`)   | `BaseEntity` ⚠️ Optional           | `Entity`      | ✅ Yes                | ✅ Yes    |
| Value Object (`{domain}-{subdomain}.ts`) | `BaseValueObject` ✅ **Mandatory** | `ValueObject` | ❌ No (not available) | ❌ No     |

```typescript
// ❌ WRONG - Not extending BaseEntity
export class CatEntity {
  id!: string
  name!: string
  breed!: string
  age!: number
  createdAt?: Date
  updatedAt?: Date
  deletedAt?: Date

  constructor(entity: Cat) {
    Object.assign(this, entity)
  }
}

// ✅ CORRECT - Root entity: extends BaseEntity + ensureID()
import { BaseEntity } from '@/utils/domain'

export class CatEntity extends BaseEntity<CatEntity>() {
  readonly name!: Cat['name']
  readonly breed!: Cat['breed']
  readonly age!: Cat['age']

  constructor(entity: Cat) {
    super(CatEntitySchema)
    this.validate(entity)
    this.ensureID()
  }
}

// ✅ CORRECT - Sub-entity: extends BaseEntity + ensureID(), but is not the aggregate root
export class UserPasswordEntity extends BaseEntity<UserPasswordEntity>() {
  readonly hash!: UserPassword['hash']

  constructor(entity: UserPassword) {
    super(UserPasswordEntitySchema)
    this.validate(entity)
    this.ensureID()
  }
}

// ❌ WRONG - Value Object extending BaseEntity (inherits id, timestamps and events it should not have)
export class RolePermissionValue extends BaseEntity<RolePermissionValue>() {}

// ✅ CORRECT - Value Object: extends BaseValueObject and ends with `ValueObject`
import { BaseValueObject } from '@/utils/domain'

export const RolePermissionValueObjectSchema = Schema.object({
  action: Schema.string(),
  resource: Schema.string()
})

type RolePermission = InferSchema<typeof RolePermissionValueObjectSchema>

export class RolePermissionValueObject extends BaseValueObject<RolePermission>(RolePermissionValueObjectSchema) {
  // Use `declare`, not `!`. Properties are assigned inside super(); a regular field
  // declaration would reset them to undefined right after super() returns.
  declare readonly action: RolePermission['action']
  declare readonly resource: RolePermission['resource']

  constructor(value: RolePermission) {
    super(value) // validates against the schema and assigns the properties
    this.freeze() // optional: makes the instance immutable
  }

  // Behavior is what justifies a Value Object; without it, the schema is enough
  allows(action: RolePermission['action'], resource: RolePermission['resource']): boolean {
    return this.action === action && this.resource === resource
  }
}

// Value Objects are compared by value, not by reference
new RolePermissionValueObject({ action: 'read', resource: 'cat' }).equals(
  new RolePermissionValueObject({ action: 'read', resource: 'cat' })
) // true
```

**What `BaseEntity` provides:**

1. **Common properties** — `id` (only if the class calls `ensureID()`), `createdAt`, `updatedAt`, `deletedAt`
2. **Validation** — `validate(entity)` method validates input against the Zod schema passed to `super()`
3. **ID generation** — `ensureID()` generates UUID if not provided (root entities and sub-entities)
4. **Status methods** — `isActive()`, `isDeleted()`, `activate()`, `deactivate()`
5. **Serialization** — `toData()` returns plain object, `clone()` creates a copy, `merge()` merges partial data
6. **Domain events** — `addEvent()`, `getEvents()`, `releaseEvents()`, `clearEvents()`

**What `BaseValueObject` provides:**

1. **Validation on construction** — the schema is passed to `BaseValueObject<T>(schema)` and the constructor parses and assigns the value. An invalid Value Object cannot exist.
2. **Serialization** — `toData()` returns the plain, schema-parsed object
3. **Equality by value** — `equals(other)` returns `true` when both instances are of the same class and have deeply equal data
4. **Immutability** — `freeze()` calls `Object.freeze(this)`. Call it at the end of the constructor.

> **Important:** declare Value Object properties with `declare readonly prop: Type`, never `prop!: Type`. Since es2024, class fields are part of JavaScript and SWC compiles them with these standard semantics by default (`useDefineForClassFields`, regardless of `target`), so a `prop!:` field is re-initialized to `undefined` after `super()` returns, wiping the values that `BaseValueObject` just assigned. Entities don't have this problem because they call `this.validate()` after `super()`.

**Constructor pattern:**

Every entity constructor must follow this pattern:

```typescript
constructor(entity: EntityType) {
  super(EntitySchema)     // 1. Pass Zod schema to parent
  this.validate(entity)   // 2. Validate and assign properties
  this.ensureID()         // 3. Generate ID if not provided
}
```

Every Value Object constructor follows this pattern:

```typescript
constructor(value: ValueType) {
  super(value)   // 1. Validate and assign (schema was passed to BaseValueObject<T>(schema))
  this.freeze()  // 2. Optional: make it immutable
}
```

📖 **See detailed examples:** [Entity Guide](guides/core/entity.md) — includes full entity implementation and `BaseEntity` utilities

---

### Use Cases: Never Know Implementations

A Use Case must **never, absolutely never** know about concrete implementations. It should only work with **contracts**.

This is the most important rule: **the Use Case receives abstractions, never implementations**.

- ✅ Entities (`core/*/entity`)
- ✅ Repository contracts (`core/*/repository`)
- ✅ Adapter contracts (`IHttpAdapter`, `ICacheAdapter`, etc.)
- ✅ Utils and decorators (`utils/`)
- ✅ Types and interfaces

| ❌ Avoid                                                   | ✅ Prefer                                                   |
| ---------------------------------------------------------- | ----------------------------------------------------------- |
| `import { Controller } from '@nestjs/common'`              | No framework imports                                        |
| `import { UserRepository } from 'modules/user/repository'` | `import { IUserRepository } from 'core/user/repository'`    |
| `import { HttpService } from 'infra/http'`                 | `import { IHttpAdapter } from 'infra/http'` (contract only) |
| Direct database calls (TypeORM, Mongoose)                  | Repository contract methods                                 |
| `new RedisService()`                                       | Receive `ICacheAdapter` via constructor                     |

**The golden rule:**

```typescript
// ❌ WRONG - Use Case knows the implementation
import { HttpService } from '@/infra/http/service'

class MyUseCase {
  constructor(private http: HttpService) {} // Concrete class!
}

// ✅ CORRECT - Use Case only knows the abstraction
import { IHttpAdapter } from '@/infra/http/adapter'

class MyUseCase implements IUsecase {
  constructor(private http: IHttpAdapter) {} // Interface!
}
```

**Why?** The Use Case should apply the same input schema whether:

- Called from a REST controller, GraphQL resolver, CLI, or message queue
- Using Redis or Memcached for cache
- Using Axios or Fetch for HTTP
- Running in tests with mocks

---

### Use Cases: Must Implement IUsecase

Every Use Case **must implement** the `IUsecase` interface. This is mandatory in this project.

| ❌ Avoid                             | ✅ Prefer                                                |
| ------------------------------------ | -------------------------------------------------------- |
| `class MyUseCase { }`                | `class MyUseCase implements IUsecase { }`                |
| `export class CreateUserUseCase { }` | `export class CreateUserUseCase implements IUsecase { }` |

```typescript
// ❌ WRONG - Not implementing IUsecase
export class CatCreateUsecase {
  constructor(private readonly catRepository: ICatRepository) {}

  async execute(input: CatCreateInput): Promise<CatCreateOutput> {
    // ...
  }
}

// ✅ CORRECT - Implements IUsecase
import { IUsecase } from '@/utils/domain/usecase'

export class CatCreateUsecase implements IUsecase {
  constructor(private readonly catRepository: ICatRepository) {}

  async execute(input: CatCreateInput): Promise<CatCreateOutput> {
    // ...
  }
}
```

**Why this is mandatory:**

1. **Contract enforcement** — Ensures all Use Cases have the same structure
2. **Dependency injection** — NestJS can properly inject and resolve Use Cases
3. **Type safety** — TypeScript validates that `execute()` method exists
4. **Consistency** — Every Use Case follows the same pattern across the project

📖 **See detailed patterns:** [Use Case Guide](guides/core/usecase.md) — includes architecture diagrams and testing patterns

---

### Repository Interfaces: Avoid Duplicating Generic Methods

The repository contract should **only declare methods that don't exist** in the generic `IRepository<T>`. The generic repository already provides 20+ methods:

| ❌ Avoid                                       | ✅ Prefer                               |
| ---------------------------------------------- | --------------------------------------- |
| Declaring `create()`, `findById()`, `update()` | Already inherited from `IRepository<T>` |
| Duplicating generic query methods              | Only add **domain-specific** queries    |

```typescript
// ❌ Wrong - These already exist in IRepository
export abstract class ICatRepository extends IRepository<CatEntity> {
  abstract create(entity: CatEntity): Promise<CatEntity> // Already exists!
  abstract findById(id: string): Promise<CatEntity> // Already exists!
}

// ✅ Correct - Only domain-specific methods
export abstract class ICatRepository extends IRepository<CatEntity> {
  abstract paginate(input: CatListInput): Promise<CatListOutput>
  abstract findByBreed(breed: string): Promise<CatEntity[]>
}
```

📖 **See full method list:** [Repository Guide](guides/core/repository.md) — includes `IRepository<T>` generic methods and examples

---

### Controllers: Avoid Business Logic

Controllers must **never contain business logic**. Their responsibility is limited to:

1. **Orchestration** — Receive request, call use case, return response
2. **Input standardization** — Transform and normalize transport inputs for the use case

| ❌ Avoid                   | ✅ Prefer                  |
| -------------------------- | -------------------------- |
| Calculations in controller | Move to Use Case or Entity |
| Conditional business rules | Move to Use Case           |
| Data manipulation          | Move to Use Case           |
| Multiple repository calls  | Move to Use Case           |

**When input standardization is OK:**

We standardize listing inputs (pagination, sorting, search) in the Controller before calling the Use Case. This is **transport validation**, not business logic:

```typescript
// ✅ OK - Standardizing pagination inputs (not business logic)
@Get()
@Version('1')
@Permission('cat:list')
async list(@Req() { query }: ApiRequest): Promise<CatListOutput> {
  const input: CatListInput = {
    sort: SortHttpSchema.parse(query.sort),
    search: SearchHttpSchema.parse(query.search),
    limit: Number(query.limit),
    page: Number(query.page)
  }

  return await this.listUsecase.execute(input)
}

// ❌ WRONG - Business logic in controller
@Post()
@Version('1')
@Permission('cat:create')
async create(@Req() { body }: ApiRequest): Promise<CatCreateOutput> {
  // DON'T DO THIS - business logic belongs in Use Case
  if (body.age > 10) {
    body.status = 'senior';
  }
  const discount = body.price * 0.1; // Business calculation!
  return await this.createUsecase.execute({ ...body, discount });
}
```

📖 **See detailed patterns:** [Controller Guide](guides/modules/controller.md) and [Adapter Guide](guides/modules/adapter.md) — includes examples and best practices

---

### Core: Avoid Concrete External Dependencies

Core is not a completely isolated, framework-free package: it uses the shared
Zod schema API and project-owned exceptions, and some service contracts it
consumes are defined under `infra/`. The rule is narrower: avoid coupling
entities and use cases to **concrete vendor implementations** such as Axios,
TypeORM, Mongoose, or Redis clients.

| ❌ Avoid in Core                       | ✅ Prefer                                |
| -------------------------------------- | ---------------------------------------- |
| `import axios from 'axios'`            | Use the `IHttpAdapter` contract          |
| `import { Repository } from 'typeorm'` | Use the `IRepository<T>` contract        |
| `import moment from 'moment'`          | Use `utils/date` or native Date          |
| `import _ from 'lodash'`               | Use `utils/collection` or native methods |
| `import Redis from 'ioredis'`          | Use the `ICacheAdapter` contract         |

**Why?**

If you import `axios` directly into a Use Case:

- You can't easily test it (need to mock axios globally)
- You can't swap to `fetch` or another HTTP client
- Your core business logic is coupled to a specific library

```typescript
// ❌ WRONG - External library in Use Case
import axios from 'axios'

export class GetExternalDataUseCase {
  async execute(): Promise<ExternalData> {
    const response = await axios.get('https://api.example.com/data')
    return response.data
  }
}

// ✅ CORRECT - Use the project contract
import { IHttpAdapter } from '@/infra/http/adapter'
import { IUsecase } from '@/utils/domain/usecase'

export class GetExternalDataUseCase implements IUsecase {
  private readonly args: { readonly http: IHttpAdapter }

  constructor(args: { readonly http: IHttpAdapter }) {
    this.args = args
  }

  async execute(): Promise<ExternalData> {
    return await this.args.http.request().get<ExternalData>('https://api.example.com/data').execute()
  }
}
```

**Current Core dependencies and conventions:**

- ✅ The shared Zod `Schema` and `InferSchema` APIs
- ✅ Project-owned utilities and contracts, including contracts currently located under `infra/`
- ✅ Native Node.js/JavaScript APIs
- ⚠️ Shared API exceptions inherit from Nest's `HttpException`; this is an existing framework coupling

Prefer an existing project utility over adding a dependency. For example,
`CollectionUtils.groupBy()` already provides grouping without importing a
third-party collection library:

```typescript
import { CollectionUtils } from '@/utils/collection'

class GroupProductsUsecase {
  execute(data: Product[]): Map<Product['category'], Product[]> {
    return CollectionUtils.groupBy(data, 'category')
  }
}
```

#### Conscious Exceptions: When Breaking the Rule Pays Off

"Avoid external libraries in Core" is a **principle**, not a dogma. There are cases where the gain outweighs the coupling — and those cases are allowed, provided they are **conscious, documented, and justified**.

**The criterion for a conscious exception:**

1. **The library solves more than one problem.** Zod provides runtime validation and inferred types through the project's `InferSchema` helper. The separate `Schema.mock()` helper integrates schema-based test-data generation.
2. **The library is mature and actively maintained.** Check release cadence, open issues, maintainer responsiveness, and adoption. A library with 1 maintainer and 6 months of inactivity is not a safe exception.
3. **The coupling is contained.** If the library is swapped tomorrow, the blast radius is known and bounded (schemas live in `core/`, mechanics live in `utils/`).
4. **The alternative is worse.** Writing a custom validator + type generator + mock generator would be more code, more bugs, and more maintenance.

**Current conscious exceptions in this project:**

| Library | Where                    | Why it is allowed                                                                                            |
| ------- | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| **Zod** | `core/` (schemas, types) | Provides schema validation and inferred types. `Schema.mock()` is a project helper for test-data generation. |

**What is _not_ a conscious exception:**

- Adding a library because "it's convenient" without analyzing the trade-off
- Adding a library with unknown maintenance status
- Adding a library that solves only one problem when a wrapper in `utils/` would suffice

**How to propose a new exception:** open an issue describing (1) which problem it solves, (2) why the existing patterns are insufficient, (3) the maintenance status of the library, and (4) the blast radius if it is later removed. If approved, add it to the table above.

---

### Types: Use Entity Composition and Proper Naming

When an input or output mirrors entity fields, compose its schema or type from the entity rather than duplicating field definitions. For validated method arguments, make the schema the source of truth and infer the type with `InferSchema<typeof Schema>`. Not every input is an entity: list filters, transport parameters, and operation-specific data may need their own schemas.

#### Rule 1: Reuse entity fields where they fit

```typescript
// ❌ WRONG - Duplicating properties that exist in Entity
type UserCreateInput = {
  name: string // Already in UserEntity!
  email: string // Already in UserEntity!
  password: string // Already in UserEntity!
}

// ✅ CORRECT - Compose from Entity
const UserCreateSchema = UserEntitySchema.pick({
  name: true,
  email: true,
  password: true
})
type UserCreateInput = InferSchema<typeof UserCreateSchema>

// ✅ CORRECT - Extend when needed
const UserUpdateSchema = UserEntitySchema.pick({ name: true, email: true }).partial()
type UserUpdateInput = InferSchema<typeof UserUpdateSchema>

// ✅ CORRECT - Omit sensitive fields for output
const UserOutputSchema = UserEntitySchema.omit({ password: true, deletedAt: true })
type UserOutput = InferSchema<typeof UserOutputSchema>
```

#### Rule 2: Infer types from validated schemas

When you need runtime validation, compose a Zod schema and infer its type with
the project's `InferSchema` helper. Schemas support `pick` and `omit`:

```typescript
// ✅ Schema with validation using pick (cleaner)
const UserCreateSchema = UserEntitySchema.pick({
  name: true,
  email: true,
  password: true
})

// ✅ Schema using omit (exclude fields)
const UserOutputSchema = UserEntitySchema.omit({
  password: true,
  deletedAt: true
})

// ✅ Infer type from schema
type UserCreateInput = InferSchema<typeof UserCreateSchema>
type UserOutput = InferSchema<typeof UserOutputSchema>
```

📖 **See detailed patterns:** [Entity Guide](guides/core/entity.md) — includes schema composition examples

#### Rule 3: Naming Convention — Input and Output Only

**Never use** prefixes or suffixes like `DTO`, `ViewModel`, `Request`, `Response`. The standard naming convention is:

| ❌ Avoid           | ✅ Use                  |
| ------------------ | ----------------------- |
| `CreateUserDTO`    | `UserCreateInput`       |
| `UserResponseDTO`  | `UserCreateOutput`      |
| `UserViewModel`    | `UserOutput`            |
| `GetUserRequest`   | `UserGetInput`          |
| `UserListResponse` | `UserListOutput`        |
| `UpdateUserParams` | `UserUpdateParamsInput` |

**Pattern:** `{Entity}{Action}{Input|Output}`. When route params have their
own schema, use `{Entity}{Action}ParamsInput` for that separate argument.

```typescript
// Naming examples
type UserCreateInput = InferSchema<typeof UserCreateSchema>
type UserUpdateInput = InferSchema<typeof UserUpdateSchema>
type UserUpdateParamsInput = InferSchema<typeof UserUpdateParamsSchema>

type UserListInput = { pagination: PaginationInput; search?: string }
type UserListOutput = { data: UserOutput[]; pagination: PaginationOutput }
```

---

### Types: Avoid `any` — Always Type When Possible

The `any` type defeats the purpose of TypeScript. **Always provide explicit types** when it makes sense and doesn't create unnecessary complexity.

| ❌ Avoid                            | ✅ Prefer                                   |
| ----------------------------------- | ------------------------------------------- |
| `function process(data: any)`       | `function process(data: UserEntity)`        |
| `const result: any = await fetch()` | `const result: ApiResponse = await fetch()` |
| `items.map((item: any) => ...)`     | `items.map((item: OrderItem) => ...)`       |

**When to type:**

1. **Function parameters** — Always type them
2. **Function return types** — Type when not obvious from implementation
3. **Variables** — Type when TypeScript can't infer correctly
4. **Generics** — Use generics instead of `any` for flexible types

```typescript
// ❌ WRONG - Using any
const processItems = (items: any[]): any => {
  return items.map((item: any) => item.value)
}

// ✅ CORRECT - Properly typed
const processItems = <T extends { value: number }>(items: T[]): number[] => {
  return items.map((item) => item.value)
}

// ✅ CORRECT - Using unknown when type is truly unknown
const parseJson = (json: string): unknown => {
  return JSON.parse(json)
}
```

**When `any` is unavoidable:**

Sometimes you genuinely can't type something properly (third-party libraries, complex dynamic types, etc.). In these cases, **use eslint-disable** to acknowledge the exception:

```typescript
// ✅ OK - Acknowledged exception with eslint-disable
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const handleLegacyApi = (response: any): ProcessedData => {
  // Legacy API with unpredictable structure
  return transformLegacyResponse(response)
}

// ✅ OK - Type assertion after validation
const processExternalData = (data: unknown): UserData => {
  if (!isValidUserData(data)) {
    throw new ApiBadGatewayException({ message: 'invalidUserData' })
  }
  return data as UserData
}
```

**The rule of thumb:** If you're reaching for `any`, ask yourself:

1. Can I use a specific type? → Use it
2. Can I use a generic? → Use `<T>`
3. Can I use `unknown`? → Safer than `any`
4. None of the above work? → Use `any` with `eslint-disable`

---

### Functions: Always Declare Explicit Return Types

This is a **project standard**: every function must have an explicit return type. TypeScript can infer return types, but explicit declarations improve code readability and catch errors earlier.

| ❌ Avoid                | ✅ Prefer                                       |
| ----------------------- | ----------------------------------------------- |
| `async getUser()`       | `async getUser(): Promise<UserEntity>`          |
| `const sum = (a, b) =>` | `const sum = (a: number, b: number): number =>` |
| `execute(input)`        | `execute(input: CreateInput): Promise<void>`    |

```typescript
// ❌ WRONG - No explicit return type
async getById(id: string) {
  return await this.repository.findById(id)
}

// ❌ WRONG - Missing Promise<void>
async delete(id: string) {
  await this.repository.delete(id)
}

// ✅ CORRECT - Explicit return types
async getById(id: string): Promise<UserEntity> {
  return await this.repository.findById(id)
}

async delete(id: string): Promise<void> {
  await this.repository.delete(id)
}

// ✅ CORRECT - Even for simple functions
const calculateTotal = (items: OrderItem[]): number => {
  return items.reduce((sum, item) => sum + item.price, 0)
}
```

**Why this matters:**

1. **Self-documentation** — Reading the function signature tells you exactly what to expect
2. **Earlier error detection** — TypeScript catches mismatches at compile time
3. **Refactoring safety** — Changing implementation won't accidentally change return type
4. **API contracts** — Makes interfaces and abstractions crystal clear

**Common return types:**

| Scenario                          | Return Type                         |
| --------------------------------- | ----------------------------------- |
| Async operation that returns data | `Promise<EntityType>`               |
| Async operation with no return    | `Promise<void>`                     |
| Sync function returning value     | `string`, `number`, `boolean`, etc. |
| Function returning nothing        | `void`                              |
| Function that may return null     | `Promise<Entity \| null>`           |

---

## Entities, Sub-entities, and Value Objects

The project keeps these types under `core/{domain}/entity/` rather than
creating separate `value-objects/` or `aggregates/` folders. The base class and
class name communicate the intended role:

| Type         | Typical file              | Class convention                 | Base class        | Identity |
| ------------ | ------------------------- | -------------------------------- | ----------------- | -------- |
| Root entity  | `{domain}.ts`             | `{Domain}Entity`                 | `BaseEntity`      | Yes      |
| Sub-entity   | `{domain}-{subdomain}.ts` | `{Domain}{Subdomain}Entity`      | `BaseEntity`      | Yes      |
| Value Object | `{domain}-{subdomain}.ts` | `{Domain}{Subdomain}ValueObject` | `BaseValueObject` | No       |

The project convention treats the root entity as the aggregate root. A
sub-entity has its own identity but is not the root; a Value Object is defined
by its values and has no entity lifecycle or identity.

`BaseEntity.ensureID()` only generates an ID when `id` is empty. It is called
after `validate()`, so the schema must permit a missing ID if the entity is
expected to generate one. Current use cases may instead supply an ID before
constructing the entity.

Parent schemas can embed a nested entity or Value Object schema, which
validates the nested data when the parent is parsed. This does **not**
automatically construct the nested class: the parent retains schema-parsed
data. Recreate the class explicitly when its behavior is needed, then pass
its `toData()` back to the parent.

See the [Entity Guide](guides/core/entity.md) and
[Value Object Guide](guides/utils/value-object.md) for implementation details.

---

## Layer Boundaries and Collaboration

The code separates use cases and contracts from concrete database and service
implementations, but it is **not a strict inward-only dependency graph**.
Domain repositories live under `core/`, while shared contracts such as
`IRepository` and service adapters are currently located under `infra/`.
Core use cases import those contracts and shared utilities; they should not
import concrete database drivers or infrastructure implementations.

Nest modules compose the runtime graph by binding use-case and repository
contracts to their implementations. For example, the Cat controller calls a
use-case contract directly; the Cat module provides `CatCreateUsecase` and
binds `ICatRepository` to a repository backed by the MongoDB adapter. There is
no separate `modules/cat/adapter.ts` in this flow.

This is a pragmatic project structure, not a claim that the repository
implements Clean, Onion, DDD, or Hexagonal Architecture in a strict textbook
form. See [Architecture Overview](#architecture-overview) and the
[Use Case Guide](guides/core/usecase.md) for the current contract and
validation conventions.

---

## Project Structure

```
src/
├── core/                    # 🧠 Domain entities, repository contracts, use cases
│   └── [domain]/
│       ├── entity/          # Entities and Value Objects
│       ├── repository/      # Domain-specific repository contracts
│       └── use-cases/       # Application operations and unit tests
│
├── modules/                 # 🔌 Nest modules, controllers, and DI composition
│   └── [module]/
│       ├── controller.ts    # HTTP endpoints and transport normalization
│       ├── interfaces.ts    # Runtime tokens for use-case contracts
│       ├── module.ts        # NestJS providers and module wiring
│       └── repository.ts    # Repository implementation, where applicable
│
├── infra/                   # 🔧 Infrastructure Layer
│   ├── database/            # PostgreSQL and MongoDB connections and schemas
│   ├── cache/               # Redis, in-memory cache, and cache-aside
│   ├── http/                # HTTP adapter, retries, and circuit breakers
│   ├── repository/          # Generic and database-specific repository support
│   ├── ...                  # Logging, secrets, email, locks, outbox, idempotency
│
├── libs/                    # 📚 Shared Libraries
│   ├── event-emitter/       # Event emitter system
│   ├── i18n/                # Internationalization
│   ├── session/             # Session management
│   └── token/               # JWT management
│
├── middlewares/             # HTTP guards, interceptors, and filters
└── utils/                   # 🛠️ Shared utilities
    ├── decorators/          # Custom decorators (including @ValidateSchema)
    ├── domain/              # BaseEntity, BaseValueObject, and IUsecase
    ├── request/             # Request context and timeout helpers
    ├── test/                # Test, mock, fixture, and e2e utilities
    └── *.ts                 # Shared utility modules
```

Metrics hooks are configured in `src/main.ts`; they are not a `src/libs/metrics`
package. The TypeSpec API specification lives in `api-spec/`.

### Folder Responsibilities

| Folder         | Responsibility                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `core/`        | Domain entities, domain repository contracts, and use cases. Core uses project-owned utilities and contracts, not concrete database drivers or provider implementations. |
| `modules/`     | NestJS controllers, providers, and dependency-injection composition.                                                                                                     |
| `infra/`       | Shared infrastructure contracts and concrete adapters for databases, cache, HTTP, logging, and other services.                                                           |
| `libs/`        | Shared application capabilities such as events, i18n, sessions, and tokens.                                                                                              |
| `middlewares/` | HTTP guards, interceptors, filters, and related request-pipeline components.                                                                                             |
| `utils/`       | Shared schema, domain, request, decorator, and testing helpers.                                                                                                          |

These are responsibilities, not a strict import whitelist. In particular,
some contracts used by Core currently live under `infra/`.

---

## Quick Start

### Prerequisites

- **Node.js** 26.13.1 (see `.nvmrc`; package engine requires `>=26`)
- **Docker** >= 22.x
- **Docker Compose** >= 2.x

### 1. Clone and Install

```bash
git clone https://github.com/mikemajesty/nestjs-microservice-boilerplate-api.git
cd nestjs-microservice-boilerplate-api

# Use correct Node version
nvm install && nvm use

# Install the locked dependencies
npm ci
```

### 2. Start Infrastructure

```bash
npm run setup
```

> **Warning:** `npm run setup` first runs `docker-compose down -v`, which
> removes Compose volumes and deletes persisted local database and service
> data. Do not rerun it if you need to keep that data.

This starts PostgreSQL, a three-node MongoDB replica set, Redis, Zipkin,
Prometheus, Grafana, and supporting local services.

### 3. Run the Application

```bash
npm run start:dev
```

This command type-checks the project, stops an existing Nest process/listener
on port 5000, runs PostgreSQL and MongoDB migrations, and starts Nest in watch
mode. The API will be available at `http://localhost:5000`.

### 4. Test the API

Login with default credentials:

```bash
curl -X 'POST' \
  'http://localhost:5000/api/v1/login' \
  -H 'accept: application/json' \
  -H 'Content-Type: application/json' \
  -d '{
    "email": "admin@admin.com",
    "password": "admin"
  }'
```

### 5. Explore the API

Open Swagger documentation: `http://localhost:5000/api-docs`

---

## Load Testing

This boilerplate includes guarded Artillery load tests for local, dev, and preprod. Start with `make artillery-local-smoke`; it runs the authenticated GET workload and does not create cat records (login does create expiring Redis sessions). Cat writes require `ARTILLERY_ALLOW_WRITES=YES` for that command. Production load is blocked.

See the [Artillery load-testing guide](.artillery/README.md) for setup, command arguments, profile sizes, starter SLO placeholders, reports, and how to interpret latency and request-rate results. Replace the example thresholds with measured values for your service before using them as performance gates.

## User Flow

The following diagram illustrates how a request flows through the system:

![User Postgres Flow Diagram](.img/postgres-diagram.png)
![User Mongo Flow Diagram](.img/mongo-diagram.png)

**Flow explanation:**

1. **Client** sends an HTTP request
2. **Controller** validates and normalizes transport input, then calls the use-case contract
3. **Use Case** validates its input with `@ValidateSchema` and executes the operation
4. **Repository** (through its contract) persists or retrieves data
5. **Response** returns to the client

---

## Documentation Guides

Complete documentation for every aspect of this project is available in the `guides/` folder. Each guide provides in-depth explanations, examples, and best practices.

### 📂 [Core](guides/core/)

Business logic layer documentation.

| Guide                                   | Description                         |
| --------------------------------------- | ----------------------------------- |
| [Entity](guides/core/entity.md)         | Domain entities with Zod validation |
| [Use Case](guides/core/usecase.md)      | Business rules and operations       |
| [Repository](guides/core/repository.md) | Repository contract patterns        |
| [Test](guides/core/test.md)             | Testing use cases                   |

### 📂 [Modules](guides/modules/)

NestJS application layer documentation.

| Guide                                      | Description                |
| ------------------------------------------ | -------------------------- |
| [Module](guides/modules/module.md)         | NestJS module structure    |
| [Controller](guides/modules/controller.md) | HTTP endpoints             |
| [Adapter](guides/modules/adapter.md)       | Use case adapters          |
| [Repository](guides/modules/repository.md) | Repository implementations |
| [Test](guides/modules/test.md)             | Module testing             |
| [Health](guides/modules/health.md)         | Probes, metrics, dashboard |

### 📂 [Infrastructure](guides/infra/)

External services and integrations. See the [infrastructure index](guides/infra/README.md)
for all available guides.

| Guide                                    | Description                      |
| ---------------------------------------- | -------------------------------- |
| [Database](guides/infra/database.md)     | PostgreSQL and MongoDB setup     |
| [Cache](guides/infra/cache.md)           | Redis and in-memory caching      |
| [HTTP](guides/infra/http.md)             | HTTP client with circuit breaker |
| [Logger](guides/infra/logger.md)         | Pino logging configuration       |
| [Secrets](guides/infra/secrets.md)       | Environment variables            |
| [Repository](guides/infra/repository.md) | Base repository patterns         |
| [Email](guides/infra/email.md)           | Email sending with templates     |

### 📂 [Libraries](guides/libs/)

Shared libraries and utilities.

| Guide                                         | Description          |
| --------------------------------------------- | -------------------- |
| [Token](guides/libs/token.md)                 | JWT management       |
| [Event Emitter](guides/libs/event-emitter.md) | Event emitter system |
| [i18n](guides/libs/i18n.md)                   | Internationalization |
| [Session](guides/libs/session.md)             | Session management   |

### 📂 [Decorators](guides/decorators/)

Custom decorators for common patterns.

| Guide                                                                       | Description                                          |
| --------------------------------------------------------------------------- | ---------------------------------------------------- |
| [Decorator index](guides/decorators/README.md)                              | Source-to-guide inventory for all current decorators |
| [Permission](guides/decorators/permission.md)                               | Route permission metadata                            |
| [Public](guides/decorators/public.md)                                       | Public authentication metadata                       |
| [Request Timeout](guides/decorators/request-timeout.md)                     | Per-route HTTP timeout                               |
| [Validate Schema](guides/decorators/validate-schema.md)                     | Zod input validation                                 |
| [With Error Operation](guides/decorators/with-error-operation.md)           | Error operation metadata                             |
| [Normalize Mongo Filter](guides/decorators/normalize-mongoose-filter.md)    | Mongo filter normalization                           |
| [Transform Mongoose Search](guides/decorators/transform-mongoose-search.md) | Mongoose search conversion                           |
| [Normalize TypeORM Filter](guides/decorators/normalize-typeorm-filter.md)   | TypeORM soft-delete filter                           |
| [Transform TypeORM Search](guides/decorators/transform-typeorm-search.md)   | TypeORM search conversion                            |
| [Transform Sort](guides/decorators/transform-sort.md)                       | Repository sort validation                           |

### 📂 [Middlewares & Request Hooks](guides/middlewares/)

HTTP guards, interceptors, filters, and Fastify request hooks.

| Guide                                                                            | Description                                |
| -------------------------------------------------------------------------------- | ------------------------------------------ |
| [Authentication Guard](guides/middlewares/authentication.guard.md)               | JWT authentication and active sessions     |
| [Authorization Guard](guides/middlewares/authorization.guard.md)                 | Role-based access                          |
| [Tracing Interceptor](guides/middlewares/tracing.interceptor.md)                 | Distributed tracing                        |
| [Request Timeout Interceptor](guides/middlewares/request-timeout.interceptor.md) | Request deadlines                          |
| [HTTP Metrics Hooks](guides/middlewares/metrics.interceptor.md)                  | Fastify request metrics configured in main |
| [Exception Handler Filter](guides/middlewares/exception-handler.filter.md)       | Error handling                             |

### 📂 [Tests](guides/tests/)

Testing utilities and patterns. See the [tests index](guides/tests/README.md)
for authentication, fixtures, and standards.

| Guide                                    | Description          |
| ---------------------------------------- | -------------------- |
| [Mock](guides/tests/mock.md)             | Mock data generation |
| [Containers](guides/tests/containers.md) | Testcontainers setup |
| [Util](guides/tests/utils.md)            | Test utilities       |

### 📂 [Setup](guides/setup/)

Project configuration and setup.

| Guide                                      | Description           |
| ------------------------------------------ | --------------------- |
| [Environment](guides/setup/environment.md) | Environment variables |
| [Docker](guides/setup/docker.md)           | Docker configuration  |
| [Husky](guides/setup/husky.md)             | Git hooks             |
| [Package](guides/setup/package.md)         | NPM scripts           |

### 📂 [Deploy](guides/deploy/)

Deployment and CI/CD documentation.

| Guide                             | Description               |
| --------------------------------- | ------------------------- |
| [README](guides/deploy/README.md) | Complete deployment guide |
| [Action](guides/deploy/action.md) | GitHub Actions workflows  |

### 📂 [Utils](guides/utils/)

Utility functions and helpers. See the [utils index](guides/utils/README.md)
for the complete list.

| Guide                                        | Description               |
| -------------------------------------------- | ------------------------- |
| [Pagination](guides/utils/pagination.md)     | Pagination utilities      |
| [Exception](guides/utils/exception.md)       | Exception handling        |
| [Crypto](guides/utils/crypto.md)             | Encryption utilities      |
| [Date](guides/utils/date.md)                 | Date manipulation         |
| [Schema](guides/utils/schema.md)             | Shared Zod validation     |
| [Collection](guides/utils/collection.md)     | Array utilities           |
| [Search](guides/utils/search.md)             | Search utilities          |
| [Entity](guides/utils/entity.md)             | BaseEntity utilities      |
| [Value Object](guides/utils/value-object.md) | BaseValueObject utilities |

---

## Key Features

### Authentication & Authorization

- JWT-based authentication with refresh tokens
- Role-Based Access Control (RBAC)
- Permission system with granular control
- Password reset flow with email

### Multi-Database Support

- **PostgreSQL** with TypeORM for relational data
- **MongoDB** with Mongoose (3-node replica set)
- Automatic migrations

### Observability

- **Distributed Tracing** with OpenTelemetry and Zipkin
- **Logging** with Pino and Loki
- **Metrics** with Prometheus and Grafana
- **Health Checks** for all services

### Developer Experience

- **CRUD Scaffolding** — generate complete modules with `npm run scaffold`
- **100% Test Coverage** — comprehensive test suites
- **Type Safety** — full TypeScript with Zod validation
- **API Documentation** — Swagger UI with TypeSpec

### Resilience

- **Circuit Breaker** pattern for external calls
- **Retry Logic** with exponential backoff
- **Request Timeout** handling

---

## Tech Stack

| Category          | Technologies                                                 |
| ----------------- | ------------------------------------------------------------ |
| **Framework**     | NestJS 12.8.x, TypeScript 7.1.2 (hybrid compatibility setup) |
| **Databases**     | PostgreSQL (TypeORM), MongoDB (Mongoose), Redis              |
| **Observability** | OpenTelemetry, Zipkin, Pino, Prometheus, Grafana, Loki       |
| **Testing**       | Jest, Supertest, Testcontainers                              |
| **Code Quality**  | ESLint, Prettier, Husky, Commitlint                          |
| **DevOps**        | Docker, Docker Compose, GitHub Actions                       |
| **Documentation** | Swagger, TypeSpec                                            |

---

## Contributing

Contributions are welcome. Use the steps below to open a pull request.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes using conventional commits (`git commit -m 'feat: add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

---

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

---

## Support

- ⭐ Star this repository if you find it useful
- 🐛 [Report bugs](https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/issues)
- 💡 [Request features](https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/issues)
- 📖 [Read the guides](guides/)

---

<div align="center">
  <p>Built with ❤️ by <a href="https://github.com/mikemajesty">Mike Lima</a></p>
</div>
