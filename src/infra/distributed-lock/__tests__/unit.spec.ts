/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/distributed-lock.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import type { ICacheAdapter } from '@/infra/cache'
import type { ILoggerAdapter } from '@/infra/logger'
import { ApiInternalServerException } from '@/utils/exception'
import type { ZodExceptionIssue } from '@/utils/schema'
import type { MockInfraOutput} from '@/utils/test';
import { MockInfraUtils, TestUtils } from '@/utils/test'

import type { DistributedLockTryAcquireLockInput } from '../service';
import { DistributedLockService } from '../service'

describe(DistributedLockService.name, () => {
  const input: DistributedLockTryAcquireLockInput = { key: 'job:1', ttlSeconds: 30 }

  let logger: MockInfraOutput<ILoggerAdapter>
  let cache: MockInfraOutput<ICacheAdapter>
  let service: DistributedLockService

  // Redis EVAL arguments: [script, numberOfKeys, ...keys, ...args].
  const getAcquireCall = () => cache.client.eval.mock.calls[0] as unknown[]

  beforeEach(() => {
    logger = MockInfraUtils.Logger()
    cache = MockInfraUtils.Cache({ client: { eval: TestUtils.mockResolvedValue<unknown>() } })
    service = new DistributedLockService(cache, logger)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => service.tryAcquireLock({} as DistributedLockTryAcquireLockInput),
      (issues: ZodExceptionIssue[]) => {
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

  test('when a lock is available, should acquire it and return its fencing token and release function', async () => {
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>('1')

    await expect(service.tryAcquireLock(input)).resolves.toEqual({
      fencingToken: '1',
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

  test('when a lock is already acquired, should return null', async () => {
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>(null)

    await expect(service.tryAcquireLock(input)).resolves.toBeNull()

    expect(cache.client.eval).toHaveBeenCalledTimes(1)
  })

  test('when releasing an acquired lock, should use its owner token', async () => {
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>('1').mockResolvedValueOnce(1)
    const acquired = await service.tryAcquireLock(input)
    const [, , lockKey, , ownerToken] = getAcquireCall()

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
    cache.client.eval = TestUtils.mockResolvedValueOnce<unknown>('1').mockRejectedValueOnce(
      TestUtils.thirdPartyError('Redis connection failed')
    )
    const acquired = await service.tryAcquireLock(input)

    await expect(acquired!.release()).resolves.toBeUndefined()

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Failed to release distributed lock') })
    )
  })
})
