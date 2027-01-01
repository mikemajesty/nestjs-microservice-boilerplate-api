# Test Standards

These are the canonical conventions for creating tests in this repository.
The [shared rules](#shared-rules) apply to every test; each test type then adds
its own rules.

There are four test types. They differ in **whether they use the Nest
lifecycle**, meaning the suite builds its dependencies with
`await Test.createTestingModule(...)`, and in whether real dependencies run:

| Type                                                                      | Nest lifecycle | Real dependencies             | Typical location                                        |
| ------------------------------------------------------------------------- | -------------- | ----------------------------- | ------------------------------------------------------- |
| [Unit with the Nest lifecycle](#unit-tests-with-the-nest-lifecycle)       | yes            | no, every port is mocked      | `src/core`, `src/modules` use cases                     |
| [Unit without the Nest lifecycle](#unit-tests-without-the-nest-lifecycle) | no             | no, the boundary is mocked    | `src/infra`, `src/libs`, `src/utils`, `src/middlewares` |
| [Integration](#integration-tests)                                         | no, by nature  | yes (Testcontainers, servers) | `src/infra`, `src/libs`                                 |
| [End-to-end](#end-to-end-tests)                                           | yes, always    | yes (Testcontainers + HTTP)   | `src/modules/*/__tests__/controller.spec.ts`            |

Identify the type first; do not add a Nest module, HTTP server or container to
a test that does not need it.

## Shared rules

These apply to every segment.

### File names and location

Tests live in a `__tests__/` folder beside the source and end in `.spec.ts`
(Jest only discovers `.spec.ts` files under `src`). The file name depends on
what is under test:

| Unit under test                                                         | File name                                           | Example                                                          |
| ----------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------- |
| A component that is its own folder (service/adapter in `infra`, `libs`) | **always** `unit.spec.ts` and `integration.spec.ts` | `src/infra/cache/aside/__tests__/unit.spec.ts`                   |
| A standalone source file (`utils`, decorators, middlewares, use cases)  | source file name + `.spec.ts`                       | `single-flight.ts` → `src/utils/__tests__/single-flight.spec.ts` |
| A module controller                                                     | `controller.spec.ts`                                | `src/modules/user/__tests__/controller.spec.ts`                  |

- Use `unit.spec.ts`/`integration.spec.ts` only for a component folder; never
  for a standalone file, which keeps its own name as in `src/core`
  (`user-create.ts` → `user-create.spec.ts`).
- A component folder has at most one `unit.spec.ts` and one
  `integration.spec.ts`; group behaviors with nested `describe` blocks instead
  of extra files.

### Suites

- The root `describe` is **always** `Class.name` of the unit under test, never
  a string literal. For standalone functions, use the function's `name`:

  ```typescript
  describe(UserCreateUsecase.name, () => {})
  describe(UserController.name, () => {})
  describe(ensureTraceFields.name, () => {})
  ```

  Nested `describe` blocks may group behaviors.

- Start the file with `@see` links to the guides of its layer and to this
  guide.
- Use `test(...)` for cases. End-to-end tests use `it(...)` with route names.

### Test names: action + details, result

Name each case as **when `<action and details>`, should `<result>`**:

```typescript
test('when user already exists, should expect an error', ...)
test('when user role not provided, should use user role, then should expect a user updated', ...)
test('when users not found, should expect an empty list', ...)
test('when user created successfully, should expect a user', ...)
```

End-to-end tests use the route-oriented variant described in
[End-to-end tests](#test-names).

### Mocks

- **Mocks are created only through `MockUtils`**: `mockResolvedValue`,
  `mockReturnValue`, `mockRejectedValue`, `mockImplementation` and their `Once`
  variants. Using `jest.fn`, `jest.mock` or any other `jest.*` API to create a
  mock inside a test is **forbidden**; the typed helpers are in `MockUtils`.
  A very specific case may open an exception, and it must be
  justified in the review.
- **The generic type is required**, so the mocked value is checked against the
  contract instead of being inferred from whatever was passed:

  ```typescript
  roleRepository.findIn = MockUtils.mockResolvedValue<RoleEntity[]>(roles)
  repository.findOne = MockUtils.mockResolvedValue<UserEntity>(null)
  ```

- **Mock ports with the appropriate `MockUtils` helper**: use
  `MockUtils.mockProvider(Port, methods?)` for Nest providers and
  `MockUtils.Mock<Port>()` for direct construction. `MockUtils.Infra.Logger()`
  and `MockUtils.Infra.Secret()` provide configured mocks for those adapters.
  Do not build and cast partial adapters by hand. See [MockUtils](./mock.md).
- **Basic values come from `MockUtils` first**: `UUID()`, `ObjectId()`,
  `Date()`, `Text()`, `Number()`, `Boolean()`, `Tracing()`, `User()`. Use
  `MockUtils.faker` only for values `MockUtils` does not provide.
- **Low-level or framework mocks** (globals, Node APIs, environment) belong in
  `test/initialization.ts`, not in individual suites.

### Generated data

- **Any type inferred from a Zod schema is generated with `Schema.mock`**,
  not written by hand. It builds every field automatically; only custom types
  the schema cannot describe need manual values:

  ```typescript
  const roleMock = Schema.mock(RoleEntitySchema)
  const roles = roleMock.generateMany(2, {
    overrides: {
      permissions: []
    },
    factory: (data) => new RoleEntity(data)
  })
  ```

  - `overrides` sets the scenario-defining fields; generated values fill the
    rest. Always override relations (`permissions: []`, `roles: []`) so the
    result does not depend on random generation.
  - `factory` returns real entity instances when behavior depends on entity
    methods. `generateMany` builds collections.
  - Use `.clone()` for independent copies when a test mutates the entity.

- Faker values are not reproducible. Use literals or `overrides` for values
  that drive behavior or assertions, and fixed dates or spies for time.
- `MockUtils.Array(length, factory)` calls the factory for every element; use
  it to create independent objects when the test needs them.
- Keep invalid data intentionally invalid in validation tests.

### Assertions

- Prefer the simplified error form, asserting the exception class:

  ```typescript
  await expect(usecase.execute(input, MockUtils.Tracing())).rejects.toThrow(ApiConflictException)
  ```

- Assert observable behavior and outputs, not implementation details.
- One scenario per test. When a test checks two independent behaviors (two
  methods, two configurations), split it so each name describes one scenario.
  A sequence that belongs to the same scenario (write, then read back) stays
  in one test.
- Prefer exported constants of the source over copied literals (cache key
  prefixes, sentinels, defaults), so a change in the source cannot leave the
  test asserting the old value.
- Prefer `TestUtils.expectToHaveBeenCalledWith` for object or tuple arguments
  when checking them against a mock's signature adds useful type safety. Use
  native Jest matchers for simple primitives or when the assertion depends on
  call order or a specific invocation.
- Use `TestUtils.toMatchObject`, `TestUtils.rejectsToMatchObject`, and
  `TestUtils.objectContaining` when their typed partial shape adds value. Keep
  native Jest matchers when they need asymmetric matchers or the wrapper would
  not improve type safety.
- Use `TestUtils.thirdPartyError(message)` for plain errors that represent a
  database driver, library, or other dependency failure. Use the application's
  exception classes when testing errors created by the application.

### Error operation metadata

Use the class-level `@WithErrorOperation()` on use cases and providers when
their errors should identify the method that failed and do not already carry a
more specific operation. It adds `ClassName.methodName` to thrown or rejected
errors and preserves an existing operation. This improves server-side error
logging without changing the response body.

```typescript
@WithErrorOperation()
export class UserCreateUsecase {
  async execute(input: UserCreateInput): Promise<void> {
    await this.userRepository.create(input)
  }
}
```

Apply the decorator to the class, not to individual methods. **Never apply it
to controllers**: wrapping controller handlers interferes with Nest route
discovery and can cause 404 or route-not-found responses. Put it on the
controller's use case or provider instead. See
[WithErrorOperation](../decorators/with-error-operation.md).

### Property names: `TestUtils.nameOf`

Whenever a test refers to a property by its name as a string, use
`TestUtils.nameOf<T>('field')` instead of the literal. It only accepts
`keyof T`, so renaming or removing a field breaks the test at compile time
instead of silently asserting nothing:

```typescript
// Zod issue paths
path: TestUtils.nameOf<UserCreateInput>('email')

// response bodies
expect(response.body).toHaveProperty(TestUtils.nameOf<UserCreateOutput>('id'))
expect(errorResponse.body).toHaveProperty(TestUtils.nameOf<BaseException>('message'))
```

Pick the type that owns the field: the use-case input for validation paths,
the use-case output (or the controller's return type) for responses, and
`BaseException` for error fields. A string literal is acceptable only when no
TypeScript type describes the field.

### Coverage

Every branch of the unit under test has a test: **100% coverage** is the
target. Cover validation, each dependency result that changes the flow
(found, not found, error), business edge cases and success.

### Running

Run unit tests with `npm run test:unit`, integration tests with
`npm run test:integration`, or E2E tests with `npm run test:e2e`. The
integration and E2E commands check that Docker is running before starting Jest.

## Unit tests with the Nest lifecycle

Used for use cases in `src/core` and `src/modules`, and wherever the unit is
wired through Nest DI. Dependencies are mocked; nothing real is started.

### Location

- `src/core/{domain}/use-cases/__tests__/`, with the file named after the
  source plus `.spec.ts`: `user-create.ts` → `user-create.spec.ts`.

### Setup

Build a fresh module in `beforeEach`. Register every port with
`MockUtils.mockProvider(Port)`, register the unit through `useFactory` with its
dependencies in `inject`, and read the unit and the mocks back from the
compiled module:

```typescript
describe(UserCreateUsecase.name, () => {
  let usecase: IUserCreate
  let repository: IUserRepository
  let roleRepository: IRoleRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        MockUtils.mockProvider(IUserRepository),
        MockUtils.mockProvider(IRoleRepository),
        MockUtils.mockProvider(IInProcessEventEmitterAdapter, {
          emit: MockUtils.mockReturnValue<InProcessEventEmitterOutput>()
        }),
        {
          provide: IUserCreate,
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
      ]
    }).compile()

    usecase = app.get(IUserCreate)
    repository = app.get(IUserRepository)
    roleRepository = app.get(IRoleRepository)
  })
})
```

- Pass a default mock to `mockProvider` only when every test needs it (e.g.
  `emit` above); otherwise configure return values inside each test.
- Use a real application module only when the module wiring itself is under
  test.

### Input validation comes first

When the method under test is decorated with `@ValidateSchema(Schema)`, the
**first test** of the suite validates the input. If the scenario passes an
empty input to check every required field, use `toMatchEmptyInputIssues` with
the schema rather than maintaining a manual issue list:

```typescript
test('when no input is specified, should expect an error', async () => {
  await TestUtils.expectZodError(
    () => usecase.execute({} as UserCreateInput, MockUtils.Tracing()),
    (issues) => {
      expect(issues).toMatchEmptyInputIssues(UserCreateSchema)
    }
  )
})
```

- When the decorator receives multiple schemas, it validates the corresponding
  method arguments independently and collects issues from both. Pass an invalid
  value for each argument and pass each schema to the matcher:

  ```typescript
  await TestUtils.expectZodError(
    () => usecase.execute({} as UpdateInput, {} as UpdateParamsInput),
    (issues) => {
      expect(issues).toMatchEmptyInputIssues(UpdateSchema, UpdateParamsSchema)
    }
  )
  ```

- Keep manual `issues` assertions when a test needs exact messages, paths, or
  only a subset of validation errors. The matcher is for the case where the
  whole empty-input schema is the contract under test.
- Valid inputs for the remaining tests are generated from the same schema:

  ```typescript
  const input = Schema.mock(UserCreateSchema).generate()
  ```

### Scenarios

Configure each dependency inside the test that needs it, so the test reads as
the scenario it describes:

```typescript
test('when user already exists, should expect an error', async () => {
  roleRepository.findIn = MockUtils.mockResolvedValue<RoleEntity[]>(roles)
  repository.findOne = MockUtils.mockResolvedValue<UserEntity>(user.clone())

  await expect(usecase.execute(input, MockUtils.Tracing())).rejects.toThrow(ApiConflictException)
})

test('when user created successfully, should expect a user', async () => {
  roleRepository.findIn = MockUtils.mockResolvedValue<RoleEntity[]>(roles)
  repository.findOne = MockUtils.mockResolvedValue<UserEntity>(null)
  const createOutput = { created: true, id: MockUtils.UUID() }
  repository.create = MockUtils.mockResolvedValue<CreatedModel>(createOutput)

  await expect(usecase.execute(input, MockUtils.Tracing())).resolves.toEqual(createOutput)
})
```

See also [Core use-case tests](../core/test.md).

## Unit tests without the Nest lifecycle

Used for components and files that do not need Nest DI: infrastructure
services, libs, utilities, decorators, interceptors. The unit is instantiated
directly and only its boundary is mocked; nothing real is started.

### Location

- Component folder: `src/{infra|libs}/{area}/__tests__/unit.spec.ts`.
- Standalone file: `src/utils/__tests__/{file}.spec.ts`,
  `src/utils/decorators/__tests__/{file}.spec.ts`,
  `src/middlewares/**/__tests__/{file}.spec.ts`.

### Setup

Create the mocks and the unit in `beforeEach`, so every test starts from fresh
mocks. Restore spies in `afterEach`:

```typescript
describe(CacheAsideService.name, () => {
  const key = 'role:id:1'
  const ttlSeconds = 60
  const redisError = new ApiServiceUnavailableException({ message: 'Redis unavailable' })

  let args: CacheAsideServiceArgs
  let service: CacheAsideService

  beforeEach(() => {
    args = MockUtils.MockArgs(CacheAsideService)
    service = new CacheAsideService(args)
  })
})
```

- `MockUtils.MockArgs(Unit)` creates deep-mocked constructor arguments for
  direct construction. Use `MockUtils.Mock<Port>()` for individual ports or
  `MockUtils.Infra.Logger()` / `MockUtils.Infra.Secret()` when their configured
  defaults are useful.
- Type constructor arguments with the `{ClassName}Args` type declared beside
  the class, and use `MockUtils.MockArgs(ClassName)` to create them. Reserve
  `MockUtils.Mock<T>()` for standalone objects and dependencies, not for
  assembling the unit's constructor arguments.
- When a test constructs the same repository or service repeatedly, use a
  small local `createRepository(args: RepositoryArgs)`-style factory as the
  single construction point. Accept the typed args, and provide defaults only
  when they make individual scenarios clearer. Do not add a factory for a
  simple one-off construction:

  ```typescript
  const createCacheAsideService = (args: CacheAsideServiceArgs) => new CacheAsideService(args)

  beforeEach(() => {
    args = MockUtils.MockArgs(CacheAsideService)
    service = createCacheAsideService(args)
  })
  ```
- Values shared by many tests (keys, TTLs, error instances) are constants at
  `describe` level.
- A setup repeated in several tests becomes a small local helper, with a short
  comment saying why it exists:

  ```typescript
  const keepTtl = () => MockUtils.spyOn(JitterUtils, 'applyTtl').mockImplementation((ttl) => ttl)
  ```

### Scenarios

Configure each mock inside the test that needs it, as in the
[unit tests with the Nest lifecycle](#scenarios):

```typescript
test('when a cache read fails, should load and store the value', async () => {
  const loader = MockUtils.mockResolvedValue<typeof loaded>(loaded)
  args.cache.get = MockUtils.mockRejectedValue<string | null>(redisError)
  args.cache.multiExec = MockUtils.mockResolvedValue<void>()

  await expect(service.readThrough(key, loader, { ttlSeconds })).resolves.toEqual(loaded)

  expect(loader).toHaveBeenCalledTimes(1)
  expect(args.logger.error).toHaveBeenCalledTimes(1)
})
```

- Callbacks the unit receives (loaders, operations, handlers) are
  `MockUtils` mocks too; assert them with `toHaveBeenCalledTimes` /
  `toHaveBeenCalledWith` instead of hand-made counters.
- Sequences of results use the `Once` variants:
  `MockUtils.mockResolvedValueOnce<T>(first).mockResolvedValueOnce(second)`.
- When the method has `@ValidateSchema`, the first test validates the input,
  exactly as in [Input validation comes first](#input-validation-comes-first).

### By kind of unit

- **Pure utilities**: call them directly.
- **Decorators**: apply them to a small local class inside the test and assert
  the behavior of the decorated method.
- **Interceptors and guards**: build a minimal typed `ExecutionContext` and
  `CallHandler`; mock collaborators such as `Reflector` with `MockUtils`.
- **Time**: freeze it with `MockUtils.spyOn(Date, 'now')`, in `beforeEach`
  when every test needs it.
- **Concurrency**: control promises by hand (resolve/reject when the test
  decides) instead of waiting with `setTimeout`.

### Coverage

The unit test alone reaches 100% of the unit, without relying on the
integration test. Branches that only happen on infrastructure failure are
covered here, with mocks.

## Integration tests

Used for components whose behavior depends on a real dependency: Redis,
PostgreSQL, MongoDB, an HTTP server. They do not use the Nest lifecycle by
nature; the component is built directly over the real dependency.

### Location

- Always `src/{infra|libs}/{area}/__tests__/integration.spec.ts`, beside the
  `unit.spec.ts` of the same component.

### Setup

Start the dependency once per suite, clean its state after each test and
release it at the end:

```typescript
describe(CacheAsideService.name, () => {
  const ttlSeconds = 60
  const redisContainer = new TestRedisContainer()

  let cache: ICacheAdapter
  let service: CacheAsideService

  const redis = () => redisContainer.getClient()

  beforeAll(async () => {
    await redisContainer.start()
    cache = redisContainer.getCache()
    service = new CacheAsideService({ logger: MockUtils.Infra.Logger(), cache })
  })

  afterEach(async () => {
    await redis().flushdb()
  })

  afterAll(async () => {
    await redisContainer.close()
  })
})
```

- Use the [Testcontainers](./containers.md) wrappers (`start()`, then
  `getCache()`, `getClient()`, `getConnection()`, `getDataSource()`). An HTTP
  client uses a local scripted server started in `beforeAll` and reset between
  tests.
- Only the dependency under test is real. Ports not under test, such as the
  logger, still use `MockUtils` mocks.
- Clean only the state the suite owns (`flushdb()` on its own container,
  `deleteMany({})` on its own collection). Never flush a shared service.

### Scenarios

- Assert the real side effect through the raw client, not only the return
  value:

  ```typescript
  await expect(service.readThrough(key, () => loaded, { ttlSeconds })).resolves.toEqual(loaded)

  expect(await redis().get(key)).toBe(JSON.stringify(loaded))
  ```

- Seed preconditions directly through the raw client (`mset`, `model.create`)
  so the test controls exactly what is stored.
- Callbacks passed to the component are `MockUtils` mocks, asserted with
  `toHaveBeenCalledTimes`/`toHaveBeenCalledWith`.
- For concurrency, use a loader the test resolves by hand, exposing a
  `started` promise, instead of sleeping.
- Real waiting (`setTimeout`) is allowed only when the behavior is real time,
  such as a TTL expiring in Redis; comment it.
- A timer used to fail fast instead of hanging must be cleared, so the suite
  leaves no open handles.
- Do not repeat unit scenarios that never reach the dependency (e.g. an empty
  input that returns before calling Redis); they belong to `unit.spec.ts`.

### Running

Check new integration suites with `--detectOpenHandles`; they must close every
container, client and timer they open.

## End-to-end tests

Used for controllers in `src/modules/{domain}/__tests__/controller.spec.ts`.
The Nest lifecycle is **required**: the real module runs over real PostgreSQL
and Redis (Testcontainers), and requests go through Supertest. Use
`AuthTestContext` for the shared guards, auth setup, and fixture lifecycle.

### Setup

```typescript
import { type AuthTestApp, AuthTestContext } from '@/utils/test/e2e'

describe(UserController.name, () => {
  let context: AuthTestApp
  const auth = new AuthTestContext()

  beforeAll(async () => {
    await auth.start()
    context = await auth.createApp({ imports: [UserModule] })
  })

  beforeEach(async () => auth.up(context.module))
  afterEach(async () => auth.down())

  afterAll(async () => {
    await context.app.close()
    await auth.close()
  })

  it('/GET /users should list users', async () => {
    await context.request.authenticated('get', '/users').expect(200)
  })
})
```

- `AuthTestContext` adds the guards and PostgreSQL test module and applies the
  standard token, session, and Redis setup. Do not duplicate those providers or
  fixtures in each module test.
- Create the context and any additional test-owned containers at `describe`
  level, start them in `beforeAll`, and compile the app once per suite.
- Use `configure` for test-specific provider changes and
  `excludeDefaultOverrides` when a test needs an original auth/cache provider.
  See [Authenticated E2E tests](./auth.md) for examples.
- Read other providers through `context.module.get(...)`.

### Data: fixtures

Entities persisted for more than one module come from **fixtures**, seeded in
`beforeEach` and removed in `afterEach`, so every test starts from the same
state. Their structure and lifecycle are in [Database fixtures](./fixtures.md).

### Cleanup

```typescript
beforeEach(async () => auth.up(context.module))

afterEach(async () => {
  await auth.down()
})

afterAll(async () => {
  await context.app.close()
  await auth.close()
})
```

Seed shared fixtures before each test and call `auth.down()` afterwards. Close
the app before the containers. The context closes its own PostgreSQL/Redis
containers; close any additional containers owned by the test separately.

### Test names

Name cases by route, then details and result: `` `/VERB /path <details>` ``.

```typescript
it(`/GET /v1/users/:id`, ...)
it(`/GET /v1/users/:id not found`, ...)
it(`/POST /v1/users with missing fields`, ...)
it(`/POST /v1/users with an ended session (logout) should return 401`, ...)
```

### Requests and assertions

- Use `context.request.authenticated(method, path)` for protected routes and
  `context.request.public(method, path)` for public routes or requests expected
  to fail authentication. This makes the intended auth behavior explicit.
- Assert error statuses through the exception class, not a literal:

  ```typescript
  .expect(ApiNotFoundException.STATUS)
  ```

- Assert response fields with `nameOf` and the use-case output type (or the
  controller's return type when there is no use case); use `BaseException`
  for error fields:

  ```typescript
  expect(response.body).toHaveProperty(TestUtils.nameOf<UserGetByIdOutput>('id'), user.id)
  expect(errorResponse.body).toHaveProperty(TestUtils.nameOf<BaseException>('message'))
  ```

- Build valid payloads with `Schema.mock()` from the input schema, overriding
  values that must match seeded data.

See also [Module controller tests](../modules/test.md) and
[Testcontainers](./containers.md).

## Related

- [Database fixtures](./fixtures.md)
- [Core use-case tests](../core/test.md)
- [Module controller tests](../modules/test.md)
- [TestUtils](./utils.md)
- [MockUtils and Schema.mock](./mock.md)
- [Testcontainers](./containers.md)
