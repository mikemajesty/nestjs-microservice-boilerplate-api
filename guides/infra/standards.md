# Infra module standards

This guide defines the conventions for new components under `src/infra`. Follow the existing tests in [Test Standards](../tests/standards.md), and link this guide from new infra source and test files with `@see`.

## Files and responsibilities

Create only the files the component needs. Do not add empty placeholders.

| File            | Responsibility                                                                              |
| --------------- | ------------------------------------------------------------------------------------------- |
| `adapter.ts`    | Optional contract for a useful shared or stable boundary; document its methods with JSDoc. |
| `types.ts`      | Zod schemas, schema-inferred input/output types, and shared type aliases.                   |
| `module.ts`     | Nest provider registration and dependency wiring.                                           |
| `service.ts`    | Provider implementation; implements an adapter when one exists.                              |
| `repository.ts` | Persistence access when the component needs a repository boundary.                          |
| `entity.ts`     | Domain state or behavior when the component needs an entity.                                |
| `utils.ts`      | Private helpers shared by files inside this infra component.                                |
| `index.ts`      | Public exports only.                                                                        |

A component with multiple providers can use provider folders such as `redis/`, `memory/`, `mongo/`, or `postgres/`. Put provider-specific implementation and types in that folder; keep shared contracts at the component root when the component needs them.

## Naming

- Abstract provider token, when a shared contract is useful: `I{Name}Adapter`, for example `ICacheAdapter`.
- Implementation: `{Name}Service`, for example `CacheRedisService`.
- Nest module: `{Name}Module`, for example `CacheRedisModule`.
- Method schema: `{Module}{Method}Schema`, for example `CacheSetSchema`.
- Method input type: `{Module}{Method}Input`, for example `CacheSetInput`.
- Method output type: `{Module}{Method}Output`, for example `CacheSetOutput`.

Keep method names semantic and consistent across providers. Avoid exposing driver command flags in public configuration when a named option communicates the same behavior more clearly. Use explicit units in names, such as `ttlSeconds` or `ttlMilliseconds`.

## Constructor dependency contracts

Prefer an explicit `{ClassName}Args` type and one object parameter when a class has
multiple dependencies or its construction contract is likely to evolve:

```typescript
export type CacheServiceArgs<IClient extends Redis | NodeCache> = {
  readonly logger: ILoggerAdapter
  readonly client: IClient
}

export class CacheMemoryService {
  private readonly args: CacheServiceArgs<NodeCache>

  constructor(args: CacheServiceArgs<NodeCache>) {
    this.args = args
  }
}
```

The named type documents what is required to construct the class and lets tests
reuse the exact contract. Share an args type across implementations only when
their dependencies and configuration have the same meaning, as with the memory
and Redis cache services. Keep provider-specific differences explicit.

Do not wrap every constructor mechanically. Controllers keep Nest's normal
injection signature; `HttpBuilder` remains a deliberate exception. Preserve
direct constructor parameters for entities, errors, and other value objects,
and for a single simple, stable dependency when an args object adds no useful
contract. Classes instantiated through Nest's `useClass` provider should also
retain directly injectable parameters unless the provider is deliberately
rewired with a factory. `CircuitBreakerHttpEvents` remains directly injectable:
it has one stable logger dependency and is registered as a Nest class provider,
so changing it would add factory wiring only to wrap that dependency.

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

## Contracts and implementation boundaries

- Use an abstract adapter when consumers need a stable contract, multiple providers implement the same behavior, or substituting/mocking the provider is valuable.
- Do not add an adapter solely to follow a layering rule. A single concrete service may be injected directly when that is the clearest contract.
- When a shared `adapter.ts` exists, it describes behavior, units, return values, and errors. If an operation is unsupported by a provider, document that in its method comment and test the provider's behavior.
- `service.ts` implements the contract when one exists and owns provider-specific translation and error handling.
- `repository.ts` owns persistence operations; keep business and orchestration logic out of repositories.
- `utils.ts` contains internal helpers only. Do not use it as a second public API surface.
- When the public API is an adapter, do not export concrete services or repositories from `index.ts`; export the adapter, public types, and Nest module. If no adapter is justified, expose the intended concrete provider through the smallest appropriate module API. Tests and module wiring can import provider implementations by their direct file path.
- Bind and export the adapter token when the component exposes one. Otherwise, expose the intended concrete provider through the smallest appropriate module API. Import and export every new module from `src/infra/module.ts` so it is available through the project infra module.
- Keep provider differences explicit. A method that has backend-specific behavior must not silently pretend to be portable.

## Errors, configuration, and resources

- Read secrets through `ISecretsAdapter` / `SecretsModule`; do not read environment variables directly inside a provider implementation.
- Add the class-level `@WithErrorOperation()` when provider methods may throw
  or reject errors that need a `ClassName.methodName` operation for server-side
  logging. Existing, more specific operations are preserved. Use its `map`
  option to translate driver errors and preserve their original cause. Never
  apply it to controllers; wrap the provider or use case behind the controller
  instead. See [WithErrorOperation](../decorators/with-error-operation.md).
- Do not swallow dependency errors or log secrets and payloads. Use the injected logger for operational diagnostics.
- Give long-lived clients a clear owner and lifecycle. Close clients and timers in the owning provider or module, and always close them in tests.

## Tests

Every infra component has a unit suite and an integration suite, named `__tests__/unit.spec.ts` and `__tests__/integration.spec.ts`.

- Unit tests instantiate the component directly. Use `MockUtils` to mock only
  boundaries that are not under test; use `MockUtils.Infra.Logger()` and
  `MockUtils.Infra.Secret()` for the configured logger and secrets doubles.
- Integration tests exercise the real dependency, preferably through the repository's Testcontainers wrappers. Seed and clean only the state owned by the suite, and close clients and containers.
- Generate values inferred from Zod schemas with `Schema.mock()`. Override fields that determine the scenario. Use intentionally invalid values for validation tests.
- Cover validation, successful behavior, failure behavior, and provider-specific differences.
- Follow the detailed setup and cleanup rules in [Test Standards](../tests/standards.md).
