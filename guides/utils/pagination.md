# Pagination

`PaginationSchema` parses `page` and `limit` for list operations.
`PaginationInput<T>` combines its parsed output with `SortInput` and
`SearchInput<Partial<T>>`; `PaginationOutput<T>` contains the parsed paging
values, `total`, `docs`, and `totalPages`.

## Parsing behavior

- Defaults are `page: 1` and `limit: 10`.
- Numbers, numeric strings, and `NaN` are accepted as input; values are
  converted to numbers.
- `NaN`, zero, and negative values fall back to their defaults.
- `limit` is capped at `100`.
- Positive non-integer `page` or `limit` values fail validation with
  `invalidInteger`; they are not rounded or replaced by defaults.

```typescript
PaginationSchema.parse({ page: '2', limit: '150' })
// { page: 2, limit: 100 }

PaginationSchema.parse({ page: 'abc', limit: 0 })
// { page: 1, limit: 10 }
```

## Helpers

```typescript
PaginationUtils.calculateSkip({ page: 3, limit: 20 }) // 40
PaginationUtils.calculateTotalPages({ limit: 20, total: 85 }) // 5
```

`calculateTotalPages` throws `ApiInternalServerException` if called with a
non-positive limit. Pass the parsed pagination values to repository pagination
methods; database-specific offset/limit behavior belongs in the repository.
