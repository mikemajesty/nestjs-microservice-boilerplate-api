# Infra

> **Note:** The `infra` folder contains all **infrastructure services** — external integrations like databases, cache, HTTP clients, email, logging, and secrets management. These are the building blocks that the application layer depends on.

## Architecture

```
src/infra/
├── module.ts           # Imports/exports all infra modules
├── cache/              # Redis + Memory cache
├── distributed-lock/   # Redis-based distributed lock with fencing tokens
├── database/           # MongoDB + PostgreSQL
├── email/              # Email service with templates
├── http/               # HTTP client (Axios wrapper)
├── idempotency/        # Request/event idempotency over MongoDB and PostgreSQL
├── logger/             # Structured logging (Pino + Loki)
├── repository/         # Database-agnostic repository pattern
├── transactional-outbox/ # Transactional event persistence over MongoDB and PostgreSQL
└── secrets/            # Environment variables with Zod validation
```

## Modules

| Guide                                             | Implementation                                                     | Description                                                              |
| ------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| [Infra module standards](./standards.md)          | [infra/](../../src/infra/)                                         | File layout, naming, adapters, schemas, registration, and tests          |
| [Secrets](./secrets.md)                           | [secrets/](../../src/infra/secrets/)                               | Centralized env management with Zod validation, fail-fast on startup     |
| [Logger](./logger.md)                             | [logger/](../../src/infra/logger/)                                 | Pino logger with Loki shipping, request correlation, cURL on errors      |
| [HTTP](./http.md)                                 | [http/](../../src/infra/http/)                                     | Axios wrapper with retry, better stack traces, builder pattern           |
| [Email](./email.md)                               | [email/](../../src/infra/email/)                                   | Nodemailer + Handlebars templates, event-driven                          |
| [Cache](./cache.md)                               | [cache/](../../src/infra/cache/)                                   | ICacheAdapter for Redis and Memory (node-cache)                          |
| [Cache Aside](./cache-aside.md)                   | [cache/aside/](../../src/infra/cache/aside/)                       | Read-through cache with batching, single-flight, and invalidation        |
| [Distributed Lock](./distributed-lock.md)         | [distributed-lock/](../../src/infra/distributed-lock/)             | Redis lease with owner-safe release and fencing tokens                   |
| [Idempotency](./idempotency.md)                   | [idempotency/](../../src/infra/idempotency/)                       | Atomic acquire, completion, failure, and response replay                 |
| [Transactional Outbox](./transactional-outbox.md) | [transactional-outbox/](../../src/infra/transactional-outbox/)     | Atomic event enqueue and lease-based delivery for PostgreSQL and MongoDB |
| [Timeout Budget](./timeout-budget.md)             | [TimeoutBudget](../../src/utils/request/timeout-budget.ts)          | Shared default timeout ceilings and active request-deadline budget       |
| [Database overview](./database/README.md)         | [database/](../../src/infra/database/)                             | Connection ownership and database responsibilities                       |
| [Database schemas](./database/schema.md)          | [database/{mongo,postgres}/schemas/](../../src/infra/database/)    | Shared schema factory pattern and driver-specific usage                  |
| [Database migrations](./database/migration.md)    | [database/{mongo,postgres}/migrations/](../../src/infra/database/) | Historical schema and data changes                                       |
| [Repository](./repository.md)                     | [repository/](../../src/infra/repository/)                         | IRepository pattern for database-agnostic data access                    |

## Adding a New Infra Module

Use [Infra module standards](./standards.md) as the canonical guide for file layout, naming, adapter contracts, schemas, tests, and exports.

### Using Scaffold (Recommended)

The best practice is to use the scaffold command to create new infra modules:

```bash
npm run scaffold
```

Then select **INFRA**:

```
Selecting template...
( ) POSTGRES:CRUD
( ) MONGO:CRUD
( ) LIB
(x) INFRA
( ) MODULE
( ) CORE
```

This generates the correct structure with all boilerplate code.

### Manual Registration

After creating (via scaffold or manually), you **must** register it in `src/infra/module.ts`:

