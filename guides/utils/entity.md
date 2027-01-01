# Entity

`BaseEntity<T>()` in [`src/utils/domain/entity.ts`](../../src/utils/domain/entity.ts)
provides schema-backed state, lifecycle timestamps, soft-delete operations,
and in-memory domain-event storage. Put invariants that depend on entity state
in the concrete entity; use cases coordinate entity behavior and persistence.

## Define an entity

Use the shared `Schema.EntityFields` and infer the entity data type from its
schema. If the entity generates its own ID, its schema must allow that ID to
be missing during validation:

```typescript
import { BaseEntity } from '@/utils/domain'
import { ApiUnprocessableEntityException } from '@/utils/exception'
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'

const ProductEntitySchema = Schema.object({
  id: Schema.uuid().optional(),
  name: Schema.string().trim().min(1)
}).extend(Schema.EntityFields)

type Product = InferSchema<typeof ProductEntitySchema>

export class ProductEntity extends BaseEntity<Product>() {
  readonly name!: Product['name']

  constructor(data: Product) {
    super(ProductEntitySchema)
    this.validate(data)
    this.ensureID()
  }

  rename(name: string): this {
    if (this.isDeleted()) {
      throw new ApiUnprocessableEntityException({ message: 'cannotRenameDeletedProduct' })
    }

    return this.merge({ name })
  }
}
```

`validate()` parses the data and assigns the parsed fields. Before parsing, it
maps a truthy Mongo-style `_id` to `id` when appropriate. The base constructor
initializes missing `createdAt` and `updatedAt` values.

## Entity state and persistence

- `ensureID()` generates UUID v4 only when `id` is empty. Pass another generator
  such as `UUIDUtils.v7` when needed. If the schema requires `id`, supply it
  before calling `validate()`.
- `merge(partial)` ignores `undefined` values and protected fields (`id`,
  timestamps, `deletedAt`, and `_schema`), validates the combined state,
  updates `updatedAt`, and **mutates and returns the same instance**.
- `set(key, value)` validates before assigning the selected field and touching
  `updatedAt`.
- `deactivate()` sets `deletedAt`; `activate()` clears it. They update
  `updatedAt` only when the soft-delete state changes.
- `isDeleted()` checks `deletedAt != null`; `isActive()` is its inverse. They
  describe soft-delete state, not a separate business status.
- `toData()` returns schema-parsed data, not the entity instance.
- `clone()` constructs a new instance of the same concrete class from
  `toData()`. It preserves the entity's ID; it is not a “new entity” operation.
- `nameOf()` returns a property name checked against the entity type.

A use case can operate on an entity returned by its repository, apply a domain
method, and persist the plain schema data:

```typescript
const role = await repository.findById(params.id)
if (!role) throw new RoleNotFoundException({ identifier: params.id })

role.merge(input)
await repository.create(role.toData())
```

Repository contracts differ, so follow the specific contract rather than
assuming every repository returns plain data or every use case must construct
an entity itself.

## Domain events

Events are held in memory on the entity; these methods do not publish or
persist them:

```typescript
product.addEvent({
  name: 'product.renamed',
  payload: { productId: product.id, name: product.name }
})

const pendingEvents = product.getEvents() // leaves the pending list unchanged
const eventsToDispatch = product.releaseEvents() // returns them and clears the list
```

`clearEvents()` discards pending events. If publication must be reliable with the database write, use the project's
[transactional outbox](../infra/transactional-outbox.md) instead of relying on
this in-memory list alone.

See [Entity Anatomy](../core/entity.md) for the domain schema conventions and
[Value Object](./value-object.md) for immutable schema-backed values.
