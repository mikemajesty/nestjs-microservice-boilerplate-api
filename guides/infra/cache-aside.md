# Cache Aside

`CacheAsideModule` provides a read-through cache layer on top of `ICacheAdapter`.
It implements the **cache-aside** pattern: the application remains the source-of-truth coordinator, while Redis stores a disposable copy of data that is expensive to load repeatedly.

Without it, every caller needs to repeat the same cache flow:

```ts
const cached = await cache.get(key)
if (cached !== null) return JSON.parse(cached)

const value = await repository.findById(id)
await cache.set(key, JSON.stringify(value))
return value
```

`ICacheAsideAdapter` centralizes that flow, serialization, TTL jitter, null caching, batched reads, and retried invalidation.

```
Request
  │
  ▼
CacheAsideService
  │
  ├─ cache hit  ──────────────────────────────► return cached value
  │
  └─ cache miss ─► loader (database/API) ─► store in Redis ─► return value
```

It is useful when a value is read frequently but changes less often, such as products, configuration, reference data, profiles, or related records loaded in batches.

Benefits:

- reduces database or external API load on cache hits;
- keeps cache behavior consistent across callers;
- applies TTL jitter to reduce simultaneous expirations;
- caches `null` temporarily to limit repeated lookups for missing data;
- supports one `MGET` and one write transaction for multiple related keys;
- treats cache read failures as misses and cache write failures as best-effort;
  loader errors still reach the caller, and invalidation failures reject by
  default unless `onError: 'ignore'` is selected.

The module uses Redis through `CacheRedisModule` and exposes `ICacheAsideAdapter`.

```ts
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { Namespaces, NamespacesKeys } from '@/utils/namespaces'

@Injectable()
export class UserService {
  constructor(private readonly cacheAside: ICacheAsideAdapter) {}
}
```

## Options

All read methods receive these options:

```ts
{
  ttlSeconds: 300,
  cacheNullResults: false, // optional; defaults to false
  nullTtlSeconds: 30, // optional; used when caching null; defaults to 60 seconds
  tags: [{ key: 'users', ttlSeconds: 300 }] // optional
}
```

Cached values are serialized as JSON and receive a small TTL jitter. The cache API accepts JSON-compatible values, so values must be plain JSON data rather than class instances. `Date` values serialize to ISO strings and return as strings, not `Date` objects; convert them after reading if needed. JSON serialization also omits `undefined` object properties and converts unsupported array entries to `null`. `undefined` loader results are never cached. Set `cacheNullResults: true` to cache `null` results and missing keys with an internal sentinel using `nullTtlSeconds` (60 seconds by default).

Negative caching applies to both `readThrough` and `readThroughMany` when enabled. If a record is created while its missing result is cached, reads can continue returning `null` until that entry expires. Use a short `nullTtlSeconds` and invalidate the key after creating the record when immediate visibility is required.

## `readThrough`

Reads one key. Calls `loader` only when the key is missing or contains invalid JSON.

```ts
const user = await this.cacheAside.readThrough(Namespaces.userById(id), () => this.userRepository.findById(id), {
  ttlSeconds: 300,
  cacheNullResults: true,
  nullTtlSeconds: 30
})
```

Use it for independent values with a normal cache-aside flow. Concurrent misses for the same key are not coordinated.

## `readThroughSingleFlight`

Works like `readThrough`, but concurrent misses for the same key and the same cache options in the same application instance share one loader execution. Calls with different cache options run separate loader executions so each applies its own cache policy.

```ts
const settings = await this.cacheAside.readThroughSingleFlight(
  'settings:public',
  () => this.settingsRepository.getPublicSettings(),
  { ttlSeconds: 600 }
)
```

Use it when a loader is expensive and several local requests can miss the same key simultaneously. It is not a distributed lock: separate application replicas can still load the same key concurrently.

## `readThroughMany`

Reads multiple keys with one `MGET`. The loader receives only missing keys and must return a `Map` keyed by the full cache key. The returned array preserves the input key order; a key not returned by the loader is `null`.

```ts
const keys = roleIds.map((id) => Namespaces.roleById(id))

const roles = await this.cacheAside.readThroughMany(
  keys,
  async (missingKeys) => {
    const ids = missingKeys.map((key) => key.replace(NamespacesKeys.roleById, ''))
    const found = await this.roleRepository.findIn({ id: ids })

    return new Map(found.map((role) => [Namespaces.roleById(role.id), role]))
  },
  { ttlSeconds: 600 }
)
```

