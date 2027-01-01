# MockUtils and Schema.mock

`src/utils/test/mock.ts` provides generated values and test doubles through
`MockUtils`. [`Schema.mock`](../utils/schema.md) generates data from Zod
schemas. Import test helpers through the project's barrel:

```typescript
import { MockUtils } from '@/utils/test'
import { Schema } from '@/utils/schema'
```

Use `Schema.mock()` in tests rather than importing the underlying
`ZodMockSchema` implementation directly.

## Generated values

`MockUtils` provides shared generated values:

| Helper                 | Returns                                                |
| ---------------------- | ------------------------------------------------------ |
| `UUID()`               | UUID string                                            |
| `ObjectId()`           | 24-character lowercase hexadecimal Mongo ObjectId     |
| `Date()` / `ISODate()` | Faker date / ISO string                                |
| `Text(length?)`        | Alphabetic string (default length 10)                  |
| `Number(min?, max?)`   | Faker integer in the inclusive range (default 0–100)  |
| `Boolean()`            | Faker boolean                                          |
| `Array(length, make)`  | Array built by calling `make` once per element        |
| `User(overrides?)`     | `UserRequest` with generated fields, test session ID and every `RoleEnum` role |
| `SESSION_ID`           | Shared test session ID used by `User()`                |
| `Tracing()`            | `ApiTracingInput` with a deep-mocked tracing object and generated user |
| `faker`                | Shared Faker instance, for values not covered above   |

```typescript
const id = MockUtils.UUID()
const email = MockUtils.faker.internet.email()
const tracing = MockUtils.Tracing()
const users = MockUtils.Array(3, () => MockUtils.User())
```

`TestEnd2EndUtils.SESSION_ID` is an alias of `MockUtils.SESSION_ID`; use the
`MockUtils` constant as the shared source of the test session ID.

- Generated values are not fixed constants. If the exact value matters to a
  scenario, use a literal or an override; for deterministic time, use a fixed
  date or freeze `Date.now()` with `MockUtils.spyOn`.
- `Array(length, factory)` calls the factory for every element. Use it to
  create independent objects rather than repeating the same reference.
- Prefer these helpers before reaching for `MockUtils.faker`.

## Creating mocks

All Jest mocks in tests are created through `MockUtils`, not directly through
`jest.*`.

### Mock functions

Use the typed value helpers for dependency methods and callbacks:

```typescript
const find = MockUtils.mockResolvedValue<UserEntity>(null)
const create = MockUtils.mockResolvedValue<CreatedModel>({ created: true, id: MockUtils.UUID() })
const verify = MockUtils.mockRejectedValue<UserRequest>(new ApiUnauthorizedException({ message: 'invalidToken' }))
const emit = MockUtils.mockReturnValue<InProcessEventEmitterOutput>()
```

| Helper                                      | Creates                                                         |
| ------------------------------------------- | --------------------------------------------------------------- |
| `fn<T>()`                                   | Bare mock function                                              |
| `mockResolvedValue<T>(value?)`              | Async mock that always resolves `value`                         |
| `mockResolvedValueOnce<T>(value?)`           | Async mock that resolves `value` on the next call only          |
| `mockRejectedValue<T>(error)` / `...Once<T>` | Async mock that rejects with an `Error` or `BaseException`      |
| `mockReturnValue<T>(value?)`                | Sync mock that returns `value`                                  |
| `mockImplementation<R, A>(fn?)`              | Mock that runs a scenario-specific implementation               |
| `mockResolvedImplementation<R, A>(fn?)`      | Async mock that awaits a scenario-specific implementation      |
| `spyOn(object, method)`                      | Spy on an existing method                                       |

- Pass the generic type explicitly; it is the contract for the mocked value.
- The value helpers accept partial values, so set only the fields the
  scenario reads.
- Chain `Once` variants for sequential results:

  ```typescript
  const loader = MockUtils.mockRejectedValueOnce<CachedRole>(databaseError).mockResolvedValueOnce(loaded)
  ```

- Prefer the value helpers. Use `mockImplementation` when behavior depends on
  arguments or timing.

### `Mock` and `MockArgs`

- `MockUtils.mockProvider(Port, methods?)` registers a typed partial mock as a
  Nest provider. Configure methods reached by the scenario:

  ```typescript
  providers: [
    MockUtils.mockProvider(IUserRepository),
    MockUtils.mockProvider(IInProcessEventEmitterAdapter, {
      emit: MockUtils.mockReturnValue<InProcessEventEmitterOutput>()
    })
  ]
  ```

- `MockUtils.Mock<T>(overrides?)` creates a deep mock when constructing a unit
  directly or mocking a typed object:

  ```typescript
  const repository = MockUtils.Mock<IUserRepository>()
  ```

