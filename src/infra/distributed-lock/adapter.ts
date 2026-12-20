/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/distributed-lock.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { DistributedLockTryAcquireLockInput, DistributedLockTryAcquireLockOutput } from './types'

export abstract class IDistributedLockAdapter {
  /** Attempts to acquire a lock and returns its owner token or contention result. */
  abstract tryAcquireLock(input: DistributedLockTryAcquireLockInput): Promise<DistributedLockTryAcquireLockOutput>
}
