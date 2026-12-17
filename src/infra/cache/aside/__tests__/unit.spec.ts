/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache-aside.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import type { ICacheAdapter } from '@/infra/cache'
import type { ILoggerAdapter } from '@/infra/logger'
import { ApiServiceUnavailableException } from '@/utils/exception'
import { JitterUtils } from '@/utils/jitter'
import { MockInfraUtils, TestUtils } from '@/utils/test'

import { CacheAsideException, CacheAsideService, DEFAULT_NULL_TTL_SECONDS, NULL_SENTINEL, TAG_PREFIX } from '../service'

describe(CacheAsideService.name, () => {
  const key = 'role:id:1'
  const ttlSeconds = 60
  const loaded = { id: '1' }
  const cachedNull = NULL_SENTINEL
  const redisError = new ApiServiceUnavailableException({ message: 'Redis unavailable' })

  // Removes the random jitter so the written TTLs are deterministic.
  const keepTtl = () => TestUtils.spyOn(JitterUtils, 'applyTtl').mockImplementation((ttl) => ttl)

  let logger: ILoggerAdapter
  let cache: ICacheAdapter
  let service: CacheAsideService

  beforeEach(() => {
    logger = MockInfraUtils.Logger()
    cache = MockInfraUtils.Cache()
    service = new CacheAsideService(logger, cache)
  })

  afterEach(() => {
    TestUtils.restoreMocks()
  })

  test('when the value is cached, should return it without loading', async () => {
    const loader = TestUtils.mockResolvedValue<typeof loaded>(loaded)
    cache.get = TestUtils.mockResolvedValue<string | null>(JSON.stringify(loaded))

    await expect(service.readThrough(key, loader, { ttlSeconds })).resolves.toEqual(loaded)

    expect(loader).not.toHaveBeenCalled()
  })

  test('when the value is cached, should return it without starting a single-flight load', async () => {
    const loader = TestUtils.mockResolvedValue<typeof loaded>(loaded)
    cache.get = TestUtils.mockResolvedValue<string | null>(JSON.stringify(loaded))

    await expect(service.readThroughSingleFlight(key, loader, { ttlSeconds })).resolves.toEqual(loaded)

    expect(loader).not.toHaveBeenCalled()
  })

  test('when the value is cached as null, should return null without loading', async () => {
    const loader = TestUtils.mockResolvedValue<typeof loaded>(loaded)
    cache.get = TestUtils.mockResolvedValue<string | null>(cachedNull)

    await expect(service.readThrough(key, loader, { ttlSeconds, cacheNullResults: true })).resolves.toBeNull()

    expect(loader).not.toHaveBeenCalled()
  })

  test('when a cached batch value is invalid JSON, should reload that key', async () => {
    const loader = TestUtils.mockResolvedValue<Map<string, typeof loaded>>(new Map([[key, loaded]]))
    cache.mGet = TestUtils.mockResolvedValue<(string | null)[]>(['{invalid-json'])
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(service.readThroughMany([key], loader, { ttlSeconds })).resolves.toEqual([loaded])

    expect(loader).toHaveBeenCalledWith([key])
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  test('when a cache read fails, should load and store the value', async () => {
    const loader = TestUtils.mockResolvedValue<typeof loaded>(loaded)
    cache.get = TestUtils.mockRejectedValue<string | null>(redisError)
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(service.readThrough(key, loader, { ttlSeconds })).resolves.toEqual(loaded)

    expect(loader).toHaveBeenCalledTimes(1)
    expect(cache.multiExec).toHaveBeenCalledTimes(1)
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  test('when no keys are requested, should return an empty list without reading the cache', async () => {
    const loader = TestUtils.mockResolvedValue<Map<string, typeof loaded>>(new Map())
    cache.mGet = TestUtils.mockResolvedValue<(string | null)[]>([])

    await expect(service.readThroughMany([], loader, { ttlSeconds })).resolves.toEqual([])

    expect(cache.mGet).not.toHaveBeenCalled()
    expect(loader).not.toHaveBeenCalled()
  })

  test('when an MGET fails, should load all requested keys', async () => {
    const keys = ['role:id:1', 'role:id:2']
    const loader = TestUtils.mockResolvedValue<Map<string, { id: string }>>(
      new Map([
        [keys[0], { id: '1' }],
        [keys[1], { id: '2' }]
      ])
    )
    cache.mGet = TestUtils.mockRejectedValue<(string | null)[]>(redisError)
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(service.readThroughMany(keys, loader, { ttlSeconds })).resolves.toEqual([{ id: '1' }, { id: '2' }])

    expect(loader).toHaveBeenCalledWith(keys)
    expect(cache.multiExec).toHaveBeenCalledTimes(1)
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  test('when null caching is enabled, should cache missing batch results using the null TTL', async () => {
    const keys = ['role:id:1', 'role:id:2', 'role:id:3']
    const found = { id: '2' }
    const options = { ttlSeconds, nullTtlSeconds: 10, cacheNullResults: true }
    const applyTtl = keepTtl()
    const loader = TestUtils.mockResolvedValue<Map<string, typeof found>>(new Map([[keys[1], found]]))
    cache.mGet = TestUtils.mockResolvedValue<(string | null)[]>([null, null, null])
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(service.readThroughMany(keys, loader, options)).resolves.toEqual([null, found, null])

    expect(applyTtl).toHaveBeenNthCalledWith(1, options.ttlSeconds)
    expect(applyTtl).toHaveBeenNthCalledWith(2, options.nullTtlSeconds)
    expect(applyTtl).toHaveBeenNthCalledWith(3, options.nullTtlSeconds)
    expect(cache.multiExec).toHaveBeenCalledWith([
      ['set', keys[1], JSON.stringify(found), 'PX', 60_000],
      ['set', keys[0], cachedNull, 'PX', 10_000],
      ['set', keys[2], cachedNull, 'PX', 10_000]
    ])
  })

  test('when batch results are cached as null, should return them without loading', async () => {
    const keys = ['role:id:1', 'role:id:2', 'role:id:3']
    const found = { id: '2' }
    const loader = TestUtils.mockResolvedValue<Map<string, typeof found>>(new Map())
    cache.mGet = TestUtils.mockResolvedValue<(string | null)[]>([cachedNull, JSON.stringify(found), cachedNull])

    await expect(service.readThroughMany(keys, loader, { ttlSeconds, cacheNullResults: true })).resolves.toEqual([
      null,
      found,
      null
    ])

    expect(loader).not.toHaveBeenCalled()
  })

  test('when null caching is disabled, should not cache null batch results', async () => {
    const loader = TestUtils.mockResolvedValue<Map<string, null>>(new Map())
    cache.mGet = TestUtils.mockResolvedValue<(string | null)[]>([null])
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(service.readThroughMany([key], loader, { ttlSeconds })).resolves.toEqual([null])

    expect(cache.multiExec).not.toHaveBeenCalled()
  })

  test('when null caching is disabled, should not cache a null result', async () => {
    cache.get = TestUtils.mockResolvedValue<string | null>(null)
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(service.readThrough(key, () => null, { ttlSeconds })).resolves.toBeNull()

    expect(cache.multiExec).not.toHaveBeenCalled()
  })

  test('when a batch loader returns null and null caching is enabled, should cache it using the null TTL', async () => {
    keepTtl()
    cache.mGet = TestUtils.mockResolvedValue<(string | null)[]>([null])
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(
      service.readThroughMany([key], () => new Map([[key, null]]), {
        ttlSeconds,
        cacheNullResults: true,
        nullTtlSeconds: 10
      })
    ).resolves.toEqual([null])

    expect(cache.multiExec).toHaveBeenCalledWith([['set', key, cachedNull, 'PX', 10_000]])
  })

  test('when a batch loader returns null and null caching is disabled, should not cache it', async () => {
    cache.mGet = TestUtils.mockResolvedValue<(string | null)[]>([null])
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(service.readThroughMany([key], () => new Map([[key, null]]), { ttlSeconds })).resolves.toEqual([null])

    expect(cache.multiExec).not.toHaveBeenCalled()
  })

  test('when null caching is enabled without a null TTL, should cache null batch results using the default null TTL', async () => {
    const keys = ['role:id:1', 'role:id:2']
    keepTtl()
    cache.mGet = TestUtils.mockResolvedValue<(string | null)[]>([null, null])
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(
      service.readThroughMany(keys, () => new Map([[keys[0], null]]), { ttlSeconds, cacheNullResults: true })
    ).resolves.toEqual([null, null])

    expect(cache.multiExec).toHaveBeenCalledWith([
      ['set', keys[0], cachedNull, 'PX', DEFAULT_NULL_TTL_SECONDS * 1000],
      ['set', keys[1], cachedNull, 'PX', DEFAULT_NULL_TTL_SECONDS * 1000]
    ])
  })

  test('when null caching is enabled without a null TTL, should cache a null result using the default null TTL', async () => {
    keepTtl()
    cache.get = TestUtils.mockResolvedValue<string | null>(null)
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(service.readThrough(key, () => null, { ttlSeconds, cacheNullResults: true })).resolves.toBeNull()

    expect(cache.multiExec).toHaveBeenCalledWith([['set', key, cachedNull, 'PX', DEFAULT_NULL_TTL_SECONDS * 1000]])
  })

  test('when a batch loader returns undefined, should not cache that value', async () => {
    const missingKey = 'role:id:missing'
    cache.mGet = TestUtils.mockResolvedValue<(string | null)[]>([null])
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(
      service.readThroughMany([missingKey], () => new Map<string, undefined>([[missingKey, undefined]]), {
        ttlSeconds,
        cacheNullResults: true
      })
    ).resolves.toEqual([null])

    expect(cache.multiExec).not.toHaveBeenCalled()
  })

  test('when single-flight cache options differ, should not share loader executions', async () => {
    const loadResolvers: Array<(value: null) => void> = []
    let signalBothLoadersStarted: () => void = () => undefined
    const bothLoadersStarted = new Promise<void>((resolve) => {
      signalBothLoadersStarted = resolve
    })
    const loader = () =>
      new Promise<null>((resolve) => {
        loadResolvers.push(resolve)
        if (loadResolvers.length === 2) {
          signalBothLoadersStarted()
        }
      })
    cache.get = TestUtils.mockResolvedValue<string | null>(null)
    cache.multiExec = TestUtils.mockResolvedValue<void>()
    const applyTtl = keepTtl()

    const withoutNullCaching = service.readThroughSingleFlight(key, loader, { ttlSeconds })
    const withNullCaching = service.readThroughSingleFlight(key, loader, {
      ttlSeconds,
      cacheNullResults: true,
      nullTtlSeconds: 10
    })

    await bothLoadersStarted
    expect(loadResolvers).toHaveLength(2)

    loadResolvers[0](null)
    loadResolvers[1](null)

    await expect(Promise.all([withoutNullCaching, withNullCaching])).resolves.toEqual([null, null])
    expect(cache.multiExec).toHaveBeenCalledTimes(1)
    expect(applyTtl).toHaveBeenCalledWith(10)
  })

  test('when single-flight calls share the same options, should share one loader execution', async () => {
    const options = { ttlSeconds, cacheNullResults: true, tags: [{ key: 'permission:id:1', ttlSeconds: 30 }] }
    const loader = TestUtils.mockResolvedValue<typeof loaded>(loaded)
    cache.get = TestUtils.mockResolvedValue<string | null>(null)
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(
      Promise.all([
        service.readThroughSingleFlight(key, loader, options),
        service.readThroughSingleFlight(key, loader, options)
      ])
    ).resolves.toEqual([loaded, loaded])

    expect(loader).toHaveBeenCalledTimes(1)
  })

  test('when cached data is available with unserializable single-flight options, should return it without loading', async () => {
    cache.get = TestUtils.mockResolvedValue<string | null>(JSON.stringify(loaded))
    const loader = TestUtils.mockResolvedValue<typeof loaded>(loaded)

    await expect(
      service.readThroughSingleFlight(key, loader, { ttlSeconds: BigInt(ttlSeconds) as unknown as number })
    ).resolves.toEqual(loaded)

    expect(loader).not.toHaveBeenCalled()
  })

  test('when single-flight cache options cannot be serialized, should expect an error', async () => {
    cache.get = TestUtils.mockResolvedValue<string | null>(null)
    const loader = TestUtils.mockResolvedValue<typeof loaded>(loaded)

    await expect(
      service.readThroughSingleFlight(key, loader, { ttlSeconds: BigInt(ttlSeconds) as unknown as number })
    ).rejects.toThrow(CacheAsideException)

    expect(loader).not.toHaveBeenCalled()
  })

  test('when storing a loaded value fails, should still return the value', async () => {
    cache.get = TestUtils.mockResolvedValue<string | null>(null)
    cache.multiExec = TestUtils.mockRejectedValue<void>(redisError)

    await expect(service.readThrough(key, () => loaded, { ttlSeconds })).resolves.toEqual(loaded)

    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  test('when keys are invalidated, should delete them', async () => {
    cache.del = TestUtils.mockResolvedValue<boolean>(true)

    await expect(service.invalidate(key)).resolves.toBeUndefined()

    expect(cache.del).toHaveBeenCalledTimes(1)
  })

  test('when no keys are invalidated, should not call the cache', async () => {
    cache.del = TestUtils.mockResolvedValue<boolean>(true)

    await expect(service.invalidateMany([])).resolves.toBeUndefined()

    expect(cache.del).not.toHaveBeenCalled()
  })

  test('when key invalidation fails, should tolerate the cache error', async () => {
    cache.del = TestUtils.mockRejectedValue<boolean>(redisError)

    await expect(service.invalidate(key)).resolves.toBeUndefined()

    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  test('when a tag is invalidated, should run the invalidation script for the tag key', async () => {
    const tag = 'permission:id:1'
    cache.eval = TestUtils.mockResolvedValue<unknown>(2)

    await expect(service.invalidateByTag(tag)).resolves.toBeUndefined()

    expect(cache.eval).toHaveBeenCalledWith(expect.objectContaining({ keys: [`${TAG_PREFIX}${tag}`] }))
  })

  test('when tag invalidation returns a non-numeric result, should resolve', async () => {
    cache.eval = TestUtils.mockResolvedValue<unknown>('OK')

    await expect(service.invalidateByTag('permission:id:1')).resolves.toBeUndefined()

    expect(cache.eval).toHaveBeenCalledTimes(1)
  })

  test('when tag invalidation fails, should tolerate the cache error', async () => {
    cache.eval = TestUtils.mockRejectedValue<unknown>(redisError)

    await expect(service.invalidateByTag('permission:id:1')).resolves.toBeUndefined()

    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  test('when cached JSON is invalid, should warn and reload the value', async () => {
    cache.get = TestUtils.mockResolvedValue<string | null>('{invalid-json')
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(service.readThrough(key, () => loaded, { ttlSeconds })).resolves.toEqual(loaded)

    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(cache.multiExec).toHaveBeenCalledTimes(1)
  })

  test('when a loader returns undefined, should omit it from cache writes', async () => {
    cache.get = TestUtils.mockResolvedValue<string | null>(null)
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await expect(
      service.readThrough(key, TestUtils.mockResolvedValue<undefined>(), { ttlSeconds })
    ).resolves.toBeUndefined()

    expect(cache.multiExec).not.toHaveBeenCalled()
  })

  test('when writing cached values and tags, should use the jittered TTL', async () => {
    const tag = 'permission:id:1'
    const applyTtl = keepTtl()
    cache.get = TestUtils.mockResolvedValue<string | null>(null)
    cache.multiExec = TestUtils.mockResolvedValue<void>()

    await service.readThrough(key, () => loaded, { ttlSeconds, tags: [{ key: tag, ttlSeconds: 30 }] })

    expect(applyTtl).toHaveBeenNthCalledWith(1, ttlSeconds)
    expect(applyTtl).toHaveBeenNthCalledWith(2, 30)
    expect(cache.multiExec).toHaveBeenCalledWith([
      ['set', key, JSON.stringify(loaded), 'PX', 60_000],
      ['hSet', `${TAG_PREFIX}${tag}`, key, '1'],
      ['pExpire', `${TAG_PREFIX}${tag}`, 60_000, 'NX'],
      ['pExpire', `${TAG_PREFIX}${tag}`, 60_000, 'GT']
    ])
  })
})
