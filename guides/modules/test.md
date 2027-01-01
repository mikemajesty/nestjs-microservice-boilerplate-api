# Module Controller Tests

Module controller tests exercise the HTTP boundary through a real Nest
application and the module wiring. They are integration/end-to-end tests, not
isolated controller unit tests.

## Location and suite

- Keep tests in `src/modules/{domain}/__tests__/controller.spec.ts`.
- Keep HTTP and end-to-end coverage in this file; do not use
  `controller.e2e.spec.ts`.
- Use `describe(Controller.name, ...)` and route-oriented case names, such as
  `it('/GET /users/:id not found', ...)`.
- Add file-level `@see` references to this guide and
  [Test Standards](../tests/standards.md). Add
  [Testcontainers](../tests/containers.md) when the suite uses containers.

See [Test Standards](../tests/standards.md) for shared conventions, response
assertions, and `TestUtils.nameOf` usage.

## VS Code snippet

The [controller-test snippet](../../.vscode/controller-test.code-snippets)
scaffolds the authenticated E2E setup. In
`src/modules/{domain}/__tests__/controller.spec.ts`, type `teste2e` and press
Tab. It adds the `AuthTestContext` lifecycle and a starter request that checks
the unauthenticated response. Replace its route placeholders and add the
authenticated scenarios required by the module. See
[Authenticated E2E tests](../tests/auth.md) for the setup and behavior.

## Nest application and infrastructure

Use `AuthTestContext` for the shared guards, PostgreSQL/Redis containers, and
authentication setup. It adds the common auth fixtures and returns the
compiled module, running application, and authenticated/public request helpers.
See [Authenticated E2E tests](../tests/auth.md) for the setup and lifecycle.

Use `configure` for a test-specific provider override, such as connecting a
Mongo-backed repository to a test-owned Mongo container. Keep the remaining
module providers and guards real. The auth context owns its PostgreSQL and
Redis containers; start and stop any additional container separately. Follow
[Testcontainer lifecycle and cleanup guidance](../tests/containers.md).

## Database fixtures

Use the shared fixture classes in `src/utils/test/e2e/fixtures/` for database
records. `AuthTestContext.up(module)` and `.down()` manage the common user,
role, and permission fixtures around each test. Keep additional fixture setup
scoped to the records needed by each scenario; follow
[Test Standards](../tests/standards.md) for isolation and
[Testcontainers](../tests/containers.md) for resource cleanup.

## Requests and payloads

Use `context.request.authenticated(method, path)` for protected routes and
`context.request.public(method, path)` for public routes or requests expected
to fail authentication. Generate schema-valid request payloads with
`Schema.mock()` when a Zod schema describes the input; use explicit overrides
for scenario-defining values. See [MockUtils and Schema.mock](../tests/mock.md).

Assert the HTTP status and the response fields relevant to the endpoint's
contract. Follow [Test Standards](../tests/standards.md) for the required
`toHaveProperty` typing: use the use-case output type for successful responses
and `BaseException` for standard error fields such as `message`.
