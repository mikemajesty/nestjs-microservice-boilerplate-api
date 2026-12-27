/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache-aside.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import type { ICacheAdapter } from '@/infra/cache'
import { ApiServiceUnavailableException } from '@/utils/exception'
import { MockInfraUtils, MockUtils, TestUtils } from '@/utils/test'
import { TestRedisContainer } from '@/utils/test/e2e'

import { CacheAsideException, CacheAsideService, NULL_SENTINEL, TAG_PREFIX } from '../service'

type CachedRole = {
  id: string
  permissions: string[]
}

const controlledLoader = <T>() => {
  let resolve: (value: T) => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  let markStarted: () => void = () => undefined
  const started = new Promise<void>((resolveStarted) => {
    markStarted = resolveStarted
  })
  const loader = TestUtils.mockImplementation<Promise<T>>(
    () =>
      new Promise<T>((resolveLoad, rejectLoad) => {
        resolve = resolveLoad
        reject = rejectLoad
        markStarted()
      })
  )

  return { loader, started, resolve: (value: T) => resolve(value), reject: (error: Error) => reject(error) }
}

describe(CacheAsideService.name, () => {
  const ttlSeconds = 60
  const redisContainer = new TestRedisContainer()
  const databaseError = new ApiServiceUnavailableException({ message: 'database unavailable' })

  let cache: ICacheAdapter
  let service: CacheAsideService

  const redis = () => redisContainer.getClient()

  beforeAll(async () => {
    await redisContainer.start()
    cache = redisContainer.getCache()
    service = new CacheAsideService({ logger: MockInfraUtils.Logger(), cache })
  })

  afterEach(async () => {
    TestUtils.restoreMocks()
    await redis().flushdb()
  })

  afterAll(async () => {
    await redisContainer.close()
  })

  test('when a key is invalidated during a load, currently stores the stale value', async () => {
    const key = 'role:id:race'
    const stale: CachedRole = { id: '1', permissions: ['v1'] }
    const { loader, started, resolve } = controlledLoader<CachedRole>()

    const pending = service.readThrough(key, loader, { ttlSeconds })
    await started
    await service.invalidate(key)
    resolve(stale)
    await pending

    expect(await redis().get(key)).toBe(JSON.stringify(stale))
  })

  test('when Redis refuses the deletion and errors are ignored, should resolve and keep the key', async () => {
    const key = 'role:id:ignored-failure'
    await redis().set(key, JSON.stringify({ id: key }))
    const del = TestUtils.spyOn(cache, 'del')
    await redis().config('SET', 'min-replicas-to-write', '1')

    try {
      await expect(service.invalidate(key, { onError: 'ignore' })).resolves.toBeUndefined()
      expect(del).toHaveBeenCalledTimes(3)
      expect(await redis().get(key)).not.toBeNull()
    } finally {
      await redis().config('SET', 'min-replicas-to-write', '0')
    }
  })

  test('when Redis refuses the deletion, should reject the invalidation', async () => {
    const key = 'role:id:permanent-failure'
    await redis().set(key, JSON.stringify({ id: key }))
    await redis().config('SET', 'min-replicas-to-write', '1')

    try {
      await expect(service.invalidate(key)).rejects.toThrow(CacheAsideException)
      expect(await redis().get(key)).not.toBeNull()
    } finally {
      await redis().config('SET', 'min-replicas-to-write', '0')
    }
  })

  test('when a deletion fails once, should retry and remove the key', async () => {
    const key = 'role:id:transient-failure'
    await redis().set(key, JSON.stringify({ id: key }))
    const del = TestUtils.spyOn(cache, 'del').mockRejectedValueOnce(databaseError)

    await expect(service.invalidate(key)).resolves.toBeUndefined()

    expect(del).toHaveBeenCalledTimes(2)
    expect(await redis().get(key)).toBeNull()
  })

  test('when multiple keys miss, should persist them in one transaction and reuse them on the next read', async () => {
    const keys = ['role:id:1', 'role:id:2', 'role:id:3']
    const values: CachedRole[] = keys.map((key) => ({ id: key.replace('role:id:', ''), permissions: ['user:read'] }))
    const loader = TestUtils.mockResolvedValue<Map<string, CachedRole>>(
      new Map(keys.map((key, index) => [key, values[index]]))
    )
    const cachedLoader = TestUtils.mockResolvedValue<Map<string, CachedRole>>(new Map())
    const monitor = await redis().monitor()
    const monitoredCommands: string[] = []
    const pingObserved = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(TestUtils.assertionError('Redis PING was not observed')), 1_000)
      monitor.on('monitor', (_timestamp, args) => {
        const command = args[0]?.toLowerCase()
        if (command) {
          monitoredCommands.push(command)
        }
        if (command === 'ping') {
          clearTimeout(timeout)
          resolve()
        }
      })
    })

    try {
      await expect(service.readThroughMany(keys, loader, { ttlSeconds })).resolves.toEqual(values)
      // PING marks the end of the commands sent by readThroughMany in the monitor stream.
      await redis().ping()
      await expect(pingObserved).resolves.toBeUndefined()
      expect(monitoredCommands.filter((command) => command === 'exec')).toHaveLength(1)
      expect(await redis().mget(...keys)).toEqual(values.map((value) => JSON.stringify(value)))

      await expect(service.readThroughMany(keys, cachedLoader, { ttlSeconds })).resolves.toEqual(values)
      expect(cachedLoader).not.toHaveBeenCalled()
    } finally {
      monitor.disconnect()
    }
  })

  test('when input keys contain duplicates, should load unique keys and preserve repeated result positions', async () => {
    const keys = ['role:id:1', 'role:id:2', 'role:id:1']
    const first: CachedRole = { id: '1', permissions: ['user:read'] }
    const second: CachedRole = { id: '2', permissions: ['user:write'] }
    const loader = TestUtils.mockResolvedValue<Map<string, CachedRole>>(
      new Map([
        [keys[0], first],
        [keys[1], second]
      ])
    )

    await expect(service.readThroughMany(keys, loader, { ttlSeconds })).resolves.toEqual([first, second, first])
    TestUtils.expectToHaveBeenCalledWith(loader, [keys[0], keys[1]])
    expect(await redis().mget(keys[0], keys[1])).toEqual([JSON.stringify(first), JSON.stringify(second)])
  })
  test('when a real value equals the null sentinel, should cache and return the value rather than null', async () => {
    const key = 'role:id:sentinel-value'
    const loader = TestUtils.mockResolvedValue<string>(NULL_SENTINEL)

    await expect(service.readThrough(key, loader, { ttlSeconds })).resolves.toBe(NULL_SENTINEL)
    expect(await redis().get(key)).not.toBe(NULL_SENTINEL)
    await expect(service.readThrough(key, loader, { ttlSeconds })).resolves.toBe(NULL_SENTINEL)
    expect(loader).toHaveBeenCalledTimes(1)
  })
  test('when a legacy JSON-encoded null sentinel is cached, should return null', async () => {
    const key = 'role:id:legacy-null'
    await redis().set(key, JSON.stringify(NULL_SENTINEL))

    await expect(service.readThrough(key, () => ({ id: key }), { ttlSeconds })).resolves.toBeNull()
  })
  test('when some keys are cached, should load only missing keys and preserve input order', async () => {
    const keys = ['role:id:1', 'role:id:2', 'role:id:3']
    const cachedFirst: CachedRole = { id: '1', permissions: ['user:read'] }
    const loadedSecond: CachedRole = { id: '2', permissions: ['user:write'] }
    const cachedThird: CachedRole = { id: '3', permissions: ['user:delete'] }
    const loader = TestUtils.mockResolvedValue<Map<string, CachedRole>>(new Map([[keys[1], loadedSecond]]))
    await redis().mset(keys[0], JSON.stringify(cachedFirst), keys[2], JSON.stringify(cachedThird))

    await expect(service.readThroughMany(keys, loader, { ttlSeconds })).resolves.toEqual([
      cachedFirst,
      loadedSecond,
      cachedThird
    ])

    TestUtils.expectToHaveBeenCalledWith(loader, [keys[1]])

    expect(await redis().mget(...keys)).toEqual([
      JSON.stringify(cachedFirst),
      JSON.stringify(loadedSecond),
      JSON.stringify(cachedThird)
    ])
  })

  test('when null caching is enabled, should cache keys not found by the loader and reuse them', async () => {
    const keys = ['role:id:1', 'role:id:2', 'role:id:3']
    const foundRole: CachedRole = { id: '2', permissions: ['user:read'] }
    const options = { ttlSeconds, nullTtlSeconds: 5, cacheNullResults: true }
    const loader = TestUtils.mockResolvedValue<Map<string, CachedRole>>(new Map([[keys[1], foundRole]]))

    await expect(service.readThroughMany(keys, loader, options)).resolves.toEqual([null, foundRole, null])

    expect(await redis().mget(...keys)).toEqual([NULL_SENTINEL, JSON.stringify(foundRole), NULL_SENTINEL])
    expect(await redis().pttl(keys[0])).toBeLessThanOrEqual(5_000)
    expect(await redis().pttl(keys[2])).toBeLessThanOrEqual(5_000)

    await expect(service.readThroughMany(keys, loader, options)).resolves.toEqual([null, foundRole, null])
    expect(loader).toHaveBeenCalledTimes(1)
  })

  test('when null caching is disabled, should not cache keys not found by the loader', async () => {
    const key = 'role:id:missing'
    const loader = TestUtils.mockResolvedValue<Map<string, CachedRole>>(new Map())

    await expect(service.readThroughMany([key], loader, { ttlSeconds })).resolves.toEqual([null])
    expect(await redis().get(key)).toBeNull()

    await expect(service.readThroughMany([key], loader, { ttlSeconds })).resolves.toEqual([null])
    expect(loader).toHaveBeenCalledTimes(2)
  })

  test('when null caching is enabled, should cache a sentinel and reload after expiration', async () => {
    const key = 'user:id:missing'
    const options = { ttlSeconds, nullTtlSeconds: 1, cacheNullResults: true }
    const loader = TestUtils.mockResolvedValue<CachedRole | null>(null)

    await expect(service.readThrough(key, loader, options)).resolves.toBeNull()
    expect(await redis().get(key)).toBe(NULL_SENTINEL)
    expect(await redis().pttl(key)).toBeGreaterThan(0)

    await expect(service.readThrough(key, loader, options)).resolves.toBeNull()
    expect(loader).toHaveBeenCalledTimes(1)

    // Real Redis expiration: waits past the 1s null TTL.
    await new Promise((resolve) => setTimeout(resolve, 1_100))

    await expect(service.readThrough(key, loader, options)).resolves.toBeNull()
    expect(loader).toHaveBeenCalledTimes(2)
  })

  test('when cached JSON is corrupted, should reload and replace it with the loaded value', async () => {
    const key = `role:id:${MockUtils.UUID()}`
    const loaded: CachedRole = { id: '1', permissions: ['user:read'] }
    await redis().set(key, '{invalid-json')

    await expect(service.readThrough(key, () => loaded, { ttlSeconds })).resolves.toEqual(loaded)

    expect(await redis().get(key)).toBe(JSON.stringify(loaded))
  })

  test('when a batch contains null sentinels and corrupted values, should reload only corrupted values', async () => {
    const keys = ['role:id:cached', 'role:id:null', 'role:id:corrupted']
    const cached: CachedRole = { id: 'cached', permissions: ['user:read'] }
    const reloaded: CachedRole = { id: 'corrupted', permissions: ['user:write'] }
    const loader = TestUtils.mockResolvedValue<Map<string, CachedRole>>(new Map([[keys[2], reloaded]]))
    await redis().mset(
      keys[0],
      JSON.stringify(cached),
      keys[1],
      JSON.stringify(NULL_SENTINEL),
      keys[2],
      '{invalid-json'
    )

    await expect(service.readThroughMany(keys, loader, { ttlSeconds })).resolves.toEqual([cached, null, reloaded])

    TestUtils.expectToHaveBeenCalledWith(loader, [keys[2]])
    expect(await redis().mget(...keys)).toEqual([
      JSON.stringify(cached),
      JSON.stringify(NULL_SENTINEL),
      JSON.stringify(reloaded)
    ])
  })

  test('when a loader returns undefined, should not persist a cache value', async () => {
    const key = 'role:id:undefined'

    await expect(service.readThrough(key, () => undefined, { ttlSeconds })).resolves.toBeUndefined()

    expect(await redis().get(key)).toBeNull()
  })

  test('when single-flight reads run concurrently, should share one loader execution', async () => {
    const key = `role:id:${MockUtils.UUID()}`
    const loaded: CachedRole = { id: '1', permissions: ['user:read'] }
    const { loader, started, resolve } = controlledLoader<CachedRole>()

    const first = service.readThroughSingleFlight(key, loader, { ttlSeconds })
    const second = service.readThroughSingleFlight(key, loader, { ttlSeconds })
    await started
    resolve(loaded)

    await expect(Promise.all([first, second])).resolves.toEqual([loaded, loaded])
    expect(loader).toHaveBeenCalledTimes(1)
    expect(await redis().get(key)).toBe(JSON.stringify(loaded))
  })

  test('when a single-flight loader fails, should reject every concurrent read with the same error', async () => {
    const key = `role:id:${MockUtils.UUID()}`
    const { loader, started, reject } = controlledLoader<CachedRole>()
    const originalGet = cache.get.bind(cache)
    let completedCacheReads = 0
    let resolveBothCacheReads: () => void = () => undefined
    const bothCacheReads = new Promise<void>((resolve, rejectReads) => {
      const timeout = setTimeout(
        () => rejectReads(TestUtils.assertionError('Both cache misses did not complete within 5 seconds')),
        5_000
      )
      resolveBothCacheReads = () => {
        clearTimeout(timeout)
        resolve()
      }
    })

    // Keep the real Redis GET; observe both misses so the test rejects only after both callers can join the flight.
    TestUtils.spyOn(cache, 'get').mockImplementation(async (cacheKey: string | number) => {
      const value = await originalGet(cacheKey)
      if (String(cacheKey) === key && ++completedCacheReads === 2) resolveBothCacheReads()
      return value
    })

    const first = service.readThroughSingleFlight(key, loader, { ttlSeconds })
    const second = service.readThroughSingleFlight(key, loader, { ttlSeconds })
    await Promise.all([started, bothCacheReads])
    await new Promise<void>((resolve) => setImmediate(resolve))
    reject(databaseError)

    await expect(first).rejects.toThrow(ApiServiceUnavailableException)
    await expect(second).rejects.toThrow(ApiServiceUnavailableException)
    expect(loader).toHaveBeenCalledTimes(1)
    expect(completedCacheReads).toBe(2)
    expect(await redis().get(key)).toBeNull()
  })

  test('when a single-flight loader fails, should allow a subsequent load', async () => {
    const key = `role:id:${MockUtils.UUID()}`
    const loaded: CachedRole = { id: '1', permissions: ['user:read'] }
    const loader = TestUtils.mockRejectedValueOnce<CachedRole>(databaseError).mockResolvedValueOnce(loaded)

    await expect(service.readThroughSingleFlight(key, loader, { ttlSeconds })).rejects.toThrow(
      ApiServiceUnavailableException
    )
    await expect(service.readThroughSingleFlight(key, loader, { ttlSeconds })).resolves.toEqual(loaded)

    expect(loader).toHaveBeenCalledTimes(2)
    expect(await redis().get(key)).toBe(JSON.stringify(loaded))
  })

  test('when single-flight reads use different keys, should run one loader per key', async () => {
    const firstKey = `role:id:${MockUtils.UUID()}`
    const secondKey = `role:id:${MockUtils.UUID()}`
    const firstRole: CachedRole = { id: '1', permissions: ['user:read'] }
    const secondRole: CachedRole = { id: '2', permissions: ['user:read'] }
    const firstLoader = controlledLoader<CachedRole>()
    const secondLoader = controlledLoader<CachedRole>()
    // Fails fast instead of hanging until the Jest timeout if the keys end up sharing one loader.
    let guardTimer: NodeJS.Timeout | undefined
    const sharedLoaderDetected = new Promise<never>((_resolve, reject) => {
      guardTimer = setTimeout(
        () => reject(TestUtils.assertionError('second loader never started: different keys shared one execution')),
        6_000
      )
    })

    const first = service.readThroughSingleFlight(firstKey, firstLoader.loader, { ttlSeconds })
    const second = service.readThroughSingleFlight(secondKey, secondLoader.loader, { ttlSeconds })
    await Promise.race([Promise.all([firstLoader.started, secondLoader.started]), sharedLoaderDetected]).finally(() =>
      clearTimeout(guardTimer)
    )
    firstLoader.resolve(firstRole)
    secondLoader.resolve(secondRole)

    await expect(Promise.all([first, second])).resolves.toEqual([firstRole, secondRole])
    expect(firstLoader.loader).toHaveBeenCalledTimes(1)
    expect(secondLoader.loader).toHaveBeenCalledTimes(1)
  })

  test('when separate service instances read concurrently, should preserve a consistent cached value', async () => {
    const key = 'role:id:concurrent'
    const loaded: CachedRole = { id: 'concurrent', permissions: ['user:read'] }
    const otherService = new CacheAsideService({ logger: MockInfraUtils.Logger(), cache })
    const loader = TestUtils.mockResolvedValue<CachedRole>(loaded)

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        (index % 2 === 0 ? service : otherService).readThroughSingleFlight(key, loader, { ttlSeconds })
      )
    )

    expect(results).toEqual(Array.from({ length: 20 }, () => loaded))
    // Single flight is per instance: each service runs the loader once.
    expect(loader).toHaveBeenCalledTimes(2)
    expect(await redis().get(key)).toBe(JSON.stringify(loaded))
  })

  test('when a key is invalidated after a single-flight read, should load the fresh value', async () => {
    const key = `role:id:${MockUtils.UUID()}`
    const firstVersion: CachedRole = { id: '1', permissions: ['v1'] }
    const secondVersion: CachedRole = { id: '1', permissions: ['v2'] }
    const loader = TestUtils.mockResolvedValueOnce<CachedRole>(firstVersion).mockResolvedValueOnce(secondVersion)

    await expect(service.readThroughSingleFlight(key, loader, { ttlSeconds })).resolves.toEqual(firstVersion)
    await service.invalidate(key)

    await expect(service.readThroughSingleFlight(key, loader, { ttlSeconds })).resolves.toEqual(secondVersion)
    expect(loader).toHaveBeenCalledTimes(2)
  })

  test('when invalidating a key, should remove its Redis value', async () => {
    const key = `role:id:${MockUtils.UUID()}`
    await redis().set(key, JSON.stringify({ id: key }))

    await service.invalidate(key)

    expect(await redis().get(key)).toBeNull()
  })

  test('when invalidating multiple keys, should remove all their Redis values', async () => {
    const keys = ['role:id:1', 'role:id:2']
    await redis().mset(...keys.flatMap((key) => [key, JSON.stringify({ id: key })]))

    await service.invalidateMany(keys)

    expect(await redis().mget(...keys)).toEqual([null, null])
  })

  test('when invalidating a tag, should remove only entries associated with it', async () => {
    const taggedKeys = ['role:id:1', 'role:id:2']
    const retainedKey = 'role:id:3'
    const tag = 'permission:id:1'
    const otherTag = 'permission:id:2'
    for (const key of taggedKeys) {
      await service.readThrough(key, () => ({ id: key }), { ttlSeconds, tags: [{ key: tag, ttlSeconds: 2 }] })
    }
    await service.readThrough(retainedKey, () => ({ id: retainedKey }), {
      ttlSeconds,
      tags: [{ key: otherTag, ttlSeconds: 2 }]
    })

    expect(await redis().hgetall(`${TAG_PREFIX}${tag}`)).toEqual({ [taggedKeys[0]]: '1', [taggedKeys[1]]: '1' })
    expect(await redis().pttl(`${TAG_PREFIX}${tag}`)).toBeLessThanOrEqual(ttlSeconds * 1_100)
    expect(await redis().pttl(`${TAG_PREFIX}${tag}`)).toBeGreaterThan(0)

    await service.invalidateByTag(tag)

    expect(await redis().mget(...taggedKeys, retainedKey)).toEqual([null, null, JSON.stringify({ id: retainedKey })])
    expect(await redis().exists(`${TAG_PREFIX}${tag}`)).toBe(0)
    expect(await redis().hgetall(`${TAG_PREFIX}${otherTag}`)).toEqual({ [retainedKey]: '1' })
  })

  test('when invalidating an unknown tag, should leave unrelated values untouched', async () => {
    const retainedKey = 'role:id:retained'
    const unknownTag = 'permission:id:missing'
    await redis().set(retainedKey, JSON.stringify({ id: retainedKey }))

    await expect(service.invalidateByTag(unknownTag)).resolves.toBeUndefined()

    expect(await redis().get(retainedKey)).toBe(JSON.stringify({ id: retainedKey }))
    expect(await redis().exists(`${TAG_PREFIX}${unknownTag}`)).toBe(0)
  })

  test('when a tag has more keys than the Redis Lua unpack limit, should invalidate all of them', async () => {
    const tag = 'permission:id:large'
    const tagKey = `${TAG_PREFIX}${tag}`
    const keys = Array.from({ length: 8_001 }, (_, index) => `role:id:large:${index}`)
    const pipeline = redis().pipeline()
    for (const key of keys) {
      pipeline.set(key, '1')
      pipeline.hset(tagKey, key, '1')
    }
    await pipeline.exec()

    await service.invalidateByTag(tag)

    expect(await redis().exists(keys[0], keys[7_000], keys.at(-1)!)).toBe(0)
    expect(await redis().exists(tagKey)).toBe(0)
  })

  test('when a short-lived entry shares a tag with a long-lived entry, tag invalidation should remove both', async () => {
    const longLivedKey = 'role:id:long-lived'
    const shortLivedKey = 'role:id:short-lived'
    const tag = 'permission:id:ttl'
    const tagKey = `${TAG_PREFIX}${tag}`

    await service.readThrough(longLivedKey, () => ({ id: longLivedKey }), {
      ttlSeconds: 20,
      tags: [{ key: tag, ttlSeconds: 20 }]
    })
    await service.readThrough(shortLivedKey, () => ({ id: shortLivedKey }), {
      ttlSeconds: 1,
      tags: [{ key: tag, ttlSeconds: 1 }]
    })

    expect(await redis().pttl(shortLivedKey)).toBeGreaterThan(0)
    expect(await redis().pttl(tagKey)).toBeGreaterThan(await redis().pttl(shortLivedKey))

    await new Promise((resolve) => setTimeout(resolve, 1_100))
    expect(await redis().exists(shortLivedKey)).toBe(0)
    expect(await redis().exists(tagKey)).toBe(1)

    await service.invalidateByTag(tag)

    expect(await redis().exists(longLivedKey)).toBe(0)
    expect(await redis().exists(tagKey)).toBe(0)
  })
})
