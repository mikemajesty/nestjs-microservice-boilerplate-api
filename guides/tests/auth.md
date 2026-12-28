# Authenticated E2E tests

`AuthTestContext` gives an e2e test a running application with a logged-in user, so protected routes can be tested without repeating the setup in every file.

## Why

A protected route needs more than the module under test: guards, a token, a session, a user with a role and permissions, Postgres and Redis. Writing that by hand means dozens of identical lines per test file, and every change in authentication has to be repeated in all of them.

With the helper, a test declares only what is specific to it.

## Quick start

```ts
import request from 'supertest'

import { PermissionModule } from '../module'
import { AuthTestContext, type AuthTestApp, TestEnd2EndUtils } from '@/utils/test/e2e'

describe('PermissionController', () => {
  let context: AuthTestApp
  const auth = new AuthTestContext()

  beforeAll(async () => {
    await auth.start()
    context = await auth.createApp([PermissionModule])
  })

  beforeEach(() => auth.up(context.module))

  afterEach(() => auth.down())

  afterAll(async () => {
    await context?.app?.close()
    await auth.close()
  })

  it('/GET /permissions should list permissions', async () => {
    await request(context.app.getHttpServer())
      .get('/permissions')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
  })
})
```

`createApp` requires at least one module. If the module needs another container, see [Extra containers and overrides](#extra-containers-and-overrides).

## What is real and what is replaced

| Part                                 | In the test                                     |
| ------------------------------------ | ----------------------------------------------- |
| Guards and permission check          | real                                            |
| User, role and permission            | real records in Postgres, created from fixtures |
| Cache                                | real Redis container                            |
| Token verification (`ITokenAdapter`) | replaced: always returns the fixture user       |
| Session (`ISessionAdapter`)          | replaced by `TestEnd2EndUtils.sessionMock()`    |

Because token and session are replaced, these tests prove **authorization** (who can access what), not token signing, expiration or session revocation. Test those separately.

## Lifecycle

| Method                          | When                            | What it does                                 |
| ------------------------------- | ------------------------------- | -------------------------------------------- |
| `start()`                       | `beforeAll`, first              | starts Postgres and Redis                    |
| `createApp(imports, override?)` | `beforeAll`                     | builds the app and returns `{ app, module }` |
| `up(module)`                    | `beforeEach`                    | inserts permissions, roles and the user      |
| `down()`                        | `afterEach`                     | removes them and flushes the test Redis      |
| `close()`                       | `afterAll`, after `app.close()` | stops the containers                         |

Pass methods inside arrow functions (`() => auth.down()`), otherwise `this` is lost.

## Extra containers and overrides

Containers that authentication does not need belong to the test. Use the second argument of `createApp` to override providers. It runs after the helper's own overrides, so it wins.

```ts
const mongoContainer = new TestMongoContainer()

beforeAll(async () => {
  await Promise.all([auth.start(), mongoContainer.start()])

  context = await auth.createApp([CatModule], (builder) =>
    builder
      .overrideProvider(ICatRepository)
      .useValue(new CatRepository({ repository: new Cat().repository(mongoContainer.getConnection()) }))
  )
})

afterAll(async () => {
  await context?.app?.close()
  await mongoContainer.close()
  await auth.close()
})
```

The containers and fixtures of the context are available as `auth.containers` and `auth.fixtures`, for example `auth.fixtures.user.entity`.

### Accessing providers

`createApp()` returns both the NestJS application and its compiled `TestingModule`, allowing tests to access any registered provider directly.

You can use `module.get()` to retrieve repositories, services, or other providers.

```typescript
const { app, module } = await context.createApp([AppModule])

await context.up(module)

// Access authentication repositories
const permissionRepository = module.get(IPermissionRepository)
const roleRepository = module.get(IRoleRepository)
const userRepository = module.get(IUserRepository)

// Access other application providers
const someService = module.get(SomeService)
```

This is particularly useful when tests need to inspect or manipulate application state directly, without going through HTTP requests.

The `app` instance remains available for HTTP requests, while `module` provides access to the NestJS dependency injection container.

## Testing access rules

The logged-in user only reaches routes whose permission is granted by the fixture role. When you protect a route with a new permission, add it to the fixtures, or the test receives `403`.

A request without the authorization header should be rejected:

```ts
await request(context.app.getHttpServer()).get('/permissions').expect(401)
```

## Troubleshooting

| Symptom                       | Likely cause                                                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------------- |
| `401` with the header         | an override replaced the token or session provider, or the route uses another authentication method |
| `403`                         | the fixture role lacks the route permission                                                         |
| `404`                         | the module under test was not passed to `createApp`                                                 |
| Connection error during setup | `createApp` was called before `start()` finished                                                    |
| Test hangs at the end         | a container started by the test was not closed                                                      |

## Public routes

Routes without a guard need no header. Keep them that way in the test: sending the header would hide a route that was protected by mistake.
