# Module

The Module is where NestJS providers are composed and wired. Some contracts
are defined in `core/`, others are shared from `infra/`, and module-scoped
contracts may live in `modules/`; the dependency's owner determines its
location, not a universal rule that all contracts belong in Core.

## Where Abstraction Meets Implementation

The Module binds dependencies needed by a feature. That can mean binding a
Core contract to a repository, binding a module-scoped controller adapter to a
Core use case, or importing an infrastructure module that provides its own
contract:

```
ICatRepository (core)          →  CatRepository (modules)
ICatCreateAdapter (modules)    →  CatCreateUsecase (core)
IHttpAdapter (infra)           →  HttpResilienceService (infra)
```

Core may also import and use contracts from `infra/` or `utils/` directly
when useful. Do not relocate a contract only to make this diagram appear to
follow an inward-only dependency rule.

---

## Location & Naming Conventions

| Convention | Pattern                 | Example            |
| ---------- | ----------------------- | ------------------ |
| **Folder** | `src/modules/{domain}/` | `src/modules/cat/` |
| **File**   | `module.ts`             | `module.ts`        |
| **Class**  | `{Domain}Module`        | `CatModule`        |

---

## Anatomy of a Module

```typescript
@Module({
  imports: [TokenLibModule, LoggerModule, CacheRedisModule],
  controllers: [CatController],
  providers: [
    // Repository binding
    { provide: ICatRepository, useFactory: ..., inject: [...] },

    // Use case bindings
    { provide: ICatCreateAdapter, useFactory: ..., inject: [...] },
    { provide: ICatUpdateAdapter, useFactory: ..., inject: [...] },
    { provide: ICatGetByIdAdapter, useFactory: ..., inject: [...] },
    { provide: ICatListAdapter, useFactory: ..., inject: [...] },
    { provide: ICatDeleteAdapter, useFactory: ..., inject: [...] }
  ],
  exports: [...]
})
export class CatModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuthenticationMiddleware).forRoutes(CatController)
  }
}
```

---

## Binding Use Cases to Adapters

Each use case is bound to its **Adapter interface**:

```typescript
{
  provide: ICatCreateAdapter,
  useFactory: (repository: ICatRepository) => new CatCreateUsecase({ repository }),
  inject: [ICatRepository]
},
{
  provide: ICatUpdateAdapter,
  useFactory: (logger: ILoggerAdapter, repository: ICatRepository) =>
    new CatUpdateUsecase({ repository, logger }),
  inject: [ILoggerAdapter, ICatRepository]
},
{
  provide: ICatGetByIdAdapter,
  useFactory: (repository: ICatRepository) => new CatGetByIdUsecase({ repository }),
  inject: [ICatRepository]
},
{
  provide: ICatListAdapter,
  useFactory: (repository: ICatRepository) => new CatListUsecase({ repository }),
  inject: [ICatRepository]
},
{
  provide: ICatDeleteAdapter,
  useFactory: (repository: ICatRepository) => new CatDeleteUsecase({ repository }),
  inject: [ICatRepository]
}
```

**Pattern:**

- `provide:` — The abstract Adapter interface
- `useFactory:` — Instantiates the concrete Use Case
- `inject:` — Dependencies to inject (repository, logger, etc.)

See [Adapter](./adapter.md) for the interface definitions.

---

## Export What Others Need

**Best practice:** Export adapters and repositories that other modules might use:

```typescript
exports: [ICatRepository, ICatCreateAdapter, ICatUpdateAdapter, ICatGetByIdAdapter, ICatListAdapter, ICatDeleteAdapter]
```

This allows other modules to:

- Import `CatModule` and use its use cases
- Compose features across modules

---

## Authentication Middleware

Apply authentication to all controller routes:

```typescript
export class CatModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuthenticationMiddleware).forRoutes(CatController)
  }
}
```

See [Authentication Middleware](../middlewares/authentication.middleware.md).

---

## Repository Binding: MongoDB vs PostgreSQL

The repository binding differs based on the database adapter.

### PostgreSQL (TypeORM)

For PostgreSQL, use the standard `TypeOrmModule.forFeature()`:

```typescript
const schema = new UserSchema()

@Module({
  imports: [
    TypeOrmModule.forFeature([UserSchema], schema.connectionName),  // Standard TypeORM integration
    // ...
  ],
  providers: [
    {
      provide: IUserRepository,
      useFactory: (repository: UserPostgresModel) => {
        return new UserRepository({ repository })
      },
      inject: [schema.repository()]
    },
    // ...
  ]
})
```

### MongoDB (Mongoose) — Custom Registration

For MongoDB, we use a **custom registration pattern** instead of the standard `MongooseModule.forFeature()`:

