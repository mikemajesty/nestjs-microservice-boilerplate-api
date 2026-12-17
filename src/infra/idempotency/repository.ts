/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { DatabaseTransaction } from '@/utils/types'

import { IRepository } from '../repository'
import type { IdempotencyEntity } from './entity'
import type {
  IdempotencyCompleteInput,
  IdempotencyCompleteOutput,
  IdempotencyFailInput,
  IdempotencyFailOutput,
  IdempotencyReleaseInput,
  IdempotencyReleaseOutput,
  IdempotencyTryAcquireInput,
  IdempotencyTryAcquireOutput
} from './types'

export abstract class IIdempotencyRepository extends IRepository<IdempotencyEntity> {
  /** Creates or reads the scoped idempotency record atomically. */
  abstract tryAcquire(input: IdempotencyTryAcquireInput): Promise<IdempotencyTryAcquireOutput>

  /** Completes the record owned by the supplied request. */
  abstract complete(input: IdempotencyCompleteInput): Promise<IdempotencyCompleteOutput>

  /** Releases the processing record owned by the supplied request. */
  abstract release(input: IdempotencyReleaseInput): Promise<IdempotencyReleaseOutput>

  /** Marks the owned processing record failed. */
  abstract fail(input: IdempotencyFailInput): Promise<IdempotencyFailOutput>
}

export abstract class IIdempotencyTransactionRepository<
  Transaction extends DatabaseTransaction
> extends IRepository<IdempotencyEntity> {
  /** Creates or reads the idempotency record within the caller's active READ COMMITTED transaction. */
  abstract tryAcquire(input: IdempotencyTryAcquireInput, transaction: Transaction): Promise<IdempotencyTryAcquireOutput>

  /** Completes the record within the caller's transaction. */
  abstract complete(input: IdempotencyCompleteInput, transaction: Transaction): Promise<IdempotencyCompleteOutput>

  /** Marks the record failed within the caller's transaction. */
  abstract fail(input: IdempotencyFailInput, transaction: Transaction): Promise<IdempotencyFailOutput>
}
