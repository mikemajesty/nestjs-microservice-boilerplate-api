# Types

Advanced TypeScript utility types for handling complex type transformations, particularly useful with Zod schema validation and configuration management.

## Available Types

### ZodInferSchema<T>

Complex utility type for creating Zod schema types from TypeScript interfaces, automatically handling optional and required fields.

#### Usage Context

Used primarily in **configuration modules** where you need to create Zod schemas that match interface structures:

```typescript
// Example: Secrets configuration
interface ISecretsAdapter {
  ENV: string
  HTTP_REQUEST_TIMEOUT_MS: number
  HOST: string
  IS_LOCAL?: boolean // Optional field
  IS_PRODUCTION: boolean
}

// Create Zod schema that matches the interface
const SecretsSchema = Schema.object<ZodInferSchema<ISecretsAdapter>>({
  ENV: Schema.enum(EnvEnum),
  HTTP_REQUEST_TIMEOUT_MS: Schema.number()
    .or(Schema.string())
    .transform((p) => Number(p)),
  HOST: Schema.string(),
  IS_LOCAL: Schema.boolean(), // Automatically handles optionality
  IS_PRODUCTION: Schema.boolean()
})
```

#### Benefits

- **Type Safety**: Ensures Zod schema matches interface structure
- **Automatic Optionality**: Correctly handles optional vs required fields
- **Refactoring Safe**: Changes to interface automatically reflect in schema type checking

### EntityPartialKeys<T>

Creates a shallow partial shape for entity updates. It omits protected entity
fields (`_schema`, `id`, `createdAt`, `updatedAt`, `deletedAt`) and
function-valued properties, then makes the remaining properties optional.

It is used by `BaseEntity.merge()` and repository update contracts. It does not
recursively make nested properties optional.

### OmitProperties<T, K> and PickProperties<T, K>

These are typed alternatives to the built-in `Omit` and `Pick`. They filter
broad index-signature keys before selecting named properties, which keeps
explicit keys usable when working with indexed object types.

```typescript
type RequestHeaders = {
  [key: string]: string
  authorization: string
  requestId: string
}

type HeadersWithoutAuthorization = OmitProperties<RequestHeaders, 'authorization'>
type RequestIdentity = PickProperties<RequestHeaders, 'requestId'>
```

Use them when omitting or selecting named fields from a type with an index
signature. For ordinary object types, native `Omit` and `Pick` remain suitable.

### Other utility types

- `ZodInferSchema<T>` builds the Zod shape used by configuration schemas.
- `DeepPartial<T>` recursively makes object properties optional.
- `PredicateType<T>` describes predicates over an entity's `EntityPartialKeys<T>` shape.

The internal `KnownKeys`, `Equals`, and `NonUndefined` helpers support these
public types; do not import them directly.
