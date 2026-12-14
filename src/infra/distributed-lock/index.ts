/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/distributed-lock.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
export { IDistributedLockAdapter } from './adapter'
export { DistributedLockModule } from './module'
export type {
  DistributedLockAcquired,
  DistributedLockReleaseLockFn,
  DistributedLockTryAcquireLockInput,
  DistributedLockTryAcquireLockOutput
} from './types'
