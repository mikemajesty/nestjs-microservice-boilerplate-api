# Agent instructions

These are the repository's highest-priority working rules. Keep changes
focused, preserve unrelated worktree changes, and follow established patterns.
For detailed examples, read the linked guide instead of expanding this file.

Use Node.js `26.13.1` from `.nvmrc` and npm with the checked-in lockfile.

## Find the right guide

Before editing source, inspect its leading `@see` links and read those guides.
They are the shortest path to the project's rules for that component. If a file
has no `@see` links, use this map:

| Source area         | Start with                                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/`         | [`guides/core/README.md`](guides/core/README.md), then the use-case, entity, repository, or test guide for that file.                                                           |
| `src/modules/`      | [`guides/modules/README.md`](guides/modules/README.md), then controller, module, repository, or test guidance.                                                                  |
| `src/infra/`        | [`guides/infra/standards.md`](guides/infra/standards.md) and the matching component guide; database code also uses [`guides/infra/database/`](guides/infra/database/README.md). |
| `src/libs/`         | The matching guide under [`guides/libs/`](guides/libs/README.md).                                                                                                               |
| `src/middlewares/`  | The matching guide under [`guides/middlewares/`](guides/middlewares/README.md).                                                                                                 |
| `src/utils/`        | The matching guide under [`guides/utils/`](guides/utils/README.md); decorators use [`guides/decorators/`](guides/decorators/README.md).                                         |
| Tests               | [`guides/tests/standards.md`](guides/tests/standards.md) plus the guide for the unit under test.                                                                                |
| Setup or deployment | The matching guide under [`guides/setup/`](guides/setup/README.md) or [`guides/deploy/`](guides/deploy/README.md).                                                              |

Prefer a component guide over broad README examples. If a guide and the current
implementation disagree, verify the behavior in source and tests, then update
the affected guide when the change alters documented behavior.

Keep root rules cross-cutting and concise. If a recurring rule only applies to a
subtree, put it in a nested `AGENTS.md` close to that code instead of growing
this file or duplicating a full guide. Avoid conflicting copies of the same
rule.

## Top 10 project rules

1. **Keep business logic behind project contracts.** Use cases and entities may
   depend on project-owned utilities and contracts, including shared contracts
   currently located under `infra/`; do not couple them to concrete drivers or
   vendor clients. This is a pragmatic architecture, not a strict inward-only
   folder rule. See [README architecture](README.md#architecture-overview).

2. **Make each use case one operation.** Use cases implement `IUsecase` and
   expose `execute`. They coordinate entities and repositories; controllers
   handle HTTP orchestration and transport normalization, not business rules.
   See [Use Case](guides/core/usecase.md) and
   [Controller](guides/modules/controller.md).

3. **Validate at the right boundary with schemas.** Use the shared `Schema` API
   and infer types with `InferSchema<typeof Schema>`. Use `@ValidateSchema` for
   use-case arguments, with one schema per argument position. Keep body and
   route params separate when their validation differs; validate transport-only
   query formats in the controller. See
   [ValidateSchema](guides/decorators/validate-schema.md).

4. **Put state invariants in entities.** Root entities extend `BaseEntity`; use
   `Schema.EntityFields` when its lifecycle fields fit. Value Objects extend
   `BaseValueObject` only when the value has behavior beyond schema validation.
   Keep orchestration in the use case. See [Entity](guides/core/entity.md) and
   [Value Objects](guides/utils/value-object.md).

5. **Keep persistence behind repository contracts.** Domain repositories live
   under `core/`; add only domain-specific methods beyond the shared
   `IRepository<T>` contract. Implement persistence in the provider/module
   layer. Repositories perform data access, not business orchestration. See
   [Core Repository](guides/core/repository.md) and
   [Repository Infrastructure](guides/infra/repository.md).

6. **Preserve transactional and idempotency guarantees.** Write an outbox event
   in the same database transaction/session as its aggregate change. Outbox
   delivery is at-least-once, so consumers must be idempotent. Use a stable
   idempotency identity for retried operations; do not assume one transaction
   spans MongoDB and PostgreSQL. See [Transactional Outbox](guides/infra/transactional-outbox.md)
   and [Idempotency](guides/infra/idempotency.md).

7. **Keep public errors separate from diagnostics.** Use the built-in exception
   options object and check custom exception constructors. Treat client-visible
   `details` as explicitly curated; never return the full internal metadata or
   `cause`. Preserve causes for server-side debugging and avoid broad catches or
   success-shaped fallbacks. See [Exceptions](guides/utils/exception.md) and
   [Exception Filter](guides/middlewares/exception-handler.filter.md).

8. **Respect outbound HTTP budgets and retry safety.** Use `IHttpAdapter` rather
   than Axios directly. Retries are opt-in; retry non-idempotent operations only
   with an appropriate deduplication strategy. Honor active deadlines and keep
   authorization forwarding opt-in. See [HTTP](guides/infra/http.md),
   [Deadlines](guides/utils/deadline.md), and [Idempotency](guides/infra/idempotency.md).

9. **Protect secrets and personal data.** Read configuration through
   `ISecretsAdapter`; do not read `.env` values directly in providers. Never log
   credentials, raw Axios configs, or unredacted payloads. Use the existing
   redaction and logging helpers. See [Secrets](guides/infra/secrets.md),
   [Logger](guides/infra/logger.md), and [Axios](guides/utils/axios.md).

10. **Use the project's date, test, and generation conventions.** Use Temporal
    types intentionally: `Instant` for exact moments, `PlainDate` for dates
    without a time zone, and `ZonedDateTime` for local calendar operations. Keep
    `Date` at database boundaries. In tests use `MockUtils` and `Schema.mock()`;
    test real providers with Testcontainers and close resources. Do not edit
    generated files such as `i18n.generated.ts`; change their source or
    generator instead. Avoid adding dependencies without a clear need. See
    [Date](guides/utils/date.md) and [Test Standards](guides/tests/standards.md).

## Validation commands

- `npm run typecheck` — TypeScript type check.
- `npm run build` — type check and Nest build.
- `npm run lint:check` — non-fixing ESLint check.
- `npm run oxlint` — Oxlint check for `src/` and `test/`.
- `npm run test:unit` — focused unit suite; does not require Docker.
- `npm run test:integration` and `npm run test:e2e` — require Docker.

Run the smallest relevant checks for the change. Add focused tests for new or
changed behavior. `npm run lint` applies automatic fixes; prefer
`npm run lint:check` for validation unless fixing is intended.

## Operational cautions

`npm run setup` removes Compose volumes before starting local infrastructure,
which deletes persisted local data. Do not run it unless that reset is intended.
Do not run migrations or alter generated artifacts unless the task calls for it.
