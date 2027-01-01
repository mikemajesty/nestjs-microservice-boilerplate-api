# Collection utilities

`CollectionUtils` in [`src/utils/collection.ts`](../../src/utils/collection.ts)
provides typed operations for arrays. Empty or `null`/`undefined` inputs are
handled as empty arrays unless noted otherwise.

## Available methods

| Method | Behavior |
| --- | --- |
| `groupBy(items, key)` | Groups items into a `Map` keyed by the selected property. |
| `maxBy(items, key)` / `minBy(items, key)` | Selects the item with the greatest/least numeric property; ignores nullish property values and returns `null` if none remain. |
| `max(items)` / `min(items)` | Returns the greatest/least finite number, accepting numeric strings; returns `null` for an empty list. |
| `sum(items)` / `sumBy(items, key)` | Adds finite numbers or numeric strings; `sumBy` skips nullish properties. Empty input returns `0`. |
| `hasDuplicates(items)` | Checks duplicates using `Set` equality semantics. |
| `chunk(items, size)` | Splits into arrays of `size`; throws `CollectionException` unless `size` is a positive integer. |
| `sortBy(items, key, order?, options?)` | Sorts string, number, or `Date` properties. Nullish values go last by default; `options.nulls` and `options.locale` customize this. |
| `isEmpty(items)` | Returns `true` for an empty, `null`, or `undefined` list. |

```typescript
import { CollectionUtils } from '@/utils/collection'
import { SortEnum } from '@/utils/sort'

const groups = CollectionUtils.groupBy(users, 'role')
const admins = groups.get('admin') ?? []

const highestScore = CollectionUtils.maxBy(results, 'score')
const sorted = CollectionUtils.sortBy(users, 'name', SortEnum.asc, { locale: 'pt-BR' })
const batches = CollectionUtils.chunk(users, 100)
```

Numeric methods reject non-finite or non-numeric values with
`CollectionException` (an `ApiInternalServerException`). `sortBy` also rejects
invalid dates, unsupported values, and mixed non-null property types.
