# NormalizeMongooseFilter

`@NormalizeMongooseFilter()` normalizes the **first argument** of a repository
method when that argument is a truthy filter object. It is used by selected
methods in the [Mongo base repository](../../src/infra/repository/mongo/repository.ts).

It:

- converts a root-level `id` to `_id`;
- flattens nested plain objects into MongoDB dot notation;
- normalizes filter branches under `$and`, `$or`, and `$nor`;
- adds or overwrites the root `deletedAt` with `null`, excluding soft-deleted
  documents.

Arrays used as field values and operator objects such as `{ $gt: 18 }` are
preserved. A nested `customer.id` remains a nested field; only a root `id` is
converted. The decorator does not validate search input, convert value types,
or create search expressions.

```typescript
@NormalizeMongooseFilter()
async findOne(filter: FilterQuery<UserEntity>): Promise<UserEntity | null> {
  return this.model.findOne(filter)
}
```

For example:

```typescript
const input = {
  id: 'user-id',
  profile: { city: 'Lisbon' },
  $or: [{ status: 'active' }, { id: 'other-id' }],
  deletedAt: new Date()
}

const normalized = {
  _id: 'user-id',
  'profile.city': 'Lisbon',
  $or: [{ status: 'active' }, { _id: 'other-id' }],
  deletedAt: null
}
```

The caller's filter is not mutated. If the first argument is `undefined` or
`null`, the decorator passes it through unchanged; it does not add a
`deletedAt` condition in that case. Pass a filter object when soft-delete
filtering is required. The decorator has no argument-index option, so the
filter must be the method's first parameter.

Use [`TransformMongooseSearch`](./transform-mongoose-search.md) when search
input must be validated and converted into MongoDB search clauses. This
decorator only normalizes a MongoDB filter at the repository boundary.
