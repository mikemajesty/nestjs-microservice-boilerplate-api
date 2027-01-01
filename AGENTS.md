# Agent instructions

These instructions apply throughout this repository. Keep changes focused,
preserve unrelated worktree changes, and follow the existing implementation
rather than introducing a new pattern without a clear need.

Use Node.js `26.13.1` as pinned by `.nvmrc` (the package engine requires
`>=26`) and use npm with the checked-in lockfile.

## Project structure

- `src/core/` contains domain entities, use cases, and repository contracts.
- `src/infra/` contains infrastructure implementations such as database,
  cache, HTTP, logging, and external-service adapters.
- `src/modules/` composes providers and exposes application endpoints.
- `src/utils/` contains shared helpers and decorators.
- `guides/` documents project conventions; update the relevant guide when a
  change affects documented behavior.

Use the shared `Schema` API for validation and infer types with
`InferSchema<typeof SomeSchema>`. Keep business invariants in domain entities;
use cases coordinate entities and repository contracts, and Nest modules wire
providers.

## Use cases and validation

Use cases implement `IUsecase` and expose `execute`. `@ValidateSchema` applies
schemas to method arguments by position. Keep a request body and route params
as separate arguments when they have separate validation rules:

```typescript
@ValidateSchema(UpdateSchema, UpdateParamsSchema)
async execute(input: UpdateInput, params: UpdateParamsInput): Promise<UpdateOutput> {
  // input is validated from the body; params is validated separately.
}
```

Infer each input type from its own schema. A schema at position 0 validates
`input`; a schema at position 1 validates `params`. Arguments without a
corresponding schema are not changed by the decorator.

## Errors and dependencies

- Built-in status-specific exceptions such as `ApiBadRequestException` and
  `ApiNotFoundException` accept an options object such as
  `{ message, metadata }`; do not pass a message string to them. Check the
  constructor for special built-ins such as `ApiExternalRequestException`.
- Custom exceptions may have their own constructor signatures; check the class
  before using it.
- Prefer existing project helpers, adapters, and repository contracts over
  duplicate logic or direct infrastructure access from domain code.
- Avoid broad catches, silent fallbacks, and success-shaped error handling.
- Do not add a dependency unless the task requires it.
- Never add credentials or local `.env` values to source control.

## Validation commands

- `npm run typecheck` — TypeScript type check.
- `npm run build` — type check and Nest build.
- `npm run lint:check` — non-fixing ESLint check.
- `npm run oxlint` — Oxlint check for `src/` and `test/`.
- `npm run test:unit` — focused unit suite; does not require the Docker check.
- `npm run test:integration` and `npm run test:e2e` — require Docker.

Run the smallest relevant checks for the change. Add focused tests for new or
changed behavior, following nearby test patterns. `npm run lint` applies
automatic fixes; prefer `npm run lint:check` for validation unless fixing is
intended.

## Operational cautions

`npm run setup` removes Compose volumes before starting local infrastructure,
which deletes its persisted data. Do not run it unless that reset is intended.
Do not run migrations or alter generated artifacts unless the task calls for
it.
