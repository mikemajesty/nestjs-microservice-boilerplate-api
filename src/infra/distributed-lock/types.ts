/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/distributed-lock.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'

export const DistributedLockTryAcquireLockSchema = Schema.object({
  key: Schema.string().trim().min(1).max(256),
  ttlSeconds: Schema.number().int().positive().refine(Number.isSafeInteger)
}).strict()

export type DistributedLockReleaseLockFn = () => Promise<void>

export type DistributedLockAcquired = {
  /** Monotonically increasing token, which the protected resource must validate. */
  fencingToken: bigint
  release: DistributedLockReleaseLockFn
}

export type DistributedLockTryAcquireLockInput = InferSchema<typeof DistributedLockTryAcquireLockSchema>
export type DistributedLockTryAcquireLockOutput = DistributedLockAcquired | null
