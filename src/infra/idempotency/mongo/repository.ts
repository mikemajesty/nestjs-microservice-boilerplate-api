/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { RetryPolicy } from '@nestjs/resilience'
import type { ClientSession, UpdateWithAggregationPipeline } from 'mongoose'

import type { IdempotencyMongoModel, IdempotencyMongoModelRepository } from '@/infra/database/mongo/schemas/idempotency'
import { MongoRepository } from '@/infra/repository/mongo/repository'
import { WithErrorOperation } from '@/utils/decorators'
import { ApiInternalServerException } from '@/utils/exception'
import { MongoUtils } from '@/utils/mongoose'
import { PickProperties } from '@/utils/types'
import { UUIDUtils } from '@/utils/uuid'

import { IdempotencyEntity, IdempotencyStatusEnum } from '../entity'
import type { IIdempotencyRepository, IIdempotencyTransactionRepository } from '../repository'
import type {
  IdempotencyCompleteInput,
  IdempotencyCompleteOutput,
  IdempotencyFailInput,
  IdempotencyReleaseInput,
  IdempotencyTryAcquireInput,
  IdempotencyTryAcquireOutput
} from '../types'
import { IdempotencyAcquireStatusEnum, IdempotencyCompleteStatus } from '../types'
import { IdempotencyUtils } from '../utils'

type IdempotencyIdentity = PickProperties<IdempotencyTryAcquireInput, 'scope' | 'namespace' | 'key'>
type IdempotencyResponseState = IdempotencyEntity & { expired: boolean }
type IdempotencyReadState = { record: IdempotencyEntity; expired: boolean }
type IdempotencyAcquireAttempt = { kind: 'RESULT'; output: IdempotencyTryAcquireOutput } | { kind: 'RETRY' }

export type IdempotencyMongoRepositoryArgs = {
  readonly repository: IdempotencyMongoModelRepository
}

