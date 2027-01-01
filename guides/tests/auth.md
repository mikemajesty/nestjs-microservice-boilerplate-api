# Authenticated E2E tests

`AuthTestContext` builds a Nest application with the guards, PostgreSQL, Redis,
and shared user/role/permission fixtures needed by authenticated controller
tests. It also provides separate request helpers for protected and public
routes.

## Quick start

```typescript
import { PermissionModule } from '../module'
import { PermissionController } from '../controller'
import { type AuthTestApp, AuthTestContext } from '@/utils/test/e2e'

describe(PermissionController.name, () => {
  let context: AuthTestApp
  const auth = new AuthTestContext()

  beforeAll(async () => {
    await auth.start()
    context = await auth.createApp({ imports: [PermissionModule] })
  })

  beforeEach(async () => {
    await auth.up(context.module)
  })

  afterEach(async () => {
    await auth.down()
  })

  afterAll(async () => {
    await context.app.close()
    await auth.close()
  })

  it('/GET /permissions should list permissions', async () => {
    await context.request.authenticated('get', '/permissions').expect(200)
  })
})
```

`createApp` requires a non-empty `imports` array. The helper adds
`GuardsModule` and its PostgreSQL test module automatically.

## What is real and what is replaced

| Part | In the test |
| --- | --- |
| Guards and permission checks | Real |
| User, role, and permission records | Real PostgreSQL records from fixtures |
| Cache | Real Redis container |
| Token verification (`ITokenAdapter`) | Overridden to return the fixture user |
| Session (`ISessionAdapter`) | Overridden with a test session adapter |

This default setup tests authorization behavior, not token signing, expiration,
or real session revocation. Test those flows with the original provider or a
specific override.

## Lifecycle

| Method | When | What it does |
| --- | --- | --- |
| `start()` | `beforeAll`, before `createApp` | Starts the context-owned PostgreSQL and Redis containers |
| `createApp({ imports, configure?, excludeDefaultOverrides? })` | `beforeAll` | Compiles the Nest testing module, starts the app, and returns `{ app, module, request }` |
| `up(module)` | `beforeEach` | Seeds the shared permissions, roles, and user |
| `down()` | `afterEach` | Removes fixture records and flushes the context Redis |
| `close()` | `afterAll`, after closing the app | Stops the context-owned containers |

`createApp` also removes stale shared fixture records before returning. Call
`up` and `down` through the context for each test so state does not leak between
cases.

## Requests

- Use `context.request.authenticated(method, path)` for protected routes. It
  applies the helper's authorization header.
- Use `context.request.public(method, path)` for public routes and requests
  expected to fail authentication. Do not send an auth header in those tests.
- Both helpers return a Supertest request, so `.send()`, `.set()`, and
  `.expect()` can be chained. A request can replace the default authorization
  header with `.set('Authorization', ...)` when a test uses a real token.

## Custom providers and real token/session flows

Use `configure` to override additional providers. The callback runs after the
context's defaults, so an override supplied there takes precedence. Use
`excludeDefaultOverrides` when a test needs the original implementation of a
provider; the supported tokens are `ITokenAdapter`, `ISessionAdapter`, and
`ICacheAdapter`.

```typescript
context = await auth.createApp({
  imports: [LoginModule, SessionLibModule],
  configure: (builder) => builder.overrideProvider(ITokenAdapter).useClass(TokenService),
  excludeDefaultOverrides: [ITokenAdapter, ISessionAdapter]
})
```

For example, login and logout tests can exclude token/session defaults to
exercise real token signing and session behavior while still using the shared
database fixtures and Redis container.

## Additional containers

Containers not owned by the auth context, such as MongoDB for a Mongo-backed
controller, remain the test's responsibility. Start and close them separately,
and override the controller's repository through `configure`:

```typescript
const auth = new AuthTestContext()
const mongoContainer = new TestMongoContainer()

beforeAll(async () => {
  await Promise.all([auth.start(), mongoContainer.start()])

  context = await auth.createApp({
    imports: [CatModule],
    configure: (builder) =>
      builder
        .overrideProvider(ICatRepository)
        .useValue(new CatRepository({ repository: new CatMongo().repository(mongoContainer.getConnection()) }))
  })
})

afterAll(async () => {
  await context.app.close()
  await mongoContainer.close()
  await auth.close()
})
```

The context exposes `auth.containers` and `auth.fixtures`, including fixture
entities used to arrange scenarios. Retrieve other providers from
`context.module.get(...)`.

## Connection names

The context uses the primary PostgreSQL connection by default. Pass a custom
connection name to `new AuthTestContext({ connection: { postgres: name } })`
when the module under test uses another configured connection.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `401` with `authenticated(...)` | A provider override replaced token/session behavior, or the route uses another authentication flow |
| `403` | The fixture role does not have the permission required by the route |
| `404` | The tested module is missing from `createApp({ imports: [...] })` |
| Connection error during setup | `createApp` ran before `auth.start()` completed |
| Test hangs at the end | The app, a context-owned container, or an additional test-owned container was not closed |

See [Test Standards](./standards.md), [Database fixtures](./fixtures.md), and
[Testcontainers](./containers.md).
