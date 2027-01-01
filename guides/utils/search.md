# Search

`SearchHttpSchema` parses the HTTP `search` query parameter into a
database-agnostic value. Repository decorators define allowed fields and
translate accepted values to MongoDB or PostgreSQL queries.

## Query syntax

Use `field:value` for one filter, commas to combine fields, and `|` for
alternative values of the same field:

```text
?search=name:john
?search=breed:siamese|persian
?search=breed:siamese|persian,age:2
```

The last query parses to
`{ breed: ['siamese', 'persian'], age: '2' }`. Missing or empty input parses to
`null`. Values around alternatives are trimmed. Repeating a field keeps the
last value for that field.

## Validation and database behavior

- A field name must start with a letter, `_`, or `$`, followed by letters,
  digits, `_`, or `$`.
- Every comma-separated filter must contain `field:value`; empty alternatives
  and `:` inside a value are rejected.
- Repository search decorators enforce the fields and comparison modes
  supported by that repository. HTTP parsing alone does not authorize a field.
- `|` produces multiple candidate values. The repository decorator determines
  how those values are matched for that field; fields are combined as separate
  search conditions.

Use `SearchSchema` for the internal search object when a use case needs schema
validation. See [Sort](./sort.md), [Pagination](./pagination.md),
[MongoDB search transformation](../decorators/transform-mongoose-search.md),
and [PostgreSQL search transformation](../decorators/transform-typeorm-search.md)
for persistence-specific field mapping and comparison behavior.