```typescript
// ❌ Standard NestJS/Mongoose way (we don't use this)
MongooseModule.forFeature([{ name: Cat.name, schema: CatSchema }])

// ✅ Our approach — manual model registration
{
  provide: ICatRepository,
  useFactory: async (connection: Connection) => {
    type Model = mongoose.PaginateModel<CatMongoModel>

    // This does the same as MongooseModule.forFeature internally
    const repository: CatMongoModelRepository = connection.model<
      CatMongoModel,
      Model
    >(Cat.name, CatSchema as Schema)

    // Attach connection for transaction support
    repository.connection = connection

    return new CatRepository({ repository })
  },
  inject: [getConnectionToken(ConnectionName.CATS)]
}
```

**Why this approach?**

1. **Transaction Support** — Attaching `connection` to the model enables transactions
2. **Multiple Connections** — Each domain can use a different database connection
3. **More Control** — We control exactly how the model is registered
4. **Same Result** — `connection.model()` does exactly what `MongooseModule.forFeature()` does internally

**Key elements:**

- `getConnectionToken(ConnectionName.CATS)` — Gets the specific MongoDB connection
- `connection.model<CatMongoModel, Model>()` — Registers the model manually
- `repository.connection = connection` — Enables transaction support
- `CatMongoModelRepository` — Schema-exported alias for the paginated Mongoose model with connection metadata

---

## Same Adapter, Different Implementations

Some adapters have more than one implementation behind the **same token**. `ICacheAdapter` is the
example: `CacheRedisModule` and `CacheMemoryModule` both export it. A module that needs **both** cannot
import both modules: they provide the same token, and which one wins depends on the import order.

Instead of adding a new token to the shared infra module, create a **module-scoped token** that reuses
the shared contract.

### 1. Declare the token in the module's `interfaces.ts`

```typescript
// src/modules/health/interfaces.ts
export abstract class IHealthCacheAdapter {
  abstract get: ICacheAdapter['get']
  abstract set: ICacheAdapter['set']
}
```

- **Properties typed with `ICacheAdapter['method']`** reuse the shared signatures: nothing is redeclared,
  and a change in `ICacheAdapter` reaches this contract automatically.
- **Only the methods the module uses** are exposed, so the contract does not promise methods the
  implementation lacks.
- **Name it by role, not by implementation** (`IHealthCacheAdapter`, not `IHealthCacheMemory`): the
  module needs "a cache"; the binding decides which one.

### 2. Bind it with `useFactory`, creating the instance

```typescript
// src/modules/health/module.ts
@Module({
  imports: [CacheRedisModule /* ICacheAdapter = Redis, for the dependency checks */],
  providers: [
    {
      provide: IHealthCacheAdapter,
      useFactory: (logger: ILoggerAdapter): IHealthCacheAdapter => {
        const cache = new CacheMemoryService({ logger, client: new NodeCache() })
        cache.connect()
        return cache
      },
      inject: [ILoggerAdapter]
    }
  ]
})
```

The module now has both: `ICacheAdapter` (Redis, from the import) and `IHealthCacheAdapter` (memory,
its own instance).

### Pitfalls

| Don't                                                                            | Why                                                                                                                             |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `abstract class IHealthCacheAdapter extends ICacheAdapter`                       | Inherits **every** abstract method (`eval`, `multiExec`...). The implementation lacks some of them, so it only fits with a cast |
| `abstract class X {}` + `interface X extends PickProperties<ICacheAdapter, ...>` | Class/interface declaration merging is rejected by `@typescript-eslint/no-unsafe-declaration-merging`                           |
| `{ provide: IHealthCacheAdapter, useExisting: ICacheAdapter }`                   | Inside this module `ICacheAdapter` resolves to whatever was imported (here, **Redis**), not to the implementation you wanted    |
| Import `CacheMemoryModule` to get the memory instance                            | Brings back the token clash this pattern avoids                                                                                 |

### When to use it

- A module needs **two implementations** of the same shared adapter at once.
- A module needs an **isolated instance** of a shared implementation (its own keys, its own lifecycle),
  without touching the infra module or the other consumers of the shared token.

When a module needs only one implementation, import its module and inject the shared token as usual.

---

## Complete Example: MongoDB

