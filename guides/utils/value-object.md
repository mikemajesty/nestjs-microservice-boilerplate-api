# Value Object

`BaseValueObject<T>` provides schema parsing, value equality, serialization to
plain data, and a frozen instance. A Value Object has no identity or entity
lifecycle fields: its schema should describe only the values that determine
its meaning. Do not extend `Schema.EntityFields`.

## Define a Value Object

Use the schema's inferred output type for the value data. Declare fields with
`declare` so TypeScript does not emit initializers that would run after the
base constructor freezes the instance.

```typescript
import { BaseValueObject } from '@/utils/domain'
import { type InferSchema, Schema } from '@/utils/schema'

const AddressSchema = Schema.object({
  street: Schema.string().trim(),
  complement: Schema.string().optional(),
  since: Schema.date().optional(),
  geo: Schema.object({
    city: Schema.string(),
    zip: Schema.string().optional()
  }).optional(),
  tags: Schema.array(Schema.string()).optional()
})

type AddressData = InferSchema<typeof AddressSchema>

class Address extends BaseValueObject<AddressData>(AddressSchema) {
  declare readonly street: AddressData['street']
  declare readonly complement?: AddressData['complement']
  declare readonly since?: AddressData['since']
  declare readonly geo?: AddressData['geo']
  declare readonly tags?: AddressData['tags']

  constructor(value: AddressData) {
    super(value)
  }
}

const address = new Address({ street: '  Main St  ', geo: { city: 'Lisbon' } })
// address.street is 'Main St' after schema parsing.
```

`BaseValueObject` is exported from `@/utils/domain`. Its constructor is
protected, so instantiate a concrete subclass such as `Address`, not the base
class itself.

## Behavior

- **Construction:** The supplied schema parses the input, and the parsed
  fields are assigned to the instance. Zod parse errors propagate. With the
  default Zod object behavior, unknown keys are stripped. The input object is
  not mutated or frozen.
- **`toData()`:** Parses the instance through the schema again and returns its
  schema-shaped data, not another instance of the Value Object. The returned
  object is separate from the instance data.
- **`equals(other)`:** Returns `true` only when `other` is a Value Object of
  the exact same concrete class and its parsed values are deeply equal.
  `undefined` properties are ignored recursively inside plain objects, so an
  omitted optional object property equals one explicitly set to `undefined`.
  Array order remains significant.
- **`freeze()`:** Re-freezes the instance. Construction already freezes it,
  so calling this method again is safe and does not change its data.

```typescript
const first = new Address({ street: 'Main St', geo: { city: 'Lisbon', zip: undefined } })
const second = new Address({ street: 'Main St', geo: { city: 'Lisbon' } })

first.equals(second) // true
first.toData() // plain schema-parsed data
Object.isFrozen(first) // true
```

## Immutability

The implementation calls `Object.freeze(this)`, which freezes only the
instance itself. It prevents replacing top-level fields, but **does not
deep-freeze nested objects or arrays**. Treat nested values as immutable too;
if runtime-enforced deep immutability is required, the implementation must be
extended to freeze nested values.

`toData()` returns newly parsed data, so changing that returned object does
not change the Value Object:

```typescript
const data = first.toData()
data.geo!.city = 'Porto'

first.toData().geo?.city // still 'Lisbon'
```

## Missing schema

Although a schema is required by the factory's TypeScript signature, the
implementation checks it at runtime as well. If it is absent, construction
throws `ApiUnprocessableEntityException` with code
`VALUE_OBJECT_SCHEMA_REQUIRED`.

## Use Value Object data inside an Entity

An entity can use a Value Object to model a field with its own validation and
domain behavior. In this example, `BaseValueObject` provides a class for that
behavior, but the entity embeds and retains the Value Object's **schema-parsed
data**, not its class instance. `BaseEntity` does not automatically construct
nested Value Objects. Recreate the class explicitly when its behavior is
needed, then pass its `toData()` back to the entity. Do not assume the entity
property remains a Value Object instance.

The following illustrative example uses only the existing `BaseValueObject`
and `BaseEntity` APIs. `withCity()` is domain behavior defined by this example;
it is not supplied by either base class:

```typescript
import { BaseEntity, BaseValueObject } from '@/utils/domain'
import { type InferSchema, Schema } from '@/utils/schema'

const ShippingAddressSchema = Schema.object({
  street: Schema.string().trim().min(1),
  city: Schema.string().trim().min(1)
})

type ShippingAddressData = InferSchema<typeof ShippingAddressSchema>

class ShippingAddress extends BaseValueObject<ShippingAddressData>(ShippingAddressSchema) {
  declare readonly street: ShippingAddressData['street']
  declare readonly city: ShippingAddressData['city']

  constructor(value: ShippingAddressData) {
    super(value)
  }

  withCity(city: string): ShippingAddress {
    return new ShippingAddress({ ...this.toData(), city })
  }
}

export const OrderEntitySchema = Schema.object({
  id: Schema.uuid(),
  shippingAddress: ShippingAddressSchema
}).extend(Schema.EntityFields)

type Order = InferSchema<typeof OrderEntitySchema>

class OrderEntity extends BaseEntity<OrderEntity>() {
  declare readonly shippingAddress: Order['shippingAddress']

  constructor(entity: Order) {
    super(OrderEntitySchema)
    this.validate(entity)
    this.ensureID()
  }

  changeShippingCity(city: string): this {
    const address = new ShippingAddress(this.shippingAddress)
    const updatedAddress = address.withCity(city)

    return this.merge({ shippingAddress: updatedAddress.toData() })
  }
}
```

`OrderEntity.shippingAddress` is plain schema data after validation. The
entity method reconstructs `ShippingAddress` to use its behavior, then gives
the new value's `toData()` to `merge()`. `merge()` validates the entity again,
updates its state in place, and refreshes `updatedAt`; the nested value remains
plain data afterward. Only `OrderEntitySchema` extends `Schema.EntityFields`;
the Value Object schema contains only its domain values.

See [Entity](./entity.md) for the `BaseEntity` contract and
[Entity Anatomy](../core/entity.md) for the entity schema conventions.

## Value Objects vs. Entities

|                         | Value Object                  | Entity                              |
| ----------------------- | ----------------------------- | ----------------------------------- |
| Identity (`id`)         | No                            | Yes                                 |
| Lifecycle dates         | No                            | May use `Schema.EntityFields`       |
| Base class              | `BaseValueObject`             | `BaseEntity`                        |
| Equality                | Same concrete type and values | No built-in value equality          |
| Updates                 | Create a new value            | Use entity behavior                 |

See [Entity](./entity.md) for identity, lifecycle fields, and entity state
changes.
