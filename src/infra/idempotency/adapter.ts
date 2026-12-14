/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { DatabaseTransaction } from '@/utils/types'

import type {
  IdempotencyAcquireInput,
  IdempotencyAcquireOutput,
  IdempotencyCompleteInput,
  IdempotencyCompleteOutput,
  IdempotencyFailInput,
  IdempotencyFailOutput,
  IdempotencyReleaseInput,
  IdempotencyReleaseOutput
} from './types'

export abstract class IIdempotencyAdapter {
  /** Atomically acquires an idempotency record or reports its current state. */
  abstract acquire(input: IdempotencyAcquireInput): Promise<IdempotencyAcquireOutput>

  /** Completes an owned processing record and stores its replay response. */
  abstract complete(input: IdempotencyCompleteInput): Promise<IdempotencyCompleteOutput>

  /** Releases an owned processing record so another request can acquire it. */
  abstract release(input: IdempotencyReleaseInput): Promise<IdempotencyReleaseOutput>

  /** Marks an owned processing record failed and stores optional failure metadata. */
  abstract fail(input: IdempotencyFailInput): Promise<IdempotencyFailOutput>
}

export abstract class IIdempotencyTransactionalAdapter<Transaction extends DatabaseTransaction = DatabaseTransaction> {
  /** Acquires an idempotency record within the caller's transaction. */
  abstract acquire(input: IdempotencyAcquireInput, transaction: Transaction): Promise<IdempotencyAcquireOutput>

  /** Completes an idempotency record within the caller's transaction. */
  abstract complete(input: IdempotencyCompleteInput, transaction: Transaction): Promise<IdempotencyCompleteOutput>

  /** Marks an idempotency record failed within the caller's transaction. */
  abstract fail(input: IdempotencyFailInput, transaction: Transaction): Promise<IdempotencyFailOutput>
}
