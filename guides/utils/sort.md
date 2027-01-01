# Sort

`SortHttpSchema` converts the HTTP `sort` query parameter to a record whose
values are `SortEnum.asc` (`1`) or `SortEnum.desc` (`-1`).

## HTTP syntax and defaults

```text
?sort=name:asc
?sort=name:asc,createdAt:desc
```

- Sort entries use `field:asc` or `field:desc`, separated by commas.
- With no value, the result defaults to `{ createdAt: SortEnum.desc }`.
- When `createdAt` is not explicitly present, `createdAt:desc` is appended as
  a tie-breaker.
- An explicitly provided `createdAt` direction is kept.
- Invalid syntax fails schema validation.

The parser validates syntax, not whether a repository supports a field. Keep
database field mapping and allow-lists in the repository/decorator layer.

`SortSchema` validates an internal `{ sort }` object, and `SortInput` is
inferred from that schema. Use it with `PaginationInput<T>` for list use cases;
see [Pagination](./pagination.md) and the sort transformation decorator guides.
