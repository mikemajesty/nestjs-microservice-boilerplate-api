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

export type CacheAsideInvalidateOptionsInput = {
  /**
   * What to do when the key is still not removed after all retry attempts.
   *
   * - `'throw'` (default): logs an error and rejects with `CacheAsideException`.
   *   Use when stale data is not acceptable, e.g. roles and permissions.
   * - `'ignore'`: logs a warning and resolves.
   *   Use when stale data is tolerable until the TTL expires, e.g. a product name.
   *
   * Neither mode removes the key: the old value may be served until its TTL
   * expires. Throwing does not undo a database write that already happened.
   */
  readonly onError?: 'throw' | 'ignore'
}
