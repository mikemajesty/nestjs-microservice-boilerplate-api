# Modules Layer

The **Modules Layer** owns NestJS composition: controllers, modules, and
provider wiring. Core use cases are usually plain TypeScript classes, but
they may import project dependencies such as contracts from `infra/` and
utilities from `utils/`.

## Philosophy: Framework by Design

```
Core Layer    → Business logic; project dependencies are allowed
Modules Layer → NestJS, decorators, HTTP, database specifics
```

Keep NestJS wiring and HTTP entry-point concerns in `modules/`. This is a
responsibility convention, **not** a rule that Core must have zero
dependencies on `infra/`, `utils/`, or other project code. Contracts can live
in `core/`, `infra/`, or `modules/` according to ownership and reuse; use an
abstraction when it helps rather than creating one for every dependency.

---

## Structure

```
src/modules/
├── cat/
│   ├── interfaces.ts    # Module-level use case contracts
│   ├── controller.ts    # HTTP entry point
│   ├── module.ts        # NestJS wiring
│   └── repository.ts    # ICatRepository implementation
├── user/
│   ├── interfaces.ts    # IUserCreate, IUserUpdate, etc.
│   ├── controller.ts
│   └── module.ts
├── login/
│   └── ...
└── health/
    └── ...
```

Module files vary by feature. Current module-level use-case contracts are
declared in `interfaces.ts`; repository implementations and auxiliary service
files exist only in modules that need them.

---

## Where Dependencies Are Composed

Modules is where Nest providers are composed and bindings are made:

```
ICatRepository (core)          →  CatRepository (modules)
ICatCreate (modules)           →  CatCreateUsecase (core)
IHttpAdapter (infra)           →  HttpResilienceService (infra)
```

The `module.ts` is the glue for feature-level bindings:

```typescript
// Binding abstraction to implementation
{ provide: ICatRepository, useFactory: ... → new CatRepository({ repository }) }
{ provide: ICatCreate, useFactory: ... → new CatCreateUsecase({ repository }) }
```

---

## Components

| Component | Purpose | Guide |
|-----------|---------|-------|
| **Controller** | HTTP entry point, routes, decorators | [controller.md](./controller.md) |
| **Adapter** | Use case contracts for DI | [adapter.md](./adapter.md) |
| **Module** | NestJS wiring, bindings | [module.md](./module.md) |
| **Repository** | Database implementation | [repository.md](./repository.md) |
| **Test (E2E)** | Integration tests with Testcontainers | [test.md](./test.md) |
| **Health** | Probes, metrics and dashboard | [health.md](./health.md) |

---

## Runtime Flow

This shows runtime collaboration, not source import restrictions:

```
┌─────────────────────────────────────────────────────────────────┐
│                       MODULES LAYER                             │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│   HTTP Request                                                  │
│         │                                                       │
│         ▼                                                       │
│   ┌─────────────┐                                              │
│   │ Controller  │ ◄── @Version, @Permission, ApiRequest        │
│   └─────────────┘                                              │
│         │                                                       │
│         │ Injects ICatCreate                                    │
│         ▼                                                       │
│   ┌─────────────┐                                              │
│   │   Module    │ ◄── Binds Adapter → UseCase                  │
│   └─────────────┘     Binds IRepository → Repository           │
│         │                                                       │
│         ▼                                                       │
│   ┌─────────────┐          ┌──────────────┐                    │
│   │  Use Case   │ ◄──────► │  Repository  │                    │
│   │   (core/)   │          │  (modules/)  │                    │
│   └─────────────┘          └──────────────┘                    │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## Creating a New Module

1. **Create the folder:**
   ```
   src/modules/product/
   ```

2. **Create the Adapter** — Define use case contracts
   ```typescript
   // interfaces.ts
   export abstract class IProductCreate implements IUsecase { ... }
   ```
   See [adapter.md](./adapter.md)

3. **Create the Repository** — Implement the Core repository interface
   ```typescript
   // repository.ts
   export class ProductRepository extends MongoRepository<ProductDocument> implements IProductRepository { ... }
   ```
   See [repository.md](./repository.md)

4. **Create the Controller** — HTTP routes
   ```typescript
   // controller.ts
   @Controller('products')
   export class ProductController { ... }
   ```
   See [controller.md](./controller.md)

5. **Create the Module** — Wire everything together
   ```typescript
   // module.ts
   @Module({ ... })
   export class ProductModule implements NestModule { ... }
   ```
   See [module.md](./module.md)

6. **Register in AppModule** — Import the new module
   ```typescript
   // app.module.ts
   @Module({ imports: [..., ProductModule] })
   ```

---

## Related Links

- [Controller](./controller.md) — HTTP entry point
- [Adapter](./adapter.md) — Use case contracts
- [Module](./module.md) — NestJS wiring
- [Repository](./repository.md) — Database implementation
- [Test (E2E)](./test.md) — Integration tests with Testcontainers
- [Health](./health.md) — Probes, metrics and dashboard
- [Core Layer](../core/README.md) — Domain entities and use cases
