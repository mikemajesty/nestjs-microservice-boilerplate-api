/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Injectable } from '@nestjs/common'
import { EntityManager } from 'typeorm'

import { ILoggerAdapter } from '@/infra/logger'
import { ValidateSchema, WithErrorContext } from '@/utils/decorators'
import { UUIDUtils } from '@/utils/uuid'

import { IIdempotencyAdapter, IIdempotencyTransactionalAdapter } from '../adapter'
import type { IIdempotencyRepository, IIdempotencyTransactionRepository } from '../repository'
import type {
  IdempotencyAcquireInput,
  IdempotencyAcquireOutput,
  IdempotencyCompleteInput,
  IdempotencyCompleteOutput,
  IdempotencyFailInput,
  IdempotencyFailOutput,
  IdempotencyReleaseInput,
  IdempotencyReleaseOutput,
  IdempotencyTryAcquireInput
} from '../types'
import {
  IdempotencyAcquireSchema,
  IdempotencyAcquireStatusEnum,
  IdempotencyCompleteSchema,
  IdempotencyFailSchema,
  IdempotencyReleaseSchema
} from '../types'
import { IdempotencyUtils } from '../utils'
@Injectable()
export class IdempotencyPostgresService
  implements IIdempotencyAdapter, IIdempotencyTransactionalAdapter<EntityManager>
{
  constructor(
    private readonly repository: IIdempotencyRepository | IIdempotencyTransactionRepository<EntityManager>,
    private readonly logger: ILoggerAdapter
  ) {}

  @ValidateSchema(IdempotencyAcquireSchema)
  @WithErrorContext()
  async acquire(input: IdempotencyAcquireInput, transaction?: EntityManager): Promise<IdempotencyAcquireOutput> {
    const owner = UUIDUtils.v4()
    const tryAcquireInput = IdempotencyUtils.createTryAcquireInput(input, owner)
    const result = await this.getAcquired(transaction, tryAcquireInput)

    if (result.status === IdempotencyAcquireStatusEnum.ACQUIRED) {
      this.logger.debug({
        message: `Idempotency ${IdempotencyAcquireStatusEnum.ACQUIRED} scope=${input.scope} namespace=${input.namespace}`
      })
    }

    if (result.status === IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH) {
      this.logger.warn({
        message: `${IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH} scope=${input.scope} namespace=${input.namespace} key=${input.key}`
      })
    }

    return IdempotencyUtils.toAcquireOutput(owner, result)
  }
  @ValidateSchema(IdempotencyCompleteSchema)
  @WithErrorContext()
  async complete(input: IdempotencyCompleteInput, transaction?: EntityManager): Promise<IdempotencyCompleteOutput> {
    if (transaction) {
      return (this.repository as IIdempotencyTransactionRepository<EntityManager>).complete(input, transaction)
    }
    return (this.repository as IIdempotencyRepository).complete(input)
  }

  /**
   * Releases the current PROCESSING ownership.
   *
   * Destructive operation: removes the record. COMPLETED and FAILED
   * records are never released.
   */
  @ValidateSchema(IdempotencyReleaseSchema)
  @WithErrorContext()
  async release(input: IdempotencyReleaseInput): Promise<IdempotencyReleaseOutput> {
    return (this.repository as IIdempotencyRepository).release(input)
  }

  /**
   * Marks the current ownership as FAILED and extends its TTL.
   *
   * When an error response is provided, it is persisted and replayed during
   * the TTL window. Without an error response, subsequent attempts still
   * receive FAILED, but no response is replayed.
   */
  @ValidateSchema(IdempotencyFailSchema)
  @WithErrorContext()
  async fail(input: IdempotencyFailInput, transaction?: EntityManager): Promise<IdempotencyFailOutput> {
    if (transaction) {
      return (this.repository as IIdempotencyTransactionRepository<EntityManager>).fail(input, transaction)
    }
    return (this.repository as IIdempotencyRepository).fail(input)
  }

  private async getAcquired(transaction: EntityManager | undefined, tryAcquireInput: IdempotencyTryAcquireInput) {
    if (transaction) {
      return await (this.repository as IIdempotencyTransactionRepository<EntityManager>).tryAcquire(
        tryAcquireInput,
        transaction
      )
    }
    return await (this.repository as IIdempotencyRepository).tryAcquire(tryAcquireInput)
  }
}
