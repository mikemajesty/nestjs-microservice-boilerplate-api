/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/distributed-lock.md
 */
import { createHash } from 'node:crypto'

import { Injectable } from '@nestjs/common'

import { ValidateSchema } from '@/utils/decorators'
import { ApiInternalServerException } from '@/utils/exception'
import { InferSchema, Schema } from '@/utils/schema'
import { UUIDUtils } from '@/utils/uuid'

import { ICacheAdapter } from '../cache'
import { ILoggerAdapter } from '../logger'
import { IDistributedLockAdapter } from './adapter'

const DistributedLockSchema = Schema.object({
  key: Schema.string().trim().min(1).max(256),
  ttlSeconds: Schema.number().int().positive().refine(Number.isSafeInteger)
})

const FENCING_TOKEN_PATTERN = /^\d+$/

const ACQUIRE_LOCK_SCRIPT = `
  if redis.call("exists", KEYS[1]) == 1 then
    return nil
  end

  redis.call("incr", KEYS[2])
  local fencingToken = redis.call("get", KEYS[2])
  redis.call("set", KEYS[1], ARGV[1], "EX", ARGV[2])
  return fencingToken
`

const RELEASE_LOCK_SCRIPT = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
  else
    return 0
  end
`

@Injectable()
export class DistributedLockService implements IDistributedLockAdapter {
  private readonly lockPrefix = 'distributed-lock'

  constructor(
    private readonly cache: ICacheAdapter,
    private readonly logger: ILoggerAdapter
  ) {}

  @ValidateSchema(DistributedLockSchema)
  async tryAcquireLock({
    key,
    ttlSeconds
  }: DistributedLockTryAcquireLockInput): Promise<DistributedLockTryAcquireLockOutput> {
    const { lockKey, fencingCounterKey } = this.buildLockKeys(key)
    const ownerToken = UUIDUtils.v4()

    const fencingToken = await this.acquire(lockKey, fencingCounterKey, ownerToken, ttlSeconds)
    if (fencingToken === null) return null

    return {
      fencingToken,
      release: async () => {
        try {
          const released = await this.release(lockKey, ownerToken)

          if (!released) {
            // Lock already expired or the owner no longer holds it.
            // Expected in contention scenarios; logged for TTL calibration.
            this.logger.warn({
              message: `Distributed lock was not released because it is no longer owned: ${lockKey}`,
              metadata: {
                code: `DISTRIBUTED_LOCK_OWNERSHIP_LOST`
              }
            })
          }
        } catch (error) {
          this.logger.error(
            new ApiInternalServerException({
              message: `Failed to release distributed lock: ${lockKey}`,
              metadata: {
                cause: error,
                code: `DISTRIBUTED_LOCK_RELEASE_FAILED`
              }
            })
          )
        }
      }
    }
  }

  private buildLockKeys(key: string): { lockKey: string; fencingCounterKey: string } {
    const keyHash = createHash('sha256').update(key).digest('hex')
    const hashTag = `{${keyHash}}`

    return {
      lockKey: `${this.lockPrefix}:${hashTag}:lock`,
      fencingCounterKey: `${this.lockPrefix}:${hashTag}:fence`
    }
  }

  private async acquire(
    lockKey: string,
    fencingCounterKey: string,
    ownerToken: string,
    ttlSeconds: number
  ): Promise<string | null> {
    const result = await this.cache.client.eval(
      ACQUIRE_LOCK_SCRIPT,
      2,
      lockKey,
      fencingCounterKey,
      ownerToken,
      ttlSeconds
    )

    if (result === null) return null

    if (typeof result !== 'string' || !FENCING_TOKEN_PATTERN.test(result)) {
      throw new ApiInternalServerException({
        message: 'Redis returned an invalid distributed lock fencing token',
        metadata: {
          lockKey,
          fencingCounterKey,
          context: `${DistributedLockService.name}.acquire`,
          details: [`Expected a decimal string, received ${JSON.stringify(result)}`],
          code: 'INVALID_DISTRIBUTED_LOCK_FENCING_TOKEN'
        }
      })
    }

    return result
  }

  private async release(lockKey: string, ownerToken: string): Promise<boolean> {
    const result = await this.cache.client.eval(RELEASE_LOCK_SCRIPT, 1, lockKey, ownerToken)
    return result === 1
  }
}

export type DistributedLockReleaseLockFn = () => Promise<void>

export type DistributedLockAcquired = {
  /**
   * Monotonically increasing token.
   * Must be validated by the protected resource.
   */
  fencingToken: string

  release: DistributedLockReleaseLockFn
}

export type DistributedLockTryAcquireLockOutput = DistributedLockAcquired | null
export type DistributedLockTryAcquireLockInput = InferSchema<typeof DistributedLockSchema>
