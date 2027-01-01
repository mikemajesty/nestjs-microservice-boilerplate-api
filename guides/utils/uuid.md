# UUID

`UUIDUtils` centralizes UUID generation, with one method per UUID version:

```typescript
import { UUIDUtils } from '@/utils/uuid'

UUIDUtils.v4() // random
UUIDUtils.v7() // time-ordered
UUIDUtils.v5('user@email.com', ns) // deterministic
```

## Which one to use

| Method                | When                                                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `v4()`                | The default. Entity IDs, session and token IDs, correlation IDs, and request IDs when their headers are absent. `BaseEntity.ensureID()` uses it. |
| `v7()`                | IDs that should sort by creation time: event logs, outbox rows, large tables where sequential keys keep the index compact.                    |
| `v5(name, namespace)` | A stable ID derived from a natural key. The same `name` and `namespace` always return the same ID, so it can be recomputed instead of stored. |

`v5` throws `ApiInternalServerException` when `namespace` is not a valid UUID. The namespace comes from code, not from the client, so an invalid one is a programming error.

## Prefixes

There are no prefix or suffix options. Use a template string:

```typescript
const apiKeyId = `ak_${UUIDUtils.v4()}`
```

## MongoDB ObjectId

ObjectIds are not generated here. Use [`MongoUtils.createObjectId()`](./mongoose.md), which wraps Mongoose's `Types.ObjectId`.
