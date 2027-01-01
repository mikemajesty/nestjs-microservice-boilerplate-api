# Timeout Budget

`TimeoutBudget` derives a shared default for outbound dependency clients and
connection pools from `HTTP_REQUEST_TIMEOUT_MS`:

```text
DEPENDENCY_TIMEOUT_MS = HTTP_REQUEST_TIMEOUT_MS - 1000
```

This keeps the configured dependency defaults below the global inbound HTTP
timeout. The intended outer budget is:

```text
dependency default < HTTP_REQUEST_TIMEOUT_MS < server.timeout < proxy < client
```

This ordering is a configuration guideline, not an invariant enforced across
the server, proxy, client, or every dependency.

## What it does and does not guarantee

The shared value prevents supported default timeout settings from drifting
independently. The actual effect depends on each client's timeout semantics:
PostgreSQL's `statement_timeout` cancels a running statement on the server;
driver-side timeouts and MongoDB/Redis connection or command timeouts do not
provide that same guarantee.

The HTTP request timeout is not a cancellation mechanism for arbitrary work.
If the HTTP response times out first, a database query or other asynchronous
operation may continue. Pool-level timeout settings are also static: they do
not automatically shrink for a shorter route-level `@RequestTimeout` or an
earlier inbound `X-Request-Deadline`. The outbound HTTP client does honor the
active deadline; other integrations need an appropriate per-operation timeout.
See [RequestTimeout](../decorators/request-timeout.md).

## Configuring dependency defaults

Use the shared value for supported runtime client and pool settings:

```typescript
import { TimeoutBudget } from '@/utils/request'

// PostgreSQL runtime pool (src/infra/database/postgres/pool-options.ts)
const postgresPoolOptions = {
  connectionTimeoutMillis: TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
  query_timeout: TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
  statement_timeout: TimeoutBudget.DEPENDENCY_TIMEOUT_MS
}

// MongoDB (src/infra/database/mongo/module.ts)
const mongoTimeoutOptions = {
  serverSelectionTimeoutMS: TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
  socketTimeoutMS: TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
  connectTimeoutMS: TimeoutBudget.DEPENDENCY_TIMEOUT_MS
}

// Redis (src/infra/cache/redis/module.ts)
const redisTimeoutOptions = {
  connectTimeout: TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
  commandTimeout: TimeoutBudget.DEPENDENCY_TIMEOUT_MS
}

// Outbound HTTP (src/infra/http/service.ts)
const httpTimeout = TimeoutBudget.DEPENDENCY_TIMEOUT_MS
```

The PostgreSQL CLI DataSource in `src/infra/database/postgres/config.ts`
overrides `statement_timeout` and `query_timeout` to `0`; those two settings
therefore do not limit migration queries.

The HTTP client uses `DEPENDENCY_TIMEOUT_MS` by default. Per-instance and
per-request timeout overrides are supported; an active request deadline caps
the resolved timeout. See [HTTP Service](./http.md).

## Using the current request deadline

For custom dependency integrations, `getDependencyTimeoutMs()` returns the
lower of `DEPENDENCY_TIMEOUT_MS` and the current deadline's remaining time
minus `RESPONSE_SAFETY_MARGIN_MS`. Outside an inbound request, it returns
`DEPENDENCY_TIMEOUT_MS`:

```typescript
const timeoutMs = TimeoutBudget.getDependencyTimeoutMs()
```

The result can be `0`; this helper does not call the dependency or throw an
exception. Custom integrations must avoid starting work when no time remains.
The HTTP client performs this check itself and throws `ApiTimeoutException`
(408) rather than sending a request when the deadline budget is exhausted.

## Notes

- `HTTP_REQUEST_TIMEOUT_MS` is read from `process.env` through the secrets
  schema, without requiring `ConfigService`; its schema default is `5000`.
  `TimeoutBudget` resolves the value during module initialization.
- The dependency safety margin is currently a private, fixed `1000` ms value.
  The derived `DEPENDENCY_TIMEOUT_MS` must be at least `1000` ms, so the global
  HTTP timeout must be at least `2000` ms for this budget to initialize.
- `RESPONSE_SAFETY_MARGIN_MS` is `200` ms. For an active deadline, the HTTP
  client, retries, fallbacks, and propagated deadline leave this margin for
  the application to send its response. Static pool settings do not use this
  per-request calculation.
- A static per-query timeout can still exceed the total budget of a route that
  runs several sequential queries. Use a transaction or `QueryRunner` with a
  timeout sized for the whole operation when that is required.