```typescript
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common'
import { getConnectionToken } from '@nestjs/mongoose'
import mongoose, { Connection, PaginateModel, Schema } from 'mongoose'

import { ICatRepository } from '@/core/cat/repository/cat'
import { CatCreateUsecase } from '@/core/cat/use-cases/cat-create'
import { CatDeleteUsecase } from '@/core/cat/use-cases/cat-delete'
import { CatGetByIdUsecase } from '@/core/cat/use-cases/cat-get-by-id'
import { CatListUsecase } from '@/core/cat/use-cases/cat-list'
import { CatUpdateUsecase } from '@/core/cat/use-cases/cat-update'
import { CacheRedisModule } from '@/infra/cache/redis'
import { ConnectionName } from '@/infra/database/types'
import { Cat, CatMongoModel, CatMongoModelRepository, CatSchema } from '@/infra/database/mongo/schemas/cat'
import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { TokenLibModule } from '@/libs/token'
import { AuthenticationMiddleware } from '@/middlewares/middlewares'

import { ICatCreateAdapter, ICatDeleteAdapter, ICatGetByIdAdapter, ICatListAdapter, ICatUpdateAdapter } from './adapter'
import { CatController } from './controller'
import { CatRepository } from './repository'

@Module({
  imports: [TokenLibModule, LoggerModule, CacheRedisModule],
  controllers: [CatController],
  providers: [
    {
      provide: ICatRepository,
      useFactory: async (connection: Connection) => {
        type Model = mongoose.PaginateModel<CatMongoModel>

        const repository: CatMongoModelRepository = connection.model<CatMongoModel, Model>(
          Cat.name,
          CatSchema as Schema
        )

        repository.connection = connection

        return new CatRepository({ repository })
      },
      inject: [getConnectionToken(ConnectionName.CATS)]
    },
    {
      provide: ICatCreateAdapter,
      useFactory: (repository: ICatRepository) => new CatCreateUsecase({ repository }),
      inject: [ICatRepository]
    },
    {
      provide: ICatUpdateAdapter,
      useFactory: (logger: ILoggerAdapter, repository: ICatRepository) =>
        new CatUpdateUsecase({ repository, logger }),
      inject: [ILoggerAdapter, ICatRepository]
    },
    {
      provide: ICatGetByIdAdapter,
      useFactory: (repository: ICatRepository) => new CatGetByIdUsecase({ repository }),
      inject: [ICatRepository]
    },
    {
      provide: ICatListAdapter,
      useFactory: (repository: ICatRepository) => new CatListUsecase({ repository }),
      inject: [ICatRepository]
    },
    {
      provide: ICatDeleteAdapter,
      useFactory: (repository: ICatRepository) => new CatDeleteUsecase({ repository }),
      inject: [ICatRepository]
    }
  ],
  exports: [
    ICatRepository,
    ICatCreateAdapter,
    ICatUpdateAdapter,
    ICatGetByIdAdapter,
    ICatListAdapter,
    ICatDeleteAdapter
  ]
})
export class CatModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuthenticationMiddleware).forRoutes(CatController)
  }
}
```

---

## Complete Example: PostgreSQL

```typescript
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { IUserRepository } from '@/core/user/repository/user'
import { UserEntity } from '@/core/user/entity/user'
import { UserCreateUsecase } from '@/core/user/use-cases/user-create'
import { UserSchema } from '@/infra/database/postgres/schemas/user'
import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { IRoleRepository } from '@/core/role/repository/role'
import { IInProcessEventEmitterAdapter, InProcessEventEmitterLibModule } from '@/libs/event-emitter'
import { RoleModule } from '@/modules/role/module'
import { AuthenticationMiddleware } from '@/middlewares/middlewares'

import { IUserCreateAdapter } from './adapter'
import { UserController } from './controller'
import { UserRepository } from './repository'

const schema = new UserSchema()

@Module({
  imports: [
    LoggerModule,
    InProcessEventEmitterLibModule,
    RoleModule,
    TypeOrmModule.forFeature([UserSchema], schema.connectionName) // Standard TypeORM
  ],
  controllers: [UserController],
  providers: [
    {
      provide: IUserRepository,
      useFactory: (repository: UserPostgresModel) => {
        return new UserRepository({ repository })
      },
      inject: [schema.repository()]
    },
    {
      provide: IUserCreateAdapter,
      useFactory: (
        userRepository: IUserRepository,
        logger: ILoggerAdapter,
        event: IInProcessEventEmitterAdapter,
        roleRepository: IRoleRepository
      ) => {
        return new UserCreateUsecase({ repository: userRepository, logger, event, roleRepository })
      },
      inject: [IUserRepository, ILoggerAdapter, IInProcessEventEmitterAdapter, IRoleRepository]
    }
    // ... other use cases
  ],
  exports: [IUserRepository, IUserCreateAdapter]
})
export class UserModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuthenticationMiddleware).forRoutes(UserController)
  }
}
```

---

## Related Links

- [Adapter](./adapter.md) — Use case interface adapters
- [Controller](./controller.md) — HTTP entry point
- [Repository](./repository.md) — Repository implementation
- [Authentication Middleware](../middlewares/authentication.middleware.md) — Auth middleware
- [Database](../infra/database/README.md) — Database connections and configuration
