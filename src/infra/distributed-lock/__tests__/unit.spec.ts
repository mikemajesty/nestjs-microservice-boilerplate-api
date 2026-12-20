/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/distributed-lock.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { Redis } from 'ioredis'

import type { ICacheAdapter } from '@/infra/cache'
import type { ILoggerAdapter } from '@/infra/logger'
import { ApiInternalServerException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockInfraUtils, TestUtils } from '@/utils/test'

import type { IDistributedLockAdapter } from '../adapter'
import { DistributedLockService } from '../service'
import { type DistributedLockTryAcquireLockInput, DistributedLockTryAcquireLockSchema } from '../types'

describe(DistributedLockService.name, () => {
  const input = Schema.mock(DistributedLockTryAcquireLockSchema).generate({
    overrides: { key: 'job:1', ttlSeconds: 30 }
  })

  let logger: ILoggerAdapter
  let cache: ICacheAdapter
  let service: IDistributedLockAdapter

  const getAcquireCall = () => TestUtils.getMockCalls<ICacheAdapter<Redis>>(cache.client)(`eval`).first()

  beforeEach(() => {
    logger = MockInfraUtils.Logger()
    cache = MockInfraUtils.Cache({ client: { eval: TestUtils.mockResolvedValue<unknown>() } })
    service = new DistributedLockService(cache, logger)
  })
  const expectInvalidInput = async (candidate: unknown, property: string) => {
    await TestUtils.expectZodError(
      () => service.tryAcquireLock(candidate as DistributedLockTryAcquireLockInput),
      (issues) => {
        expect(issues.map(({ path }) => path)).toContain(property)
      }
    )
    expect(cache.client.eval).not.toHaveBeenCalled()
  }

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => service.tryAcquireLock({} as DistributedLockTryAcquireLockInput),
      (issues) => {
        expect(issues).toEqual([
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<DistributedLockTryAcquireLockInput>('key')
          },
          {
            message: 'Invalid input: expected number, received undefined',
            path: TestUtils.nameOf<DistributedLockTryAcquireLockInput>('ttlSeconds')
          }
        ])
      }
    )
  })

  test.each(['', '   ', 'x'.repeat(257)])('when key %p is invalid, should reject before Redis', async (key) => {
    await expectInvalidInput({ ...input, key }, 'key')
  })
  test.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'when ttlSeconds %p is invalid, should reject before Redis',
    async (ttlSeconds) => {
      await expectInvalidInput({ ...input, ttlSeconds }, 'ttlSeconds')
    }
  )
  test('when Redis EVAL rejects during acquire, should propagate the dependency error', async () => {
    const error = TestUtils.thirdPartyError('Redis connection failed')
    cache.client.eval = TestUtils.mockRejectedValue(error)

    await expect(service.tryAcquireLock(input)).rejects.toBe(error)
  })
  test('when a lock is available, should acquire it and return its fencing token and release function', async () => {
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>('1')

    await expect(service.tryAcquireLock(input)).resolves.toEqual({
      fencingToken: 1n,
      release: expect.any(Function)
    })

    expect(cache.client.eval).toHaveBeenCalledTimes(1)
    expect(cache.client.eval).toHaveBeenCalledWith(
      expect.stringContaining('redis.call("incr", KEYS[2])'),
      2,
      expect.stringMatching(/^distributed-lock:\{[a-f0-9]{64}\}:lock$/),
      expect.stringMatching(/^distributed-lock:\{[a-f0-9]{64}\}:fence$/),
      expect.any(String),
      input.ttlSeconds
    )
  })

  test('when the same lock key is acquired repeatedly, should derive stable Redis keys and a shared hash tag', async () => {
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>('1').mockResolvedValueOnce(null)

    await service.tryAcquireLock(input)
    await service.tryAcquireLock(input)

    const invoque = () => TestUtils.getMockCalls<ICacheAdapter<Redis>>(cache.client)(`eval`)
    const firstCall = invoque().first()
    const secondCall = invoque().order(1)
    const lockKey = String(firstCall.params(2))
    const fencingCounterKey = String(firstCall.params(3))
    const hash = lockKey.match(/^distributed-lock:\{([a-f0-9]{64})\}:lock$/)?.[1]

    expect(hash).toBeDefined()
    expect(lockKey).toBe(secondCall.params(2))
    expect(fencingCounterKey).toBe(`distributed-lock:{${hash}}:fence`)
    expect(fencingCounterKey).toBe(secondCall.params(3))
  })
  test('when Redis returns a 64-bit fencing token, should preserve it as a bigint', async () => {
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>('9223372036854775807')

    await expect(service.tryAcquireLock(input)).resolves.toMatchObject({
      fencingToken: 9223372036854775807n,
      release: expect.any(Function)
    })
  })

  test('when a lock is already acquired, should return null', async () => {
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>(null)

    await expect(service.tryAcquireLock(input)).resolves.toBeNull()

    expect(cache.client.eval).toHaveBeenCalledTimes(1)
  })

  test('when releasing an acquired lock, should use its owner token', async () => {
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>('1').mockResolvedValueOnce(1)
    const acquired = await service.tryAcquireLock(input)
    const lockKey = getAcquireCall().params(2)
    const ownerToken = getAcquireCall().params(4)

    await expect(acquired!.release()).resolves.toBeUndefined()

    expect(cache.client.eval).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('redis.call("del", KEYS[1])'),
      1,
      lockKey,
      ownerToken
    )
  })

  test('when Redis returns a non-string fencing token, should expect an error', async () => {
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>(1)

    await expect(service.tryAcquireLock(input)).rejects.toThrow(ApiInternalServerException)
  })

  test('when Redis returns a non-decimal fencing token, should expect an error', async () => {
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>('invalid-token')

    await expect(service.tryAcquireLock(input)).rejects.toThrow(ApiInternalServerException)
  })

  test.each(['0', '00', '01'])(
    'when Redis returns non-positive or non-canonical token %s, should reject it',
    async (token) => {
      cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>(token)
      await expect(service.tryAcquireLock(input)).rejects.toThrow(ApiInternalServerException)
    }
  )
  test.each([null, undefined, 2, '1'])(
    'when release returns unexpected result %p, should log a release failure',
    async (result) => {
      cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>('1').mockResolvedValueOnce(result)
      const acquired = await service.tryAcquireLock(input)

      await expect(acquired!.release()).resolves.toBeUndefined()
      const logged = TestUtils.getMockCalls<ILoggerAdapter>(logger)(`error`).first().params(0)
      expect(logged).toBeInstanceOf(ApiInternalServerException)
      expect(logged.parameters.code).toBe('DISTRIBUTED_LOCK_RELEASE_FAILED')
      const cause = logged.getCause<ApiInternalServerException>()
      expect(cause).toBeInstanceOf(ApiInternalServerException)
      expect(cause.parameters.code).toBe('INVALID_DISTRIBUTED_LOCK_RELEASE_RESULT')
    }
  )
  test('when the lock is no longer owned, should warn without throwing during release', async () => {
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>('1').mockResolvedValueOnce(0)
    const acquired = await service.tryAcquireLock(input)

    await expect(acquired!.release()).resolves.toBeUndefined()

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ code: 'DISTRIBUTED_LOCK_OWNERSHIP_LOST' })
      })
    )
  })

  test('when release fails, should log the error without throwing', async () => {
    const redisError = TestUtils.thirdPartyError('Redis connection failed')
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>('1').mockRejectedValueOnce(redisError)
    const acquired = await service.tryAcquireLock(input)

    await expect(acquired!.release()).resolves.toBeUndefined()

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Failed to release distributed lock') })
    )
    const logged = TestUtils.getMockCalls<ILoggerAdapter>(logger)(`error`).first().params(0)
    expect(logged).toBeInstanceOf(ApiInternalServerException)
    expect(logged.parameters.code).toBe('DISTRIBUTED_LOCK_RELEASE_FAILED')
    expect(logged.getCause()).toBe(redisError)
  })
})
