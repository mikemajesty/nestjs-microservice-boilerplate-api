/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/distributed-lock.md
 */

import type { ICacheAdapter } from '@/infra/cache'
import { MockInfraUtils } from '@/utils/test'
import { TestRedisContainer } from '@/utils/test/e2e'

import { DistributedLockService } from '../service'

describe(DistributedLockService.name, () => {
  const redisContainer = new TestRedisContainer()
  let cache: ICacheAdapter
  let service: DistributedLockService

  beforeAll(async () => {
    await redisContainer.start()
    cache = redisContainer.getCache()
    service = new DistributedLockService(cache, MockInfraUtils.Logger())
  })

  afterEach(async () => {
    await redisContainer.getClient().flushdb()
  })

  afterAll(async () => {
    await redisContainer.close()
  })

  test('when releasing and reacquiring a lock, should return an increasing fencing token', async () => {
    const input = { key: 'job:integration', ttlSeconds: 30 }
    const acquired = await service.tryAcquireLock(input)

    expect(acquired).toEqual({
      fencingToken: expect.any(String),
      release: expect.any(Function)
    })
    await expect(service.tryAcquireLock(input)).resolves.toBeNull()

    await expect(acquired!.release()).resolves.toBeUndefined()

    const reacquired = await service.tryAcquireLock(input)
    expect(reacquired).toEqual({
      fencingToken: expect.any(String),
      release: expect.any(Function)
    })
    expect(BigInt(reacquired!.fencingToken)).toBeGreaterThan(BigInt(acquired!.fencingToken))
    await reacquired!.release()
  })

  test('when another owner replaces the lock token, should not release that lock', async () => {
    const acquired = await service.tryAcquireLock({ key: 'job:ownership', ttlSeconds: 30 })
    // The lock key is derived from a hash of the input key, so it is read back from Redis.
    const [lockKey] = await redisContainer.getClient().keys('distributed-lock:*:lock')
    await redisContainer.getClient().set(lockKey, 'another-owner', 'EX', 30)

    await acquired!.release()

    await expect(redisContainer.getClient().get(lockKey)).resolves.toBe('another-owner')
  })

  test('when callers acquire the same lock concurrently, should allow only one to acquire it', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 10 }, () => service.tryAcquireLock({ key: 'job:concurrent', ttlSeconds: 30 }))
    )
    const acquired = attempts.filter((attempt) => attempt !== null)

    expect(acquired).toHaveLength(1)
    await acquired[0]!.release()
  })
})
