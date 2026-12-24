/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache-aside.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Injectable } from '@nestjs/common'

import { ILoggerAdapter } from '@/infra/logger'
import { WithErrorOperation } from '@/utils/decorators'
import { ApiExceptionOptions, ApiInternalServerException } from '@/utils/exception'
import { JitterUtils } from '@/utils/jitter'
import { SingleFlight } from '@/utils/single-flight'
import { AnyType } from '@/utils/types'

import { ICacheAdapter } from '../adapter'
import { ICacheAsideAdapter } from './adapter'
import type {
  CacheAsideJsonValue,
  CacheAsideReadThroughManyLoaderInput,
  CacheAsideReadThroughOptionsInput,
  CacheAsideSingleFlightOptionsInput
} from './types'

export const TAG_PREFIX = 'cache-aside:tag:'
export const DEFAULT_NULL_TTL_SECONDS = 60
export const NULL_SENTINEL = '__cache-aside:null__'
const CACHE_VALUE_ESCAPE_PREFIX = '__cache-aside:escaped-json:'
const LEGACY_NULL_SENTINEL = JSON.stringify(NULL_SENTINEL)

/**
 * Deletes all keys registered under a tag.
 *
 * Uses HKEYS + UNLINK instead of HGETALL + DEL:
 * - HKEYS returns only field names (the cache keys), not the values.
 * - UNLINK frees memory asynchronously, so a tag with many keys does not
 *   block the Redis event loop during deletion.
 *
 * Redis Lua limits the number of arguments passed to `unpack`, so keys are
 * unlinked in bounded batches.
 */
const INVALIDATE_BY_TAG_SCRIPT = `
  local keys = redis.call('HKEYS', KEYS[1])
  local batchSize = 7000
  for index = 1, #keys, batchSize do
    local batch = {}
    local last = math.min(index + batchSize - 1, #keys)
    for keyIndex = index, last do
      table.insert(batch, keys[keyIndex])
    end
    redis.call('UNLINK', unpack(batch))
  end
  redis.call('DEL', KEYS[1])
  return #keys
`

@Injectable()
@WithErrorOperation()
export class CacheAsideService implements ICacheAsideAdapter {
  private readonly singleFlight = new SingleFlight()

  constructor(
    private readonly logger: ILoggerAdapter,
    private readonly cache: ICacheAdapter
  ) {}

  async readThrough<T extends CacheAsideJsonValue>(
    key: string,
    loader: () => Promise<T | null | undefined> | T | null | undefined,
    options: CacheAsideReadThroughOptionsInput
  ): Promise<T | null | undefined> {
    const cached = await this.tryGetFromCache<T>(key)

    if (cached !== undefined) {
      return cached
    }

    return this.loadAndStore(key, loader, options)
  }

  async readThroughSingleFlight<T extends CacheAsideJsonValue>(
    key: string,
    loader: () => Promise<T | null | undefined> | T | null | undefined,
    options: CacheAsideSingleFlightOptionsInput
  ): Promise<T | null | undefined> {
    const cached = await this.tryGetFromCache<T>(key)
    if (cached !== undefined) return cached
    return this.getOrCreateInFlight(key, loader, options)
  }

  async readThroughMany<T extends CacheAsideJsonValue>(
    keys: string[],
    loader: CacheAsideReadThroughManyLoaderInput<T>,
    options: CacheAsideReadThroughOptionsInput
  ): Promise<(T | null)[]> {
    if (!keys.length) return []

    const uniqueKeys = [...new Set(keys)]
    const result = new Map<string, T | null>()
    const missing: string[] = []

    const raw = await this.safeMGet(uniqueKeys)
    this.collectFromCache(uniqueKeys, raw, result, missing)

    if (missing.length) {
      this.logger.debug({
        message: `Cache MISS keys`,
        metadata: { keys: missing, count: missing.length }
      })
      const loaded = await loader(missing)
      const storeOperations: CacheAsideStoreOperation[] = []

      for (const [key, value] of loaded) {
        if (value === undefined) {
          result.set(key, null)
          continue
        }

        result.set(key, value)

        const isNull = value === null
        if (isNull && !options.cacheNullResults) continue

        const ttlSeconds = isNull ? (options.nullTtlSeconds ?? DEFAULT_NULL_TTL_SECONDS) : options.ttlSeconds
        storeOperations.push(this.createStoreOperation(key, value, { ...options, ttlSeconds }))
      }

      for (const key of missing) {
        if (loaded.has(key)) continue

        result.set(key, null)
        if (!options.cacheNullResults) continue

        storeOperations.push(
          this.createStoreOperation(key, null, {
            ...options,
            ttlSeconds: options.nullTtlSeconds ?? DEFAULT_NULL_TTL_SECONDS
          })
        )
      }

      await this.storeMany(storeOperations)
    }

    return keys.map((key) => result.get(key) ?? null)
  }

