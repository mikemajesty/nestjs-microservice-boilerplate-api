# Infra module standards

This guide defines the conventions for new components under `src/infra`. Follow the existing tests in [Test Standards](../tests/standards.md), and link this guide from new infra source and test files with `@see`.

## Files and responsibilities

Create only the files the component needs. Do not add empty placeholders.

| File            | Responsibility                                                                              |
| --------------- | ------------------------------------------------------------------------------------------- |
| `adapter.ts`    | Public abstract contract injected by application modules. Document every method with JSDoc. |
| `types.ts`      | Zod schemas, schema-inferred input/output types, and shared type aliases.                   |
| `module.ts`     | Nest provider registration and dependency wiring.                                           |
| `service.ts`    | Concrete adapter implementation.                                                            |
| `repository.ts` | Persistence access when the component needs a repository boundary.                          |
| `entity.ts`     | Domain state or behavior when the component needs an entity.                                |
| `utils.ts`      | Private helpers shared by files inside this infra component.                                |
| `index.ts`      | Public exports only.                                                                        |

A component with multiple providers can use provider folders such as `redis/`, `memory/`, `mongo/`, or `postgres/`. Put provider-specific implementation and types in that folder; keep the common adapter and common contracts at the component root.

## Naming

- Abstract provider token: `I{Name}Adapter`, for example `ICacheAdapter`.
- Implementation: `{Name}Service`, for example `CacheRedisService`.
- Nest module: `{Name}Module`, for example `CacheRedisModule`.
- Method schema: `{Module}{Method}Schema`, for example `CacheSetSchema`.
- Method input type: `{Module}{Method}Input`, for example `CacheSetInput`.
- Method output type: `{Module}{Method}Output`, for example `CacheSetOutput`.

Keep method names semantic and consistent across providers. Avoid exposing driver command flags in public configuration when a named option communicates the same behavior more clearly. Use explicit units in names, such as `ttlSeconds` or `ttlMilliseconds`.

## Schemas and types

Use Zod as the source of truth for public inputs and outputs whenever runtime validation or generated test data is useful:

```typescript
export const CacheSetSchema = Schema.object({
  key: Schema.string(),
  value: Schema.string()
}).strict()

export type CacheSetInput = InferSchema<typeof CacheSetSchema>
```

- Keep schemas and their inferred types in `types.ts`, not a separate `schema.ts` file.
- Do not maintain a handwritten type that duplicates a schema's shape.
- Give each operation its own input/config schema when its options or semantics differ. Share a schema only when the behavior is genuinely the same.
- Prefer one input object when a method has several related arguments. It makes validation, type generation, and `Schema.mock()` fixtures straightforward.
- Apply `@ValidateSchema` at the service boundary for inputs that need runtime validation. Keep provider-specific validation in the provider implementation.
- Keep schemas used by `Schema.mock()` within the mock generator's supported Zod types. In particular, do not put `z.custom()` or `z.instanceof()` in an automatically generated fixture schema. If a type cannot be generated, use a separate explicit fixture builder rather than making every schema unmockable.
- Avoid `unknown` for public configuration. Reserve `unknown` for values that are intentionally opaque, such as arbitrary cached payloads.

For a shared adapter with provider-specific configuration, export a named input/config type from each provider folder. Consumers should use the type for the selected provider; the common abstraction should not expose a misleading driver-specific config as `unknown`.

## Adapter and implementation boundaries

- Application services depend on the abstract adapter, not the concrete service.
- `adapter.ts` describes behavior, units, return values, and errors. If an operation is unsupported by a provider, document that in its method comment and test the provider's behavior.
- `service.ts` implements the contract and owns provider-specific translation and error handling.
- `repository.ts` owns persistence operations; keep business and orchestration logic out of repositories.
- `utils.ts` contains internal helpers only. Do not use it as a second public API surface.
- Do not export concrete services or repositories from `index.ts`. Export only the adapter, public types, and Nest module. Tests and module wiring can import implementations by their direct file path.
- Bind the adapter token in `module.ts` and export that token. Import and export every new module from `src/infra/module.ts` so it is available through the project infra module.
- Keep provider differences explicit. A method that has backend-specific behavior must not silently pretend to be portable.

## Errors, configuration, and resources

- Read secrets through `ISecretsAdapter` / `SecretsModule`; do not read environment variables directly inside a provider implementation.
- Add `@WithErrorOperation()` to asynchronous provider operations when errors need the service and method context. Use its `map` option to translate driver errors, and preserve the original cause. See [WithErrorOperation](../decorators/with-error-context.md).
- Do not swallow dependency errors or log secrets and payloads. Use the injected logger for operational diagnostics.
- Give long-lived clients a clear owner and lifecycle. Close clients and timers in the owning provider or module, and always close them in tests.

## Tests

Every infra component has a unit suite and an integration suite, named `__tests__/unit.spec.ts` and `__tests__/integration.spec.ts`.

- Unit tests instantiate the component directly. Use `TestUtils` and `MockInfraUtils` only for boundaries that are not under test.
- Integration tests exercise the real dependency, preferably through the repository's Testcontainers wrappers. Seed and clean only the state owned by the suite, and close clients and containers.
- Generate values inferred from Zod schemas with `Schema.mock()`. Override fields that determine the scenario. Use intentionally invalid values for validation tests.
- Cover validation, successful behavior, failure behavior, and provider-specific differences.
- Follow the detailed setup and cleanup rules in [Test Standards](../tests/standards.md).