- Use `MockUtils.Mock<T>()` for an object or dependency that is not being used
  to assemble a class's constructor arguments. This is appropriate for complex
  objects, native classes, third-party libraries, and infrastructure
  dependencies.
- Use `MockUtils.MockArgs(Unit)` to create the object-shaped argument for a
  constructor. It infers the type from the class, so changes to that constructor
  are reflected in the test. The class is only used for type inference; it is
  not instantiated by the helper. The project convention is one object
  argument; additional constructor arguments are ignored.

  ```typescript
  import type { CacheAsideServiceArgs } from '@/infra/cache/aside/service'

  let args: CacheAsideServiceArgs
  let service: CacheAsideService

  beforeEach(() => {
    args = MockUtils.MockArgs(CacheAsideService)
    service = new CacheAsideService(args)
  })
  ```

  `MockArgs` returns runtime deep mocks but exposes the constructor's argument
  types, with top-level `readonly` removed. This lets tests assign either a
  typed mock or a real dependency without casts:

  ```typescript
  import NodeCache from 'node-cache'

  const args = MockUtils.MockArgs(CacheMemoryService)

  args.client = new NodeCache()
  args.logger = MockUtils.Infra.Logger()

  const service = new CacheMemoryService(args)
  ```

  For a constructor with several dependencies, this keeps their contract tied
  to the class instead of manually duplicating the argument shape:

  ```typescript
  import type { IInProcessEventEmitterAdapter } from '@/libs/event-emitter'

  const args = MockUtils.MockArgs(TransactionalOutboxMongoRepository)
  args.event = MockUtils.Mock<IInProcessEventEmitterAdapter>()
  args.repository = createModelMock().repository
  args.logger = MockUtils.Infra.Logger()
  args.config = { maxAttempts: 3 }

  const repository = new TransactionalOutboxMongoRepository(args)
  ```

- Prefer the helper matching the intent: use `MockArgs` to construct the unit
  under test, and `Mock` to create standalone dependencies or nested objects.
  Do not replace every mock indiscriminately; `mockProvider`, `Mock`, and
  infrastructure helpers are still preferable when they express the test more
  clearly.

- `MockUtils.Infra.Logger()` and `MockUtils.Infra.Secret()` provide configured
  deep mocks for `ILoggerAdapter` and `ISecretsAdapter`. These are the only
  infrastructure-specific helpers; use `MockUtils.Mock<T>` or
  `MockUtils.mockProvider(...)` for other ports.

## Schema.mock

Generate values from Zod schemas with `Schema.mock()` in tests of **any
folder**. Generated fields stay tied to the schema instead of requiring a
manually maintained object literal. This is the standard for valid input of
use cases validated by `@ValidateSchema`.

```typescript
const input = Schema.mock(UserCreateSchema).generate()
```

Use `overrides` for values relevant to the scenario. By default, generation
returns a plain object with the schema's fields; it does not have the entity's
prototype methods. Use `factory` when the repository/use case contract returns
an entity instance or the test exercises entity behavior:

```typescript
const password = Schema.mock(UserPasswordEntitySchema).generate({
  overrides: {
    password: PasswordFixture.MASKED.hash
  },
  factory: (data) => new UserPasswordEntity(data)
})
```

For collections of entity fixtures, the same rule applies:

```typescript
const roles = Schema.mock(RoleEntitySchema).generateMany(2, {
  overrides: { permissions: [] },
  factory: (data) => new RoleEntity(data)
})
```

- `generate(options?)` builds one value and `generateMany(count, options?)` a
  list; generation options include `overrides` and `factory`.
- **Always override relations** (`permissions: []`, `roles: []`). Relations
  between schemas are generated randomly; leaving them to the generator makes
  the test pass or fail by chance.
- Use `.clone()` when a test needs an independent copy of a generated entity.
- For a validation-failure test, write the invalid value explicitly; a schema
  generator only produces valid data.
- Generated values do not guarantee every business rule or cross-field
  invariant. Override the fields that drive the scenario.

## Schema evolution and test clarity

Prefer generated values for fields irrelevant to the behavior under test, and
keep significant fields explicit through `overrides`, so the test shows why
that value matters:

```typescript
const order = Schema.mock(OrderCreateSchema).generate({
  overrides: {
    total: 50_000,
    currency: 'USD'
  }
})
```

Do not assert arbitrary Faker values. Assert the contract, or capture the
generated value used as input and assert against it.

See [TestUtils](./utils.md) for assertions and mock-call inspection, and
[Test Standards](./standards.md) for the rules of each test type.
