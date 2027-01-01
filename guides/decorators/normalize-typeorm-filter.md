# NormalizeTypeormFilter

`@NormalizeTypeormFilter()` adds `deletedAt: IsNull()` to a TypeORM `where`
filter, ensuring soft-deleted entities are excluded. It overwrites any
caller-supplied `deletedAt` condition and does not mutate the input.

The decorator targets the first method argument by default. Pass an argument
index when the filter appears later:

```typescript
@NormalizeTypeormFilter()
async find(filter: Partial<UserEntity>) {
  return this.repository.find({ where: filter })
}

@NormalizeTypeormFilter(1)
async findWithFields(fields: string[], filter?: Partial<UserEntity>) {
  return this.repository.find({ select: fields, where: filter })
}
```

For an array of `where` conditions, each condition receives `deletedAt:
IsNull()`; TypeORM treats that array as OR conditions. An empty array remains
empty. An `undefined` filter becomes `{ deletedAt: IsNull() }`, so an optional
filter parameter still limits the query to active entities. `null` and other
non-object values pass through unchanged.

Use this only on methods whose indexed argument is a TypeORM `where` filter,
not on arbitrary options or command lists.
