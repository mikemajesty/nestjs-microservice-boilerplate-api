import type { InferSchema} from '@/utils/schema';
import { Schema } from '@/utils/schema'

import { IRepository } from '../repository'
import type {
  DatabaseTransaction,
  IdempotencyAcquireStatusEnum,
  IdempotencyCompleteInput,
  IdempotencyCompleteOutput,
  IdempotencyFailInput,
  IdempotencyFailOutput,
  IdempotencyReleaseInput,
  IdempotencyReleaseOutput
} from './adapter'
import type { IdempotencyEntity} from './entity';
import { IdempotencyEntitySchema } from './entity'

export const IdempotencyTryAcquireSchema = IdempotencyEntitySchema.pick({
  scope: true,
  namespace: true,
  key: true
}).and(
  Schema.object({
    owner: Schema.uuid(),
    fingerprint: Schema.string().length(64),
    ttlSeconds: Schema.number().int().positive()
  })
)

export type IdempotencyTryAcquireInput = InferSchema<typeof IdempotencyTryAcquireSchema>

export type IdempotencyTryAcquireOutput =
  | { status: IdempotencyAcquireStatusEnum.ACQUIRED }
  | { status: IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH }
  | { status: IdempotencyAcquireStatusEnum.PROCESSING }
  | { status: IdempotencyAcquireStatusEnum.COMPLETED; record: IdempotencyEntity }
  | { status: IdempotencyAcquireStatusEnum.FAILED; record: IdempotencyEntity | null }

export abstract class IIdempotencyRepository extends IRepository<IdempotencyEntity> {
  abstract tryAcquire(input: IdempotencyTryAcquireInput): Promise<IdempotencyTryAcquireOutput>
  abstract complete(input: IdempotencyCompleteInput): Promise<IdempotencyCompleteOutput>
  abstract release(input: IdempotencyReleaseInput): Promise<IdempotencyReleaseOutput>
  abstract fail(input: IdempotencyFailInput): Promise<IdempotencyFailOutput>
}

export abstract class IIdempotencyTransactionRepository<
  Transaction extends DatabaseTransaction
> extends IRepository<IdempotencyEntity> {
  abstract tryAcquire(input: IdempotencyTryAcquireInput, transaction: Transaction): Promise<IdempotencyTryAcquireOutput>
  abstract complete(input: IdempotencyCompleteInput, transaction: Transaction): Promise<IdempotencyCompleteOutput>
  abstract fail(input: IdempotencyFailInput, transaction: Transaction): Promise<IdempotencyFailOutput>
}
