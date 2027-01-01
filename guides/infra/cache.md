# Cache

## Providers and layout

`ICacheAdapter` is the Nest provider token shared by the Redis and memory implementations. Import one provider module in a module that consumes the cache.

```text
src/infra/cache/
├── adapter.ts       # Shared cache contract
├── types.ts         # Shared Zod schemas and inferred input types
├── memory/          # node-cache implementation and memory-specific schemas
├── redis/           # ioredis implementation and Redis-specific schemas
└── aside/           # Cache-aside API, with its own adapter
```

- `CacheRedisModule` provides `CacheRedisService` for distributed caching.
- `CacheMemoryModule` provides `CacheMemoryService` for process-local caching.

The service and module names use the same `CacheRedis` / `CacheMemory` prefix. The cache-aside API is separate and is documented by its own adapter.

## Set input and options

`set` takes one object so the complete operation can be validated by `@ValidateSchema`:

```typescript
await cache.set({
  key: 'session:123',
  value: 'token-id'
})
```

Set configuration schemas live with their provider and infer their TypeScript types:

```typescript
import type { CacheRedisSetConfigInput } from '@/infra/cache/redis'
import type { CacheMemorySetConfigInput } from '@/infra/cache/memory'

const redisConfig: CacheRedisSetConfigInput = { ttlMilliseconds: 30_000 }
const memoryConfig: CacheMemorySetConfigInput = { ttlSeconds: 30 }
```

Redis accepts `ttlSeconds` or `ttlMilliseconds`, but not both. These names map internally to Redis `EX` and `PX`; callers do not need to know those command flags. Memory accepts `ttlSeconds`.

The config schemas reject unknown fields and invalid TTLs. The implementation validates the full input before writing. Tests should generate valid inputs with `Schema.mock(CacheRedisSetSchema)` or `Schema.mock(CacheMemorySetSchema)` and override scenario-specific fields.

## Common operations

```typescript
await cache.set({ key: 'user:123', value: JSON.stringify(user) })
const user = await cache.get('user:123') // string or null when missing
const exists = await cache.has('user:123')
const deleted = await cache.del('user:123') // true if a key was removed
```

`getTtl(key)` returns the remaining lifetime in milliseconds. It returns `undefined` when the key is missing or has no expiration. `pExpire(key, milliseconds)` sets an expiration and returns whether the key existed.

`mSet` accepts `{ key, val, ttl? }` entries. Both providers serialize non-string values consistently. `mGet` returns the values in the requested key order, using `null` for missing keys.

## Redis-specific operations

The shared adapter also exposes Redis-specific operations for existing consumers. The memory implementation keeps these methods and throws `ApiNotImplementedException` when they are called:

- `hGet`, `hSet`, `hGetAll`
- `setMulti`, `multiExec`, `eval`
- `setIfAbsent`

`setIfAbsent({ key, value, ttlSeconds })` stores the value only if the key is absent and returns a boolean. Use `CacheSetIfAbsentSchema` to generate valid test data. Choose Redis when an operation in this list is required.

`ping()` returns `PONG` when the provider is healthy. Redis logs connectivity
errors and returns `DOWN` when its health check fails; the in-process memory
provider returns `PONG`.

## Provider modules

```typescript
@Module({ imports: [CacheRedisModule] })
export class FeatureModule {}
```

For a local or test-only in-memory provider:

```typescript
@Module({ imports: [CacheMemoryModule] })
export class FeatureModule {}
```

`CacheMemoryService.connect()` accepts `CacheMemoryConnectConfigInput`, inferred from `CacheMemoryConnectConfigSchema`. `CacheMemoryModule` uses the service defaults unless configured directly.

## Tests

Use real Redis through `TestRedisContainer` in integration tests. The memory service uses a real `node-cache` instance in unit tests. Build valid option values from their Zod schemas with `Schema.mock`; use intentionally invalid values for validation cases.
