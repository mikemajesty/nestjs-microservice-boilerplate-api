/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache-aside.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type {
  CacheAsideInvalidateOptionsInput,
  CacheAsideJsonValue,
  CacheAsideReadThroughManyLoaderInput,
  CacheAsideReadThroughOptionsInput,
  CacheAsideSingleFlightOptionsInput
} from './types'

/**
 * Cache-aside with TTL-based expiration.
 *
 * Consistency: invalidation does NOT cancel loads already in progress.
 * A read that missed the cache before an invalidation may finish after it
 * and write the old value back. That value stays until its TTL (plus
 * jitter) expires, or until the next invalidation.
 *
 * Do not rely on this cache for data that requires immediate consistency,
 * such as instant permission revocation.
 */
export abstract class ICacheAsideAdapter {
  /**
   * Read-through cache lookup.
   *
   * Returns the cached value if present. On a MISS, runs the `loader`,
   * stores the result in cache, and returns it.
   *
   * No coordination between concurrent requests or application replicas:
   * every MISS triggers its own `loader` execution. Use
   * `readThroughSingleFlight` when concurrent calls for the same key
   * are expected and the `loader` is expensive.
   * A call made after an invalidation may still join a load started before
   * it and receive the old value.
   */
  abstract readThrough<T extends CacheAsideJsonValue>(
    key: string,
    loader: () => Promise<T | null | undefined> | T | null | undefined,
    options: CacheAsideReadThroughOptionsInput
  ): Promise<T | null | undefined>

  /**
   * Read-through cache lookup for multiple keys.
   *
   * Returns the cached values if present. On a MISS, runs the `loader`
   * for the missing keys, stores the results in cache, and returns them.
   *
   * The returned array maintains the order of the input keys, with `null`
   * for any key that could not be loaded. Null results and missing keys are
   * cached only when `cacheNullResults` is enabled.
   */
  abstract readThroughMany<T extends CacheAsideJsonValue>(
    keys: string[],
    loader: CacheAsideReadThroughManyLoaderInput<T>,
    options: CacheAsideReadThroughOptionsInput
  ): Promise<(T | null)[]>

  /**
   * Read-through cache lookup with single-flight protection.
   *
   * Returns the cached value if present. On a MISS, concurrent calls for
   * the same key within the same application instance share a single
   * `loader` execution; the remaining callers await its result.
   *
   * The single-flight coordination is **local to the instance** and is not
   * distributed across replicas. Each replica may still run the `loader`
   * once in parallel for the same key. This is a deliberate trade-off to
   * avoid the complexity and failure modes of a distributed lock.
   *
   * Calls for the same key share a load only when their cache options match.
   */
  abstract readThroughSingleFlight<T extends CacheAsideJsonValue>(
    key: string,
    loader: () => Promise<T | null | undefined> | T | null | undefined,
    options: CacheAsideSingleFlightOptionsInput
  ): Promise<T | null | undefined>

  /**
   * Invalidates a single cache key.
   *
   * Retries failures and, by default, rejects with `CacheAsideException` after
   * the final attempt. Set `onError: 'ignore'` to log and swallow the failure.
   * A resolved promise does not guarantee the key was removed.
   */
  abstract invalidate(key: string, options?: CacheAsideInvalidateOptionsInput): Promise<void>

  /**
   * Invalidates multiple cache keys in a single operation.
   *
   * No-op when the list is empty. Same failure and consistency behavior
   * as `invalidate`.
   */
  abstract invalidateMany(keys: string[], options?: CacheAsideInvalidateOptionsInput): Promise<void>

  /**
   * Invalidates every cache key associated with the given tag.
   *
   * Removal of the currently tracked keys is atomic, but loads still in
   * progress may write and tag old values afterwards. It uses the same retry
   * and `onError` behavior as `invalidate`.
   */
  abstract invalidateByTag(tag: string, options?: CacheAsideInvalidateOptionsInput): Promise<void>
}
