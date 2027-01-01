# MongoDB utilities

[`MongoUtils`](../../src/utils/mongoose.ts) contains MongoDB-specific helpers.

## ObjectIds and offsets

```typescript
MongoUtils.createObjectId() // new Mongoose ObjectId
MongoUtils.isObjectId('507f1f77bcf86cd799439011') // boolean format check
MongoUtils.toObjectId(id) // preserves an ObjectId or converts a string
MongoUtils.toObjectIdArray(ids) // converts a list of IDs
MongoUtils.calculateSkip(page, limit) // non-negative MongoDB skip value
```

`isObjectId` checks for 24 hexadecimal characters. `toObjectId` delegates
validation to Mongoose's `ObjectId` constructor.

## Search patterns

`createRegexFilterText(text)` escapes regular-expression metacharacters,
normalizes text to NFC, and replaces supported Latin letters with character
groups that include common diacritic variants. It accepts a string or an array
of strings and returns the same shape:

```typescript
const pattern = MongoUtils.createRegexFilterText('jose')
// A regex pattern that can match common accented forms such as "José".
```

The method returns a pattern string; the caller decides how it is applied to a
Mongo query and whether to use case-insensitive options.

## Filters and transaction errors

- `formatFilter(criteria)` requires a plain object. It maps a root-level `id`
  to `_id`; an explicitly provided `_id` takes precedence. Other fields are
  retained.
- `isWriteConflictError(error)` recognizes Mongo transaction/write conflicts,
  including transient transaction labels and duplicate-key races.

See the Mongo repository and schema guides for how these utilities are used at
the persistence boundary.
