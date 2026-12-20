/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache-aside.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
export type CacheAsideJsonValue =
  string | number | boolean | null | CacheAsideJsonValue[] | { [key: string]: CacheAsideJsonValue }

export type CacheAsideReadThroughOptionsInput = {
  ttlSeconds: number
  /** Whether to cache null results and missing keys from `readThroughMany`. Defaults to false. */
  cacheNullResults?: boolean
  /** Lifetime of a cached null value in seconds. Defaults to 60 seconds. */
  nullTtlSeconds?: number
  tags?: { key: string; ttlSeconds: number }[]
}

export type CacheAsideSingleFlightOptionsInput = CacheAsideReadThroughOptionsInput

/**
 * Loader for `readThroughMany`. Receives the cache keys that missed and returns
 * a map keyed by the full cache key. Missing map entries are treated as null.
 */
export type CacheAsideReadThroughManyLoaderInput<T extends CacheAsideJsonValue> = (
  missingKeys: string[]
) => Promise<Map<string, T | undefined>> | Map<string, T | undefined>