@WithErrorOperation()
export class IdempotencyMongoRepository
  extends MongoRepository<IdempotencyMongoModel, IdempotencyEntity>
  implements IIdempotencyRepository, IIdempotencyTransactionRepository<ClientSession>
{
  private readonly args: IdempotencyMongoRepositoryArgs

  static readonly TRY_ACQUIRED_RETRY_POLICY = 'mongo-idempotency-acquire'

  constructor(args: IdempotencyMongoRepositoryArgs) {
    super({ repository: args.repository, entity: IdempotencyEntity })
    this.args = args
  }

  /**
   * Acquires the key with the given session and does not retry write conflicts.
   * The caller must wrap the whole operation in `session.withTransaction()` to
   * let the MongoDB driver retry the transaction.
   */
  async tryAcquire(
    input: IdempotencyTryAcquireInput,
    transaction?: ClientSession
  ): Promise<IdempotencyTryAcquireOutput> {
    const policy = new RetryPolicy({
      name: IdempotencyMongoRepository.TRY_ACQUIRED_RETRY_POLICY,
      attempts: transaction ? 1 : 5,
      backoff: { delay: 5, factor: 2, maxDelay: 80, jitter: 'full' },
      retryIf: (error) => !transaction && MongoUtils.isWriteConflictError(error),
      retryOnResult: (result) => !transaction && (result as IdempotencyAcquireAttempt).kind === 'RETRY'
    })

    const result = await policy.execute(() => this.tryAcquireOnce(input, transaction))
    if (result.kind === 'RESULT') return result.output

    throw new ApiInternalServerException({
      message: 'Unable to acquire idempotency record after concurrent updates.',
      metadata: {
        code: 'MONGO_IDEMPOTENCY_ACQUIRE_CONTENTION',
        scope: input.scope,
        namespace: input.namespace
      }
    })
  }

  async complete(input: IdempotencyCompleteInput, transaction?: ClientSession): Promise<IdempotencyCompleteOutput> {
    const storedResponse = {
      v: 1,
      headers: input.response.headers,
      ...(input.response.body !== undefined ? { body: input.response.body } : {})
    }
    const result = await this.args.repository.updateOne(
      {
        ...this.identity(input),
        owner: input.owner,
        status: IdempotencyStatusEnum.PROCESSING,
        $expr: { $gt: ['$expiresAt', '$$NOW'] }
      },
      [
        {
          $set: {
            status: IdempotencyStatusEnum.COMPLETED,
            responseStatus: { $literal: input.response.statusCode },
            responseBody: { $literal: storedResponse },
            expiresAt: { $add: ['$$NOW', input.ttlSeconds * 1000] },
            updatedAt: '$$NOW'
          }
        }
      ],
      { session: transaction, updatePipeline: true }
    )

    if (result.modifiedCount === 1) {
      return {
        status: IdempotencyCompleteStatus.COMPLETED,
        response: {
          statusCode: input.response.statusCode,
          headers: storedResponse.headers,
          body: storedResponse.body
        }
      }
    }
    return this.classifyCompleteFailure(input, transaction)
  }

  async release(input: IdempotencyReleaseInput): Promise<boolean> {
    const result = await this.args.repository.deleteOne({
      ...this.identity(input),
      owner: input.owner,
      status: IdempotencyStatusEnum.PROCESSING,
      $expr: { $gt: ['$expiresAt', '$$NOW'] }
    })
    return result.deletedCount === 1
  }

  async fail(input: IdempotencyFailInput, transaction?: ClientSession): Promise<boolean> {
    const storedError = input.error
      ? {
          v: 1,
          headers: input.error.headers,
          ...(input.error.body !== undefined ? { body: input.error.body } : {})
        }
      : null
    const result = await this.args.repository.updateOne(
      {
        ...this.identity(input),
        owner: input.owner,
        status: IdempotencyStatusEnum.PROCESSING,
        $expr: { $gt: ['$expiresAt', '$$NOW'] }
      },
      [
        {
          $set: {
            status: IdempotencyStatusEnum.FAILED,
            responseStatus: { $literal: input.error?.statusCode ?? null },
            responseBody: { $literal: storedError },
            expiresAt: { $add: ['$$NOW', input.ttlSeconds * 1000] },
            updatedAt: '$$NOW'
          }
        }
      ] as UpdateWithAggregationPipeline,
      { session: transaction, updatePipeline: true }
    )
    return result.modifiedCount === 1
  }

  private async tryAcquireOnce(
    input: IdempotencyTryAcquireInput,
    session?: ClientSession
  ): Promise<IdempotencyAcquireAttempt> {
    if (await this.takeExpiredRecord(input, session)) {
      return { kind: 'RESULT', output: { status: IdempotencyAcquireStatusEnum.ACQUIRED } }
    }

    const initialized = await this.upsertIfMissing(input, session)
    if (initialized.inserted) {
      return { kind: 'RESULT', output: { status: IdempotencyAcquireStatusEnum.ACQUIRED } }
    }

    const current = await this.readState(this.identity(input), session)
    if (!current || current.expired) return { kind: 'RETRY' }

    return {
      kind: 'RESULT',
      output: IdempotencyUtils.toTryAcquireOutput(current.record, input.fingerprint)
    }
  }

  private identity(input: IdempotencyIdentity): IdempotencyIdentity {
    return { scope: input.scope, namespace: input.namespace, key: input.key }
  }

  private async takeExpiredRecord(input: IdempotencyTryAcquireInput, session?: ClientSession): Promise<boolean> {
    const result = await this.args.repository.updateOne(
      {
        ...this.identity(input),
        $expr: { $lte: ['$expiresAt', '$$NOW'] }
      },
      [
        {
          $set: {
            owner: { $literal: input.owner },
            fingerprint: { $literal: input.fingerprint },
            status: IdempotencyStatusEnum.PROCESSING,
            responseStatus: null,
            responseBody: null,
            expiresAt: { $add: ['$$NOW', input.ttlSeconds * 1000] },
            updatedAt: '$$NOW'
          }
        }
      ] as UpdateWithAggregationPipeline,
      { session, updatePipeline: true }
    )

    // The filter selects expired rows and a positive TTL always advances expiresAt,
    // so a match confirms the ownership renewal even if the other fields were equal.
    return result.matchedCount === 1
  }

  private async upsertIfMissing(
    input: IdempotencyTryAcquireInput,
    session?: ClientSession
  ): Promise<{ inserted: boolean }> {
    const recordId = UUIDUtils.v4()
    const pipeline = [
      {
        $set: {
          id: { $ifNull: ['$id', { $literal: recordId }] },
          scope: { $ifNull: ['$scope', { $literal: input.scope }] },
          namespace: { $ifNull: ['$namespace', { $literal: input.namespace }] },
          key: { $ifNull: ['$key', { $literal: input.key }] },
          owner: { $ifNull: ['$owner', { $literal: input.owner }] },
          fingerprint: { $ifNull: ['$fingerprint', { $literal: input.fingerprint }] },
          status: { $ifNull: ['$status', IdempotencyStatusEnum.PROCESSING] },
          responseStatus: { $ifNull: ['$responseStatus', null] },
          responseBody: { $ifNull: ['$responseBody', null] },
          createdAt: { $ifNull: ['$createdAt', '$$NOW'] },
          updatedAt: { $ifNull: ['$updatedAt', '$$NOW'] },
          expiresAt: {
            $ifNull: ['$expiresAt', { $add: ['$$NOW', input.ttlSeconds * 1000] }]
          }
        }
      }
    ] as UpdateWithAggregationPipeline

    const record = await this.args.repository.findOneAndUpdate(this.identity(input), pipeline, {
      upsert: true,
      returnDocument: 'after',
      session,
      updatePipeline: true
    })

    if (!record) {
      throw new ApiInternalServerException({
        message: 'MongoDB did not return the initialized idempotency record.',
        metadata: { code: 'MONGO_IDEMPOTENCY_INITIALIZE_FAILED' }
      })
    }

    return { inserted: record.id === recordId }
  }

  private async readState(
    identity: IdempotencyIdentity,
    session?: ClientSession
  ): Promise<IdempotencyReadState | null> {
    const [responseState] = await this.args.repository
      .aggregate<IdempotencyResponseState>([
        { $match: identity },
        { $set: { expired: { $lte: ['$expiresAt', '$$NOW'] } } }
      ])
      .session(session ?? null)
      .exec()

    if (!responseState) return null

    const { expired, ...entityData } = responseState
    return { record: new IdempotencyEntity(entityData), expired }
  }

  private async classifyCompleteFailure(
    input: IdempotencyCompleteInput,
    session?: ClientSession
  ): Promise<IdempotencyCompleteOutput> {
    // The conditional update is atomic; this read classifies the latest state after rejection.
    // A concurrent owner/state transition may affect the reported reason, but cannot undo the rejected update.
    const record = await this.readState(this.identity(input), session)
    if (!record) return { status: IdempotencyCompleteStatus.NOT_PROCESSING }

    if (record.record.owner !== input.owner) return { status: IdempotencyCompleteStatus.NOT_OWNER }
    if (record.record.status !== IdempotencyStatusEnum.PROCESSING) {
      return { status: IdempotencyCompleteStatus.NOT_PROCESSING }
    }

    if (record.expired) return { status: IdempotencyCompleteStatus.EXPIRED }
    return { status: IdempotencyCompleteStatus.NOT_PROCESSING }
  }
}
