import { Injectable } from '@nestjs/common'
import canonicalize from 'canonicalize'
import { EntityManager } from 'typeorm'

import { ILoggerAdapter } from '@/infra/logger'
import { CryptoUtils } from '@/utils/crypto'
import { ValidateSchema, WithErrorContext } from '@/utils/decorators'
import { ApiInternalServerException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { UUIDUtils } from '@/utils/uuid'

import {
  IdempotencyAcquireInput,
  IdempotencyAcquireOutput,
  IdempotencyAcquireSchema,
  IdempotencyAcquireStatusEnum,
  IdempotencyCompleteInput,
  IdempotencyCompleteOutput,
  IdempotencyCompleteSchema,
  IdempotencyFailInput,
  IdempotencyFailOutput,
  IdempotencyFailResponseSchema,
  IdempotencyFailSchema,
  IdempotencyReleaseInput,
  IdempotencyReleaseOutput,
  IdempotencyReleaseSchema,
  IIdempotencyAdapter,
  IIdempotencyTransactionalAdapter
} from '../adapter'
import { IdempotencyEntity } from '../entity'
import { IdempotencyTryAcquireInput, IIdempotencyRepository, IIdempotencyTransactionRepository } from '../repository'

const IdempotencyStoredResponseSchema = Schema.object({
  v: Schema.literal(1)
}).and(IdempotencyFailResponseSchema.pick({ headers: true, body: true }))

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
    const canonical = canonicalize(input.payload) as string

    if (typeof canonical !== 'string') {
      throw new ApiInternalServerException({
        message: 'Unable to canonicalize idempotency payload.',
        metadata: {
          code: 'IDEMPOTENCY_INVALID_PAYLOAD'
        }
      })
    }
    const tryAcquireInput: IdempotencyTryAcquireInput = {
      scope: input.scope,
      namespace: input.namespace,
      key: input.key,
      fingerprint: CryptoUtils.createHash(canonical),
      owner,
      ttlSeconds: input.ttlSeconds
    }

    const result = await this.getAcquired(transaction, tryAcquireInput)

    switch (result.status) {
      case IdempotencyAcquireStatusEnum.ACQUIRED:
        this.logger.debug({
          message: `Idempotency ${IdempotencyAcquireStatusEnum.ACQUIRED} scope=${input.scope} namespace=${input.namespace}`
        })
        return {
          status: IdempotencyAcquireStatusEnum.ACQUIRED,
          owner
        }

      case IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH:
        this.logger.warn({
          message: `${IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH} scope=${input.scope} namespace=${input.namespace} key=${input.key}`
        })
        return {
          status: IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH
        }

      case IdempotencyAcquireStatusEnum.PROCESSING:
        return {
          status: IdempotencyAcquireStatusEnum.PROCESSING
        }

      case IdempotencyAcquireStatusEnum.COMPLETED: {
        const response = this.getStoredResponse(result.record)

        if (!response) {
          throw new ApiInternalServerException({
            message: 'Completed idempotency record has no stored response.',
            metadata: {
              code: 'IDEMPOTENCY_COMPLETED_WITHOUT_RESPONSE',
              id: result.record.id
            }
          })
        }

        return {
          status: IdempotencyAcquireStatusEnum.COMPLETED,
          response
        }
      }

      case IdempotencyAcquireStatusEnum.FAILED:
        return {
          status: IdempotencyAcquireStatusEnum.FAILED,
          response: this.getStoredResponse(result.record)
        }

      default:
        throw new ApiInternalServerException({
          message: 'Unsupported idempotency acquisition result.',
          metadata: {
            code: 'IDEMPOTENCY_UNSUPPORTED_ACQUIRE_RESULT'
          }
        })
    }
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

  private getStoredResponse(
    record: Pick<IdempotencyEntity, `id` | `responseStatus` | `responseBody`> | null
  ): IdempotencyCompleteInput['response'] | null {
    if (record?.responseStatus == null || record.responseBody == null) {
      return null
    }

    const throwInvalid = (reason: string): never => {
      throw new ApiInternalServerException({
        message: 'Stored idempotency response is invalid or corrupted.',
        metadata: {
          code: 'IDEMPOTENCY_INVALID_STORED_RESPONSE',
          id: record.id,
          reason
        }
      })
    }

    if (!Number.isInteger(record.responseStatus) || record.responseStatus < 100 || record.responseStatus > 599) {
      throwInvalid('invalid statusCode')
    }

    const parsed = IdempotencyStoredResponseSchema.safeParse(record.responseBody)

    if (!parsed.success) {
      throwInvalid('invalid responseBody shape')
    }

    return {
      statusCode: record.responseStatus,
      headers: parsed.data?.headers,
      body: parsed.data?.body
    }
  }
}
