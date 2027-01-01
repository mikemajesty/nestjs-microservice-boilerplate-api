# Testcontainers

The project wrappers in `src/utils/test/e2e/containers.ts` start real MongoDB,
PostgreSQL and Redis containers. Use them for integration tests that need real
infrastructure; unit tests should not start containers.

The current Jest setup runs `test/initialization.ts` for every suite, and that
file checks that Docker is accessible. Therefore, **with the current setup,
even unit-test runs require Docker to be running**. Container tests also need
the database environment variables described below.

Import wrappers from:

```typescript
import { TestMongoContainer, TestPostgresContainer, TestRedisContainer } from '@/utils/test/e2e/containers'
```

## Resource lifecycle

Create one container wrapper per suite, start it in `beforeAll`, isolate test
state between cases, and stop resources in `afterAll`.

```typescript
beforeAll(async () => {
  // Start containers and create their clients.
})

afterEach(async () => {
  // Delete only the current test's data, or flush the isolated test Redis DB.
})

afterAll(async () => {
  // Close app/clients/connections/data sources, then stop containers.
})
```

Use the hooks a suite needs. Do not clear a shared database globally unless
the test owns an isolated container/database. Clean up rows created by each
test so failures and order changes do not leak state.

All three wrappers follow the same lifecycle:

- the constructor starts the container (and its client) in the background;
- `await start()` waits until everything is ready. It can be called many times:
  the container is started only once;
- the `get*()` methods are synchronous and throw if called before `start()`;
- `close()` closes the client created by the wrapper and stops the container.

## MongoDB

`TestMongoContainer` connects to the database passed to the constructor, or to
`MONGO_DATABASE` when none is passed.

```typescript
import { CatMongo } from '@/infra/database/mongo/schemas/cat'

const container = new TestMongoContainer('repository_integration')

beforeAll(async () => {
  await container.start()
  model = new CatMongo().repository(container.getConnection())
})

afterEach(async () => {
  await model.deleteMany({})
})

afterAll(async () => {
  await container.close()
})
```

`getConnection()` returns the Mongoose connection; `getContainer()` returns the
started container (e.g. for `getConnectionString()`).

## PostgreSQL

`TestPostgresContainer` creates a database named after `POSTGRES_DATABASE` and
a TypeORM `DataSource` with the project's migrations, entities and naming
strategy (or the `DataSourceOptions` passed to the constructor).

```typescript
import { UserEntity } from '@/core/user/entity/user'
import { UserPostgresSchema } from '@/infra/database/postgres/schemas/user'
import { UserRepository } from '@/modules/user/repository'

const container = new TestPostgresContainer()

beforeAll(async () => {
  await container.start()
  repository = container.getDomainRepository(UserPostgresSchema, UserEntity, UserRepository)
})

afterAll(async () => {
  await container.close()
})
```

`getDataSource()`, `getNativeRepository(entity)` and `getConfiguration()` are
also available. When PostgreSQL is initialized through a Nest module, close the
application/module first so Nest releases its data source.

## Redis

`TestRedisContainer.getCache()` returns the project `ICacheAdapter`, and
`getClient()` the raw ioredis client for assertions and cleanup. Clear
test-owned state between cases, commonly with `flushdb()` for a suite-isolated
container. Do not use `flushall()` against a shared Redis server.

```typescript
const container = new TestRedisContainer()

beforeAll(async () => {
  await container.start()
  cache = container.getCache()
})

afterEach(async () => {
  await container.getClient().flushdb()
})

afterAll(async () => {
  await container.close()
})
```

## Nest HTTP tests

For module/controller HTTP tests, use `AuthTestContext`. It owns the shared
PostgreSQL and Redis containers and provides the Nest app, auth fixtures, and
authenticated/public request helpers. See
[Authenticated E2E tests](./auth.md). Start and close any additional
test-specific containers separately.

See [Module testing](../modules/test.md) for controller test conventions. Do
not copy standalone container-only examples into module tests.

## Failure-safe cleanup

If setup starts multiple resources, ensure all successfully started resources
are closed even when a later setup step fails. Register resources before
starting dependent services where possible, and use `try/finally` in custom
setup helpers when ordinary Jest `afterAll` registration cannot cover partial
initialization.

See [Test Standards](./standards.md) for deciding between unit and integration
tests.