```typescript
// src/infra/module.ts
import { Module } from '@nestjs/common'

import { CacheAsideModule } from './cache/aside'
import { CacheMemoryModule } from './cache/memory'
import { CacheRedisModule } from './cache/redis'
import { MongoDatabasePrimaryModule } from './database/mongo'
import { PostgresDatabasePrimaryModule } from './database/postgres'
import { DistributedLockModule } from './distributed-lock'
import { EmailModule } from './email'
import { HttpModule } from './http'
import { IdempotencyMongoModule } from './idempotency/mongo'
import { IdempotencyPostgresModule } from './idempotency/postgres'
import { LoggerModule } from './logger'
import { SecretsModule } from './secrets'
import { TransactionalOutboxMongoModule } from './transactional-outbox'
import { TransactionalOutboxPostgresModule } from './transactional-outbox/postgres'
import { NewModule } from './new-module' // 👈 1. Import

@Module({
  imports: [
    SecretsModule,
    MongoDatabasePrimaryModule,
    PostgresDatabasePrimaryModule,
    LoggerModule,
    HttpModule,
    CacheRedisModule,
    CacheMemoryModule,
    EmailModule,
    DistributedLockModule,
    CacheAsideModule,
    IdempotencyMongoModule,
    IdempotencyPostgresModule,
    TransactionalOutboxPostgresModule.forRoot(),
    TransactionalOutboxMongoModule.forRoot(),
    NewModule // 👈 2. Add to imports
  ],
  exports: [
    SecretsModule,
    MongoDatabasePrimaryModule,
    PostgresDatabasePrimaryModule,
    LoggerModule,
    HttpModule,
    CacheRedisModule,
    CacheMemoryModule,
    EmailModule,
    CacheAsideModule,
    DistributedLockModule,
    IdempotencyMongoModule,
    IdempotencyPostgresModule,
    TransactionalOutboxPostgresModule,
    TransactionalOutboxMongoModule,
    NewModule // 👈 3. Add to exports
  ]
})
export class InfraModule {}
```

### Module Structure Pattern

The following files are available; add only the ones the component needs:

```text
src/infra/new-module/
├── adapter.ts      # Optional shared/stable contract
├── types.ts        # Zod schemas and inferred types
├── module.ts       # Nest provider registration
├── service.ts      # Provider implementation
├── repository.ts   # Persistence boundary, when needed
├── entity.ts       # Domain state/behavior, when needed
├── utils.ts        # Internal shared helpers, when needed
├── index.ts        # Public exports: adapter, types, module
└── __tests__/
    ├── unit.spec.ts
    └── integration.spec.ts
```

See [Infra module standards](./standards.md) for naming, responsibilities, validation, and test requirements.

## Key Concepts

### Contracts Where They Add Value

Use an abstract contract when consumers need a stable boundary, multiple
providers share the same behavior, or substituting the implementation is
useful:

- `adapter.ts` — Optional abstract contract
- `service.ts` — Provider implementation, implementing the contract when one exists

When a contract is useful, it supports:

- Easy mocking in tests
- Swapping implementations (e.g., Redis → Memory)
- Loose coupling with business logic

Do not add an adapter solely to follow a layering convention. For a simple
single-provider service with no meaningful substitution boundary, the
concrete service may be injected directly.

### Example with a Shared Contract

```typescript
// adapter.ts
export abstract class INewModuleAdapter {
  abstract doSomething(input: Input): Promise<Output>
}

// service.ts
@Injectable()
export class NewModuleService implements INewModuleAdapter {
  async doSomething(input: Input): Promise<Output> {
    // implementation
  }
}

// module.ts
@Module({
  providers: [
    {
      provide: INewModuleAdapter,
      useClass: NewModuleService
    }
  ],
  exports: [INewModuleAdapter]
})
export class NewModule {}
```

### Usage in Other Modules

```typescript
// In any module that needs it
import { INewModuleAdapter } from '@/infra/new-module'

@Injectable()
export class SomeService {
  constructor(private readonly newModule: INewModuleAdapter) {}

  async execute() {
    await this.newModule.doSomething(input)
  }
}
```