  async invalidate(key: string): Promise<void> {
    await this.invalidateMany([key])
  }

  async invalidateMany(keys: string[]): Promise<void> {
    if (!keys?.length) return

    try {
      await this.cache.del(keys)

      this.logger.debug({
        message: `Cache INVALIDATE keys`,
        metadata: { keys, count: keys.length }
      })
    } catch (error) {
      this.logger.error(
        new CacheAsideException({
          message: `Error invalidating cache keys`,
          metadata: { keys, cause: error, code: 'CACHE_ASIDE_INVALIDATE_KEYS_FAILED' }
        })
      )
    }
  }

  async invalidateByTag(tag: string): Promise<void> {
    const tagKey = `${TAG_PREFIX}${tag}`

    try {
      const raw = await this.cache.eval({
        script: INVALIDATE_BY_TAG_SCRIPT,
        keys: [tagKey],
        args: []
      })

      const deleted = typeof raw === 'number' ? raw : 0

      this.logger.debug({
        message: `Cache INVALIDATE tag "${tag}"`,
        metadata: { tag, deleted }
      })
    } catch (error) {
      this.logger.error(
        new CacheAsideException({
          message: `Error invalidating tag "${tag}"`,
          metadata: { tag, cause: error, code: 'CACHE_ASIDE_INVALIDATE_TAG_FAILED' }
        })
      )
    }
  }

  private async safeMGet(keys: string[]): Promise<(string | null)[]> {
    try {
      return await this.cache.mGet(keys)
    } catch (error) {
      this.logger.error(
        new CacheAsideException({
          message: `Error fetching multiple cache keys`,
          metadata: { keys, cause: error, code: 'CACHE_ASIDE_MGET_FAILED' }
        })
      )

      return keys.map(() => null)
    }
  }

  private collectFromCache<T extends CacheAsideJsonValue>(
    keys: string[],
    raw: (string | null)[],
    result: Map<string, T | null>,
    missing: string[]
  ): void {
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]
      const value = raw[i]

      if (value === undefined || value === null) {
        missing.push(key)
        continue
      }

      if (this.isNullSentinel(value)) {
        result.set(key, null)
        continue
      }

      const parsed = this.parse<T>(key, value)

      if (parsed === undefined) {
        missing.push(key)
        continue
      }

