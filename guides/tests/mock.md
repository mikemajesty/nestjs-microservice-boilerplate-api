# MockUtils, MockInfraUtils and ZodMockSchema

`src/utils/test/mock.ts` provides generated values (`MockUtils`),
infrastructure test doubles (`MockInfraUtils`) and schema-based data
(`ZodMockSchema`). Import them through the project's barrel:

```typescript
import { MockInfraOutput, MockInfraUtils, MockOptions, MockUtils, ZodMockSchema } from '@/utils/test'
```

Do not import `ZodMockSchema` directly from `@mikemajesty/zod-mock-schema` in
tests. The local barrel is the project's stable import surface.

## MockUtils

`MockUtils` provides shared generated values:

| Helper                 | Returns                                                                |
| ---------------------- | ---------------------------------------------------------------------- |
| `UUID()`               | UUID string                                                            |
| `ObjectId()`           | 24-character lowercase hexadecimal Mongo ObjectId                      |
| `Date()` / `ISODate()` | Faker date in the past, as `Date` / ISO string                         |
| `Text(length?)`        | Faker lorem words (default 10)                                         |
| `Number(min?, max?)`   | Faker integer in the inclusive range (default 0–100)                   |
| `Boolean()`            | Faker boolean                                                          |
| `Array(item, length?)` | Array repeating the given item (default length 3)                      |
| `User()`               | `UserRequest` with generated `id` and `sid`, and `test` name/email     |
| `Tracing()`            | `ApiTracingInput` with a no-op tracing object and a generated `User()` |
| `PermissionName()`     | A permission name already normalized by the permission entity schema   |
| `faker`                | The shared Faker instance, for values not covered above                |

```typescript
const id = MockUtils.UUID()
const email = MockUtils.faker.internet.email()
const tracing = MockUtils.Tracing()
```

- Generated values are not fixed constants. If the exact value matters to a
  scenario, use a literal or an override; for deterministic time, use a fixed
  date or freeze `Date.now()` with `TestUtils.spyOn`.
- `Array(item)` repeats the **same reference**; it does not copy objects. Use
  `.map` or generate/clone separate entities when elements must be
  independent.

## MockInfraUtils

`MockInfraUtils` builds test doubles for infrastructure ports. Use them
instead of building and casting partial adapters by hand.

Every helper accepts an optional partial input, `MockInfraInput<Port>`, whose
properties override the defaults, and returns `MockInfraOutput<Port>`
(`jest.Mocked<Port>`), so the test can read `.mock.calls` without casts.

| Helper                    | Port                                                        | Defaults                                                |
| ------------------------- | ----------------------------------------------------------- | ------------------------------------------------------- |
| `Logger(input?)`          | `ILoggerAdapter`                                            | every method silenced, `logger` mocked from `pino-http` |
| `Cache(input?)`           | `ICacheAdapter`                                             | `connect` and `client`                                  |
| `Email(input?)`           | `IEmailAdapter`                                             | `send` resolves                                         |
| `Database(input?)`        | `IDataBaseAdapter`                                          | `getConnection` and `getDatabase`                       |
| `Secret(input?)`          | `ISecretsAdapter`                                           | `ENV` is always `EnvEnum.TEST`                          |
| `Http(input?)`            | `IHttpAdapter`                                              | `request()` returns the input as the `IHttpBuilder`     |
| `Repository<R>(input?)`   | the given repository                                        | none                                                    |
| `Idempotency<I>(input?)`  | `IIdempotencyAdapter` or `IIdempotencyTransactionalAdapter` | none                                                    |
| `DistributedLock(input?)` | `IDistributedLockAdapter`                                   | none                                                    |
| `CacheAside(input?)`      | `ICacheAsideAdapter`                                        | none                                                    |

```typescript
let logger: MockInfraOutput<ILoggerAdapter>
let cache: MockInfraOutput<ICacheAdapter>

beforeEach(() => {
  logger = MockInfraUtils.Logger()
  cache = MockInfraUtils.Cache({ client: { eval: TestUtils.mockResolvedValue<unknown>() } })
})

test('...', async () => {
  cache.get = TestUtils.mockResolvedValue<string | null>(null)
  // ...
  expect(logger.error).toHaveBeenCalledTimes(1)
})
```

- Helpers without defaults only contain the methods passed in the input.
  Calling a method that was not mocked fails with `... is not a function`;
  configure every method the scenario reaches, in the input or in the test.
- Generic helpers take the port as type argument:
  `MockInfraUtils.Repository<IUserRepository>()`,
  `MockInfraUtils.Idempotency<IIdempotencyAdapter>({ acquire: ... })`.
- Values passed in the input are created with `TestUtils`, like any other
  mock.

## ZodMockSchema

Any type inferred from a Zod schema is generated with `ZodMockSchema`, in
tests of **any folder**. Generated fields stay tied to the schema instead of
requiring a manually maintained object literal. This is the standard for valid
input of use cases validated by `@ValidateSchema`.

```typescript
const input = new ZodMockSchema(UserCreateSchema).generate()
```

Use `overrides` for values relevant to the scenario, and `factory` when the
test needs a real class instance with entity behavior:

```typescript
const roles = new ZodMockSchema(RoleEntitySchema).generateMany(2, {
  overrides: {
    permissions: []
  },
  factory: (data) => new RoleEntity(data)
})
```

- `generate(options?)` builds one value and `generateMany(count, options?)` a
  list; `options` is `MockOptions` (`overrides`, `factory`).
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
const order = new ZodMockSchema(OrderCreateSchema).generate({
  overrides: {
    total: 50_000,
    currency: 'USD'
  }
})
```

Do not assert arbitrary Faker values. Assert the contract, or capture the
generated value used as input and assert against it.

See [TestUtils](./utils.md) for typed mocks and validation assertions, and
[Test Standards](./standards.md) for the rules of each test type.