Values returned by the loader and, when `cacheNullResults` is enabled, missing keys are written in one Redis transaction. Keys omitted from the loader's `Map` are treated as not found and returned as `null`; by default, these missing keys are not cached. Use it when multiple related records can be loaded in one database query.

## `invalidate`

Removes one key.

```ts
await this.cacheAside.invalidate(Namespaces.userById(userId))
```

Call it after a successful database write that changes the cached representation. It does not guarantee that later reads see the new value. See [Consistency](#consistency).

## `invalidateMany`

Removes several keys in one cache operation. An empty list is a no-op.

```ts
await this.cacheAside.invalidateMany(roleIds.map((id) => Namespaces.roleById(id)))
```

### Failure handling

`invalidate`, `invalidateMany` and `invalidateByTag` try the deletion up to 3 times. If all attempts fail, `onError` decides what happens:

| `onError`           | Result                             | Logging                                                   | Use it when                                    |
| ------------------- | ---------------------------------- | --------------------------------------------------------- | ---------------------------------------------- |
| `'throw'` (default) | rejects with `CacheAsideException` | Error logging is left to the caller's error handling     | stale data is not acceptable, e.g. permissions |
| `'ignore'`          | resolves                           | Logs a warning through the cache-aside logger             | stale data is tolerable until the TTL expires  |

```ts
await this.cacheAside.invalidate(`product:id:${productId}`, { onError: 'ignore' })
```

In both cases the old value may remain cached until its TTL expires. With `'throw'`, the database write has usually already happened, and throwing does not undo it.

## `invalidateByTag`

Removes all keys associated with a tag. Tags are registered when values are stored with `options.tags`.

```ts
await this.cacheAside.readThrough(Namespaces.roleById(role.id), () => role, {
  ttlSeconds: 600,
  tags: [{ key: `permission:id:${permissionId}`, ttlSeconds: 600 }]
})

await this.cacheAside.invalidateByTag(`permission:id:${permissionId}`)
```

The tag index expiration is extended to at least the lifetime of each tagged entry, so an index cannot expire while one of its entries is still live. This uses Redis `PEXPIRE NX` and `PEXPIRE GT` options and requires Redis 7.0 or newer. The Redis Lua script removes tagged keys and its tag index atomically. Large tag sets are unlinked in bounded batches.

## Failure behavior

- A cache read failure is logged and behaves as a cache miss.
- A cache write failure is logged, but the loader result is still returned.
- `invalidate`, `invalidateMany` and `invalidateByTag` reject after 3 failed
  attempts, unless `onError` is `'ignore'`.

The loader itself is not swallowed: its errors continue to the caller.

## Consistency

Invalidation removes what is cached at that moment. It does **not** cancel loads that are already in progress:

1. A read misses the cache and calls the loader.
2. The data changes and the key is invalidated.
3. The loader returns the old value, which is written back to the cache.

The old value is then served until its TTL (plus jitter) expires or the key is invalidated again. This applies to every read method and to `invalidateByTag`. With `readThroughSingleFlight`, a call made after the invalidation may also join the older load and receive the old value.

A failed invalidation has a similar effect: the old value stays until it expires, even when the error is thrown.

Do not rely on this cache for data that requires immediate consistency, such as instant permission revocation. If you cache such data, treat the TTL as the maximum time you accept it being stale after a successful write, and keep it short.

## Catalog example

Cache a product and its related categories with different TTLs:

```ts
const product = await this.cacheAside.readThrough(
  `product:id:${productId}`,
  () => this.productRepository.findById(productId),
  { ttlSeconds: 300, cacheNullResults: true, nullTtlSeconds: 30 }
)

if (!product) {
  return null
}

const categories = await this.cacheAside.readThroughMany(
  product.categoryIds.map((id) => `category:id:${id}`),
  async (missingKeys) => {
    const ids = missingKeys.map((key) => key.replace('category:id:', ''))
    const found = await this.categoryRepository.findIn({ id: ids })

    return new Map(found.map((category) => [`category:id:${category.id}`, category]))
  },
  { ttlSeconds: 600 }
)
```

When a product changes, invalidate `product:id:${productId}`. When a category changes, invalidate only its `category:id:${categoryId}` key.