      result.set(key, parsed)
    }
  }

  private async getOrCreateInFlight<T extends CacheAsideJsonValue>(
    key: string,
    loader: () => Promise<T | null | undefined> | T | null | undefined,
    options: CacheAsideSingleFlightOptionsInput
  ): Promise<T | null | undefined> {
    // Reads with different options must not share a load, so both are part of the flight key.
    // JSON keeps the composite unambiguous even when the cache key itself contains separators.
    const flightKey = JSON.stringify([key, this.getSingleFlightOptionsKey(options)])
    return this.singleFlight.run({ key: flightKey, operation: () => this.loadAndStore(key, loader, options) })
  }
  private getSingleFlightOptionsKey(options: CacheAsideSingleFlightOptionsInput): string {
    const cacheNullResults = options.cacheNullResults ?? false
    const metadata = {
      ttlSeconds: options.ttlSeconds,
      cacheNullResults,
      nullTtlSeconds: cacheNullResults ? (options.nullTtlSeconds ?? DEFAULT_NULL_TTL_SECONDS) : undefined,
      tagCount: options.tags?.length ?? 0
    }

    try {
      return JSON.stringify([
        options.ttlSeconds,
        cacheNullResults,
        cacheNullResults ? (options.nullTtlSeconds ?? DEFAULT_NULL_TTL_SECONDS) : null,
        options.tags?.map(({ key, ttlSeconds }) => [key, ttlSeconds]) ?? []
      ])
    } catch (error) {
      throw new CacheAsideException({
        message: 'Unable to serialize cache options for single-flight coordination',
        metadata: {
          operation: `${this.constructor.name}.getSingleFlightOptionsKey`,
          details: ['Cache options could not be serialized to coordinate concurrent requests'],
          metadata,
          cause: error,
          code: 'CACHE_ASIDE_SINGLE_FLIGHT_OPTIONS_SERIALIZATION_FAILED'
        }
      })
    }
  }

  private async loadAndStore<T extends CacheAsideJsonValue>(
    key: string,
    loader: () => Promise<T | null | undefined> | T | null | undefined,
    options: CacheAsideReadThroughOptionsInput
  ): Promise<T | null | undefined> {
    const value = await loader()

    if (value === undefined || (value === null && !options.cacheNullResults)) {
      return value
    }

    const isNull = value === null
    const ttlSeconds = isNull ? (options.nullTtlSeconds ?? DEFAULT_NULL_TTL_SECONDS) : options.ttlSeconds

    await this.storeMany([this.createStoreOperation(key, value, { ...options, ttlSeconds })])

    return value
  }

  private createStoreOperation<T extends CacheAsideJsonValue>(
    key: string,
    value: T | null,
    options: CacheAsideReadThroughOptionsInput & { ttlSeconds: number }
  ): CacheAsideStoreOperation {
    const isNull = value === null
    const ttlSecondsWithJitter = JitterUtils.applyTtl(options.ttlSeconds)
    const ttlMs = ttlSecondsWithJitter * 1000
    const encodedValue = isNull ? NULL_SENTINEL : this.serializeCachedValue(value)
    const commands: Array<[string, ...AnyType[]]> = [['set', key, encodedValue, 'PX', ttlMs]]

    if (options.tags?.length) {
      for (const tag of options.tags) {
        const tagKey = `${TAG_PREFIX}${tag.key}`
        const tagTtlMs = Math.max(JitterUtils.applyTtl(tag.ttlSeconds) * 1000, ttlMs)

        commands.push(['hSet', tagKey, key, '1'])
        commands.push(['pExpire', tagKey, tagTtlMs, 'NX'])
        commands.push(['pExpire', tagKey, tagTtlMs, 'GT'])
      }
    }

    return {
      commands,
      key,
      metadata: {
        isNull,
        key,
        tags: options.tags,
        ttlSeconds: ttlSecondsWithJitter
      }
    }
  }

  private serializeCachedValue(value: unknown): string {
    const serialized = JSON.stringify(value)
    if (serialized === undefined) throw new CacheAsideException({ message: 'Cache value is not JSON-serializable' })
    return serialized === LEGACY_NULL_SENTINEL ? `${CACHE_VALUE_ESCAPE_PREFIX}${serialized}` : serialized
  }

  private isNullSentinel(value: string): boolean {
    return value === NULL_SENTINEL || value === LEGACY_NULL_SENTINEL
  }

  private async storeMany(operations: CacheAsideStoreOperation[]): Promise<void> {
    if (!operations.length) return

    try {
      await this.cache.multiExec(operations.flatMap((operation) => operation.commands))

      for (const operation of operations) {
        this.logger.debug({
          message: `Cache SET for key "${operation.key}"`,
          metadata: operation.metadata
        })
      }
    } catch (error) {
      this.logger.error(
        new CacheAsideException({
          message: `Error writing cache keys`,
          metadata: {
            keys: operations.map((operation) => operation.key),
            cause: error,
            code: 'CACHE_ASIDE_STORE_FAILED'
          }
        })
      )
    }
  }

  private async tryGetFromCache<T extends CacheAsideJsonValue>(key: string): Promise<T | null | undefined> {
    try {
      const cached = await this.cache.get(key)

      if (cached === undefined || cached === null) {
        this.logger.debug({
          message: `Cache MISS for key "${key}"`,
          metadata: { key }
        })

        return undefined
      }

      // Raw sentinel values represent cached nulls. Legacy null entries stored
      // the JSON-encoded sentinel; new writes escape a matching user value.
      if (this.isNullSentinel(cached)) {
        this.logger.debug({
          message: `Cache HIT (null) for key "${key}"`,
          metadata: { key }
        })

        return null as T
      }

      const parsed = this.parse<T>(key, cached)

      if (parsed === undefined) {
        return undefined
      }

      this.logger.debug({
        message: `Cache HIT for key "${key}"`,
        metadata: { key }
      })

      return parsed
    } catch (error) {
      this.logger.error(
        new CacheAsideException({
          message: `Error reading cache key "${key}"`,
          metadata: { key, cause: error, code: 'CACHE_ASIDE_GET_FAILED' }
        })
      )

      return undefined
    }
  }

  private parse<T extends CacheAsideJsonValue>(key: string, value: string): T | undefined {
    try {
      const serialized = value.startsWith(CACHE_VALUE_ESCAPE_PREFIX)
        ? value.slice(CACHE_VALUE_ESCAPE_PREFIX.length)
        : value
      return JSON.parse(serialized) as T
    } catch (error) {
      this.logger.warn({
        message: `Failed to parse cached value for key "${key}", treating as MISS`,
        metadata: {
          key,
          cause: error
        }
      })

      return undefined
    }
  }
}

type CacheAsideStoreOperation = {
  commands: Array<[string, ...AnyType[]]>
  key: string
  metadata: {
    isNull: boolean
    key: string
    tags: CacheAsideReadThroughOptionsInput['tags']
    ttlSeconds: number
  }
}

export class CacheAsideException extends ApiInternalServerException {
  constructor({ message, metadata }: ApiExceptionOptions) {
    super({
      message,
      metadata
    })
  }
}
