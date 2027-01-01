/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */

import type {
  TransactionalOutboxMongoModel,
  TransactionalOutboxMongoModelRepository
} from '@/infra/database/mongo/schemas/transactional-outbox'
import { MongoRepository } from '@/infra/repository/mongo/repository'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { ApiInternalServerException } from '@/utils/exception'
import { ObjectUtils } from '@/utils/object'
import { OmitProperties, PickProperties } from '@/utils/types'
import { UUIDUtils } from '@/utils/uuid'

import { ITransactionalOutboxRepository } from '../adapter'
import { TransactionalOutboxEntity, TransactionOutboxFailureKindEnum, TransactionOutboxStatusEnum } from '../entity'
import type { TransactionalOutboxRepositoryArgs } from '../types'
import {
  type OutboxClaimedEvent,
  OutboxClaimedEventSchema,
  type OutboxClaimInput,
  type OutboxClaimOutput,
  OutboxClaimSchema,
  type OutboxMarkFailedInput,
  type OutboxMarkFailedOutput,
  OutboxMarkFailedSchema,
  type OutboxMarkPermanentFailureInput,
  type OutboxMarkPermanentFailureOutput,
  OutboxMarkPermanentFailureSchema,
  type OutboxMarkPublishedInput,
  type OutboxMarkPublishedOutput,
  OutboxMarkPublishedSchema,
  TransactionalOutboxRepositoryConfigSchema,
  TransactionOutboxLifecycleEventEnum
} from '../types'
import { TransactionalOutboxUtils } from '../utils'

