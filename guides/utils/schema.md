# Schema

`src/utils/schema.ts` centralizes the Zod API used by the application. `Schema`
re-exports Zod's schema builders and adds helpers used for entity lifecycle
fields and generated test data.

## Defining schemas and inferring types

Use the shared `Schema` entry point for runtime validation. Infer TypeScript
types from the schema instead of maintaining a duplicate handwritten shape:

```typescript
import { type InferSchema, Schema } from '@/utils/schema'

export const ProductInputSchema = Schema.object({
  id: Schema.uuid(),
  name: Schema.string().trim().min(1).max(200)
})

export type ProductInput = InferSchema<typeof ProductInputSchema>
```

`InferSchemaInput<typeof SomeSchema>` gives the schema's input type before
parsing; `InferSchema<typeof SomeSchema>` gives the parsed output type.

## Entity lifecycle fields

`Schema.EntityFields` centralizes the lifecycle date schemas shared by domain
entities:

- `createdAt` and `updatedAt` are optional dates.
- `deletedAt` is a nullish date.

Extend an applicable entity schema rather than redeclaring these fields:

```typescript
export const ProductEntitySchema = Schema.object({
  id: Schema.uuid(),
  name: Schema.string().trim().min(1).max(200)
}).extend(Schema.EntityFields)
```

The inferred entity type then includes the lifecycle fields. Use this shared
shape only when its optionality and soft-delete meaning fit the entity.
See [Entity](../core/entity.md) for the complete schema and `BaseEntity`
pattern.

## Schema.mock

`Schema.mock(schema)` creates a generator tied to the supplied Zod schema.
Use it in tests to produce valid schema-shaped data, overriding fields that
define the scenario:

```typescript
const product = Schema.mock(ProductEntitySchema).generate({
  overrides: { name: 'Keyboard' }
})
```

The generator returns plain data by default; it does not create an entity
instance. Supply a `factory` when the test needs an instance with entity
behavior. See [test mocks](../tests/mock.md) for `generate`, `generateMany`,
overrides, and factories.

## Validation error localization

Zod's error map is configured by `initI18n` to use the current request locale.
See [i18n](../libs/i18n.md#localized-validation-errors) for initialization,
locale resolution, and supported languages.
