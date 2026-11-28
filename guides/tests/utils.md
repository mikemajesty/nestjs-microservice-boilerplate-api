# TestUtils

`TestUtils` (`src/utils/test/utils.ts`) is the project's shared Jest helper.
Every mock in a test is created through it; using `jest.*` directly to create
mocks is not allowed (see [Test Standards](./standards.md#mocks)). Import it
from `@/utils/test`, which also exports `MockUtils`, `MockInfraUtils` and
`ZodMockSchema`.

## Typed mocks

Always pass the generic type: it is the contract the mocked value is checked
against.

```typescript
import { ApiUnauthorizedException } from '@/utils/exception'
import { TestUtils } from '@/utils/test'

const find = TestUtils.mockResolvedValue<UserEntity>(null)
const create = TestUtils.mockResolvedValue<CreatedModel>({ created: true, id: MockUtils.UUID() })
const verify = TestUtils.mockRejectedValue<UserRequest>(new ApiUnauthorizedException({ message: 'invalidToken' }))
const emit = TestUtils.mockReturnValue<EmitEventOutput>()
```

| Helper                                                            | Creates                                                         |
| ----------------------------------------------------------------- | --------------------------------------------------------------- |
| `mockResolvedValue<T>(value?)`                                    | async mock that always resolves `value`                         |
| `mockResolvedValueOnce<T>(value?)`                                | async mock that resolves `value` on the next call only          |
| `mockRejectedValue<T>(error)` / `mockRejectedValueOnce<T>(error)` | async mock that rejects with an `Error` or `BaseException`      |
| `mockReturnValue<T>(value?)`                                      | sync mock that returns `value`                                  |
| `mockImplementation<T>(fn?)`                                      | mock running a scenario-specific implementation                 |
| `mock<T>()`                                                       | bare mock function, for a callback whose result does not matter |
| `spyOn(object, method)`                                           | spy on an existing method (`jest.SpyInstance`)                  |

- The value helpers accept a partial value, so only the fields the scenario
  reads need to be set.
- Chain the `Once` variants for a sequence of results:

  ```typescript
  const loader = TestUtils.mockRejectedValueOnce<CachedRole>(databaseError).mockResolvedValueOnce(loaded)
  ```

- Prefer the value helpers; use `mockImplementation` only when the result
  depends on the arguments or on timing.
- Spies keep the original method until configured:
  `TestUtils.spyOn(Date, 'now').mockReturnValue(now)`.

## Nest providers

`mockProvider(Token, methods?)` creates a Nest provider whose value is a typed
partial mock of the port. Use it in `Test.createTestingModule`, retrieve the
mocks from the compiled module, and configure them in each test:

```typescript
providers: [
  TestUtils.mockProvider(IUserRepository),
  TestUtils.mockProvider(IEventAdapter, {
    emit: TestUtils.mockReturnValue<EmitEventOutput>()
  })
]
```

Pass `methods` only for defaults every test needs.

## Resetting mocks

- `restoreMocks()` restores every spy to its original method. Call it in
  `afterEach` whenever the suite uses `spyOn`.
- `clearMocks()` clears recorded calls but keeps implementations. It is only
  needed when mocks are shared across tests; prefer recreating mocks in
  `beforeEach`, which makes it unnecessary.

## Errors

| Helper                     | Use                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| `thirdPartyError(message)` | a plain `Error`, like one thrown by a driver or library, for code that maps foreign errors |
| `assertionError(message)`  | an `AssertionError`, for failures raised by the test itself (e.g. a fail-fast timer)       |
| `fail(message)`            | throws an `AssertionError`; for code paths a test must never reach                         |

```typescript
const cause = TestUtils.thirdPartyError('connection failed')
setTimeout(() => reject(TestUtils.assertionError('Redis PING was not observed')), 1_000)
```

## Property names

`nameOf<T>(name)` returns a property key checked against `keyof T`. Use it
wherever a test refers to a property by name, so renaming the field breaks the
test at compile time:

```typescript
expect(response.body).toHaveProperty(TestUtils.nameOf<UserCreateOutput>('id'))
```

## Schema validation

`expectZodError(callback, assertion)` awaits the callback and requires it to
throw a validation error: either a `ZodException` or the
`ApiBadRequestException` raised by `@ValidateSchema`, whose
`parameters.details` carries the Zod issues. It maps each issue to
`{ message, path }`, using the first path segment, and passes them to the
assertion:

```typescript
await TestUtils.expectZodError(
  () => usecase.execute({} as UserCreateInput, MockUtils.Tracing()),
  (issues: ZodExceptionIssue[]) => {
    expect(issues).toEqual([
      {
        message: 'Invalid input: expected string, received undefined',
        path: TestUtils.nameOf<UserCreateInput>('email')
      }
    ])
  }
)
```

- A callback that does not throw fails the test.
- Any other error is rethrown, never treated as a validation success.

For payloads based on Zod schemas, use `ZodMockSchema`; see
[MockUtils, MockInfraUtils and ZodMockSchema](./mock.md).

## Scope

`TestUtils` holds reusable mocking and assertion mechanics, not domain data.
Shared values (UUIDs, tracing, Faker) live in `MockUtils`, infrastructure
doubles in `MockInfraUtils`, persisted e2e data in
[fixtures](./fixtures.md), and one-off scenario data in the test itself.