@WithErrorOperation()
export class TransactionalOutboxMongoRepository
  extends MongoRepository<TransactionalOutboxMongoModel, TransactionalOutboxEntity>
  implements ITransactionalOutboxRepository
{
  private readonly args: OmitProperties<
    TransactionalOutboxRepositoryArgs<TransactionalOutboxMongoModelRepository>,
    `config`
  >

  private readonly maxAttempts: number

  constructor(args: TransactionalOutboxRepositoryArgs<TransactionalOutboxMongoModelRepository>) {
    super({ repository: args.repository, entity: TransactionalOutboxEntity })
    this.args = args
    this.maxAttempts = TransactionalOutboxRepositoryConfigSchema.parse(args.config).maxAttempts
  }

  @ValidateSchema(OutboxClaimSchema)
  async claimPending(input: OutboxClaimInput): Promise<OutboxClaimOutput> {
    const claimable = {
      status: { $in: [TransactionOutboxStatusEnum.PENDING, TransactionOutboxStatusEnum.PROCESSING] },
      attempts: { $lt: this.maxAttempts },
      $expr: {
        $and: [
          { $lte: ['$nextAttemptAt', '$$NOW'] },
          { $or: [{ $eq: ['$leaseUntil', null] }, { $lte: ['$leaseUntil', '$$NOW'] }] }
        ]
      }
    }

    const session = await this.args.repository.db.startSession()
    let rows: TransactionalOutboxMongoModel[] = []
    const startedAt = performance.now()
    let callbackAttempts = 0
    let committed = false

    try {
      await session.withTransaction(
        async () => {
          callbackAttempts += 1
          rows = []

          const candidates = await this.args.repository
            .find(claimable, { _id: 1 })
            .sort({ nextAttemptAt: 1, id: 1 })
            .limit(input.limit)
            .session(session)
            .lean()

          if (candidates.length === 0) return

          const candidateIds = candidates.map(({ _id }) => _id)
          const claimToken = UUIDUtils.v4()
          const update = await this.args.repository.updateMany(
            { ...claimable, _id: { $in: candidateIds } },
            [
              {
                $set: {
                  status: TransactionOutboxStatusEnum.PROCESSING,
                  claimToken: { $literal: claimToken },
                  leaseUntil: {
                    $add: ['$$NOW', input.leaseSeconds * TransactionalOutboxUtils.MILLISECONDS_PER_SECOND]
                  },
                  attempts: { $add: ['$attempts', 1] },
                  updatedAt: '$$NOW'
                }
              }
            ],
            { session, updatePipeline: true }
          )

          if (update.modifiedCount !== candidates.length) {
            throw new ApiInternalServerException({
              message: 'MongoDB did not claim the full selected outbox batch',
              metadata: {
                code: 'MONGO_OUTBOX_CLAIM_BATCH_INCOMPLETE',
                selected: candidates.length,
                modified: update.modifiedCount
              }
            })
          }

          rows = await this.args.repository
            .find({ _id: { $in: candidateIds }, claimToken })
            .sort({ occurredAt: 1, id: 1 })
            .session(session)
            .lean<TransactionalOutboxMongoModel[]>()
        },
        { readPreference: 'primary' }
      )
      committed = true
    } finally {
      const durationMs = Math.round(performance.now() - startedAt)
      const retries = Math.max(0, callbackAttempts - 1)
      await session.endSession()

      this.args.logger.debug({
        message: 'MongoDB outbox claim batch finished',
        metadata: {
          code: 'MONGO_OUTBOX_CLAIM_BATCH_FINISHED',
          durationMs,
          retries,
          requested: input.limit,
          claimed: committed ? rows.length : 0,
          committed
        }
      })
    }

    const events: OutboxClaimedEvent[] = []

    for (const row of rows) {
      const parsed = OutboxClaimedEventSchema.safeParse({
        id: row.id,
        eventId: row.eventId,
        eventType: row.eventType,
        aggregateType: row.aggregateType,
        aggregateId: row.aggregateId,
        status: row.status,
        payload: row.payload,
        occurredAt: row.occurredAt,
        attempts: row.attempts,
        createdAt: row.createdAt,
        claimToken: row.claimToken,
        leaseUntil: row.leaseUntil
      })

      if (parsed.success) {
        events.push(parsed.data)
        continue
      }

      const reason = TransactionalOutboxUtils.formatSafeValidationReason(parsed.error.issues)
      await this.deferInvalidRow(row, reason)
    }

    return { events }
  }

  @ValidateSchema(OutboxMarkFailedSchema)
  async markFailed({
    claimToken,
    error,
    eventId,
    nextAttemptAt
  }: OutboxMarkFailedInput): Promise<OutboxMarkFailedOutput> {
    const exhausted = { $gte: ['$attempts', this.maxAttempts] }
    const row = await this.transition(
      { eventId, claimToken },
      {
        status: { $cond: [exhausted, TransactionOutboxStatusEnum.FAILED, TransactionOutboxStatusEnum.PENDING] },
        failureKind: { $cond: [exhausted, TransactionOutboxFailureKindEnum.EXHAUSTED, null] },
        lastError: { $literal: error.slice(0, TransactionalOutboxUtils.LAST_ERROR_MAX_LENGTH) },
        nextAttemptAt: { $cond: [exhausted, '$nextAttemptAt', nextAttemptAt] }
      }
    )

    if (!row) {
      TransactionalOutboxUtils.warnClaimLost(this.args.logger, eventId, 'fail')
      return { updated: false }
    }

    const base = { outboxId: row.id, eventId, attempts: row.attempts }

    if (row.status === TransactionOutboxStatusEnum.FAILED) {
      TransactionalOutboxUtils.emitEvent(this.args.event, this.args.logger, {
        type: TransactionOutboxLifecycleEventEnum.EXHAUSTED,
        ...base
      })
    } else if (row.status === TransactionOutboxStatusEnum.PENDING) {
      TransactionalOutboxUtils.emitEvent(this.args.event, this.args.logger, {
        type: TransactionOutboxLifecycleEventEnum.RETRY_SCHEDULED,
        ...base,
        nextAttemptAt
      })
    } else {
      throw new ApiInternalServerException({
        message: 'failed outbox row transition returned an unexpected status',
        metadata: { code: 'MONGO_OUTBOX_MARK_FAILED_UNEXPECTED_STATUS', eventId, status: row.status }
      })
    }

    return { updated: true, status: row.status, currentAttempt: row.attempts }
  }

  @ValidateSchema(OutboxMarkPublishedSchema)
  async markPublished({
    claimToken,
    eventId,
    publishedAt
  }: OutboxMarkPublishedInput): Promise<OutboxMarkPublishedOutput> {
    const row = await this.transition(
      { eventId, claimToken },
      {
        status: TransactionOutboxStatusEnum.PUBLISHED,
        publishedAt: publishedAt ?? '$$NOW'
      }
    )

    if (!row) {
      TransactionalOutboxUtils.warnClaimLost(this.args.logger, eventId, 'publish')
      return { updated: false }
    }

    if (!(row.publishedAt instanceof Date)) {
      throw new ApiInternalServerException({
        message: 'published outbox row is missing publishedAt',
        metadata: { code: 'MONGO_OUTBOX_PUBLISHED_AT_MISSING', eventId }
      })
    }

    TransactionalOutboxUtils.emitEvent(this.args.event, this.args.logger, {
      type: TransactionOutboxLifecycleEventEnum.PUBLISHED,
      outboxId: row.id,
      eventId,
      publishedAt: row.publishedAt
    })

    return { updated: true, publishedAt: row.publishedAt }
  }

  @ValidateSchema(OutboxMarkPermanentFailureSchema)
  async markPermanentFailure({
    claimToken,
    error,
    eventId
  }: OutboxMarkPermanentFailureInput): Promise<OutboxMarkPermanentFailureOutput> {
    const row = await this.transition(
      { eventId, claimToken },
      {
        status: TransactionOutboxStatusEnum.FAILED,
        failureKind: TransactionOutboxFailureKindEnum.PERMANENT,
        lastError: { $literal: error.slice(0, TransactionalOutboxUtils.LAST_ERROR_MAX_LENGTH) }
      }
    )

    if (!row) {
      TransactionalOutboxUtils.warnClaimLost(this.args.logger, eventId, 'permanentFailure')
      return { updated: false }
    }

    if (row.failureKind !== TransactionOutboxFailureKindEnum.PERMANENT) {
      throw new ApiInternalServerException({
        message: 'permanently failed outbox row has an invalid failureKind',
        metadata: { code: 'MONGO_OUTBOX_PERMANENT_FAILURE_KIND_INVALID', eventId }
      })
    }

    TransactionalOutboxUtils.emitEvent(this.args.event, this.args.logger, {
      type: TransactionOutboxLifecycleEventEnum.PERMANENT_FAILURE,
      outboxId: row.id,
      eventId,
      attempts: row.attempts
    })

    return { updated: true, failureKind: TransactionOutboxFailureKindEnum.PERMANENT }
  }

  private transition(
    filter: Partial<PickProperties<TransactionalOutboxEntity, `id` | `eventId` | `claimToken`>>,
    set: Record<string, unknown>
  ): Promise<TransactionalOutboxMongoModel | null> {
    return this.args.repository
      .findOneAndUpdate(filter, [{ $set: { ...set, claimToken: null, leaseUntil: null, updatedAt: '$$NOW' } }], {
        returnDocument: 'after',
        updatePipeline: true
      })
      .lean<TransactionalOutboxMongoModel>()
  }

  private async deferInvalidRow(row: unknown, reason: string): Promise<void> {
    const record = ObjectUtils.isPlainObject(row) ? row : {}
    const { id, eventId, claimToken } = record
    TransactionalOutboxUtils.logInvalidClaimedRow(this.args.logger, id, eventId, reason)

    if (typeof id !== 'string' || typeof claimToken !== 'string') return

    const exponent = {
      $min: [{ $subtract: ['$attempts', 1] }, TransactionalOutboxUtils.INVALID_ROW_RETRY_MAX_EXPONENT]
    }
    const delayMs = {
      $multiply: [
        TransactionalOutboxUtils.MILLISECONDS_PER_SECOND,
        {
          $min: [
            {
              $multiply: [
                TransactionalOutboxUtils.INVALID_ROW_RETRY_BASE_DELAY_SECONDS,
                { $pow: [TransactionalOutboxUtils.INVALID_ROW_RETRY_EXPONENTIAL_BASE, exponent] }
              ]
            },
            TransactionalOutboxUtils.INVALID_ROW_RETRY_MAX_DELAY_SECONDS
          ]
        }
      ]
    }

    try {
      const deferred = await this.transition(
        { id, claimToken },
        {
          status: TransactionOutboxStatusEnum.PENDING,
          lastError: {
            $literal: `invalid claimed row: ${reason}`.slice(0, TransactionalOutboxUtils.LAST_ERROR_MAX_LENGTH)
          },
          nextAttemptAt: { $add: ['$$NOW', delayMs] }
        }
      )
      if (!deferred) TransactionalOutboxUtils.warnInvalidClaimLost(this.args.logger, id, eventId)
    } catch (error) {
      TransactionalOutboxUtils.logInvalidRowDeferralFailure(this.args.logger, id, eventId, error)
    }
  }
}
