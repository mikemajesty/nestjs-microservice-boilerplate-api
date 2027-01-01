# TestUtils

`TestUtils` (`src/utils/test/utils.ts`) provides typed assertions, mock-call
inspection and validation-error assertions. Import it from `@/utils/test`:

```typescript
import { MockUtils, TestUtils } from '@/utils/test'
```

Create mocks with `MockUtils`, not `TestUtils` or direct `jest.*` calls. See
[MockUtils](./mock.md) for mock functions, providers, deep mocks, generated
values and schema-based data.

## Mock-call assertions

| Helper                                    | Use                                                                                  |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| `expectToHaveBeenCalledWith(mock, …)`     | Deep partial matching of plain-object call arguments, with types from the mock      |
| `getMockCalls(mock, method)`              | Read a method's call arguments by order and check its call count                    |
| `toMatchObject(actual, expected)`         | Typed partial object assertion                                                      |
| `rejectsToMatchObject(promise, expected)` | Typed partial assertion on a rejected value                                         |
| `objectContaining<T>(expected)`           | Typed `expect.objectContaining` matcher for nested/asymmetric assertions            |

```typescript
TestUtils.expectToHaveBeenCalledWith(loader, [key])
expect(TestUtils.getMockCalls(repository, 'findOne').first().params(0)).toEqual({ id })
TestUtils.toMatchObject(actual, { id })

await TestUtils.rejectsToMatchObject(usecase.execute(input), {
  operation: `${GetUserUsecase.name}.execute`
})

type LogEntry = { message: string; metadata: { operation: string; requestId: string } }
const expectedMetadata = TestUtils.objectContaining<LogEntry['metadata']>({
  operation: `${UserService.name}.findById`
})
expect(logger.warn).toHaveBeenCalledWith(
  TestUtils.objectContaining<LogEntry>({
    metadata: expectedMetadata
  })
)
```

`expectToHaveBeenCalledWith` recursively allows partial plain objects while
checking the arguments against the mock's parameter types. Arrays and primitive
values keep Jest's normal matching behavior. Use it when the expected object
shape is partial and should stay tied to the function contract. For primitives,
exact arrays, call order, or a specific invocation, prefer Jest's native
`toHaveBeenCalledWith`, `toHaveBeenNthCalledWith`, or `toHaveBeenLastCalledWith`.

Use `toMatchObject` or `rejectsToMatchObject` for typed partial shapes on a
value or rejection. Keep native `.toThrow(SomeException)` when the important
contract is the exception class, or use `objectContaining` when a typed partial
object must be nested inside another Jest matcher. These wrappers are not
intended to replace native matchers when the native matcher expresses the
assertion more clearly.

## Errors

| Helper                     | Use                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| `thirdPartyError(message)` | Plain `Error` from a driver/library, for testing foreign-error mapping                     |
| `assertionError(message)`  | `AssertionError` for failures raised by the test itself (e.g. a fail-fast timer)             |
| `fail(message)`            | Throws an `AssertionError`; for code paths a test must never reach                         |

```typescript
const cause = TestUtils.thirdPartyError('connection failed')
setTimeout(() => reject(TestUtils.assertionError('Redis PING was not observed')), 1_000)
```

Use `thirdPartyError` only for an error originating outside the application,
such as a database driver or library error that the code under test maps into
an application exception. Construct application exceptions directly when
testing application error behavior.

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
`metadata.details` carries the Zod issues. It maps each issue to
`{ message, path }`, using the first path segment, and passes them to the
assertion:

```typescript
await TestUtils.expectZodError(
  () => usecase.execute({} as UserCreateInput, MockUtils.Tracing()),
  (issues) => {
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
- If `@ValidateSchema` validates multiple arguments, pass invalid values for
  each argument and assert each schema's issues separately by their typed
  paths.

When the test passes an empty input and its intent is to validate every
required field, use the `toMatchEmptyInputIssues` matcher with the schema
instead of maintaining a list of field paths manually:

```typescript
await TestUtils.expectZodError(
  () => usecase.execute({} as UserCreateInput, MockUtils.Tracing()),
  (issues) => {
    expect(issues).toMatchEmptyInputIssues(UserCreateSchema)
  }
)
```

For methods validating multiple arguments, pass each corresponding schema:

```typescript
expect(issues).toMatchEmptyInputIssues(UpdateSchema, UpdateParamsSchema)
```

Keep a manual `issues` assertion when the scenario checks specific messages,
paths, or only a subset of validation errors. For schema-based valid payloads,
use `Schema.mock()`; see [MockUtils](./mock.md).

## Scope

`TestUtils` holds reusable assertion and inspection mechanics, not mock
creation or domain data. `MockUtils` creates test doubles and shared generated
values; persisted end-to-end data belongs in [fixtures](./fixtures.md), and
one-off scenario data belongs in the test itself.
