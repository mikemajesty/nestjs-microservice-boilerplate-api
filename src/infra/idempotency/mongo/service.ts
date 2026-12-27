/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Injectable } from '@nestjs/common'
import type { ClientSession } from 'mongoose'

import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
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
  IdempotencyServiceArgs,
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
@WithErrorOperation()
export class IdempotencyMongoService implements IIdempotencyAdapter, IIdempotencyTransactionalAdapter<ClientSession> {
  private readonly args: IdempotencyServiceArgs<ClientSession>

  constructor(args: IdempotencyServiceArgs<ClientSession>) {
    this.args = args
  }

  @ValidateSchema(IdempotencyAcquireSchema)
  async acquire(input: IdempotencyAcquireInput, transaction?: ClientSession): Promise<IdempotencyAcquireOutput> {
    const owner = UUIDUtils.v4()
    const tryAcquireInput = IdempotencyUtils.createTryAcquireInput(input, owner)
    const result = await this.getAcquired(transaction, tryAcquireInput)

    if (result.status === IdempotencyAcquireStatusEnum.ACQUIRED) {
      this.args.logger.debug({
        message: `Idempotency ${IdempotencyAcquireStatusEnum.ACQUIRED} scope=${input.scope} namespace=${input.namespace}`
      })
    }

    if (result.status === IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH) {
      this.args.logger.warn({
        message: `${IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH} scope=${input.scope} namespace=${input.namespace} key=${input.key}`
      })
    }

    return IdempotencyUtils.toAcquireOutput(owner, result)
  }
  @ValidateSchema(IdempotencyCompleteSchema)
  async complete(input: IdempotencyCompleteInput, transaction?: ClientSession): Promise<IdempotencyCompleteOutput> {
    if (transaction) {
      return (this.args.repository as IIdempotencyTransactionRepository<ClientSession>).complete(input, transaction)
    }
    return (this.args.repository as IIdempotencyRepository).complete(input)
  }

  @ValidateSchema(IdempotencyReleaseSchema)
  async release(input: IdempotencyReleaseInput): Promise<IdempotencyReleaseOutput> {
    return (this.args.repository as IIdempotencyRepository).release(input)
  }

  @ValidateSchema(IdempotencyFailSchema)
  async fail(input: IdempotencyFailInput, transaction?: ClientSession): Promise<IdempotencyFailOutput> {
    if (transaction) {
      return (this.args.repository as IIdempotencyTransactionRepository<ClientSession>).fail(input, transaction)
    }
    return (this.args.repository as IIdempotencyRepository).fail(input)
  }

  private async getAcquired(transaction: ClientSession | undefined, input: IdempotencyTryAcquireInput) {
    if (transaction) {
      return (this.args.repository as IIdempotencyTransactionRepository<ClientSession>).tryAcquire(input, transaction)
    }
    return (this.args.repository as IIdempotencyRepository).tryAcquire(input)
  }
}
