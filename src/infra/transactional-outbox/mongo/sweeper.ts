/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import type {
  TransactionalOutboxMongoModel,
  TransactionalOutboxMongoModelRepository
} from '@/infra/database/mongo/schemas/transactional-outbox'
import type { ILoggerAdapter } from '@/infra/logger'
import { MongoRepository } from '@/infra/repository/mongo/repository'
import type { IInProcessEventEmitterAdapter } from '@/libs/event-emitter'
import { WithErrorOperation } from '@/utils/decorators'
import { ApiInternalServerException } from '@/utils/exception'

import type { ITransactionalOutboxSweeperAdapter } from '../adapter'
import { TransactionalOutboxEntity, TransactionOutboxFailureKindEnum, TransactionOutboxStatusEnum } from '../entity'
import type { OutboxSweptEvent, TransactionalOutboxSweeperConfig } from '../types'
import { TransactionalOutboxSweeperConfigSchema, TransactionOutboxLifecycleEventEnum } from '../types'
import { TransactionalOutboxUtils } from '../utils'

/** MongoDB sweeper for outbox records left leased after exhausting attempts. */
@WithErrorOperation()
export class TransactionalOutboxMongoSweeperRepository
  extends MongoRepository<TransactionalOutboxMongoModel, TransactionalOutboxEntity>
  implements ITransactionalOutboxSweeperAdapter
{
  readonly batchSize: number

  private readonly maxAttempts: number

  constructor(
    private readonly event: IInProcessEventEmitterAdapter,
    readonly repository: TransactionalOutboxMongoModelRepository,
    private readonly logger: ILoggerAdapter,
    config: TransactionalOutboxSweeperConfig
  ) {
    super(repository, TransactionalOutboxEntity)

    const { maxAttempts, batchSize } = TransactionalOutboxSweeperConfigSchema.parse(config)
    this.maxAttempts = maxAttempts
    this.batchSize = batchSize
  }

  async sweepExhausted(): Promise<OutboxSweptEvent[]> {
    const eligible = {
      status: { $in: [TransactionOutboxStatusEnum.PENDING, TransactionOutboxStatusEnum.PROCESSING] },
      attempts: { $gte: this.maxAttempts },
      $expr: {
        $or: [{ $eq: ['$leaseUntil', null] }, { $lte: ['$leaseUntil', '$$NOW'] }]
      }
    }

    const session = await this.repository.db.startSession()
    let swept: OutboxSweptEvent[] = []

    try {
      await session.withTransaction(async () => {
        swept = []

        const candidates = await this.repository
          .find(eligible, { _id: 1 })
          .sort({ id: 1 })
          .limit(this.batchSize)
          .session(session)
          .lean()

        if (candidates.length === 0) return

        const candidateIds = candidates.map(({ _id }) => _id)
        const update = await this.repository.updateMany(
          { ...eligible, _id: { $in: candidateIds } },
          [
            {
              $set: {
                status: TransactionOutboxStatusEnum.FAILED,
                failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
                lastError: { $ifNull: ['$lastError', TransactionalOutboxUtils.SWEPT_LAST_ERROR] },
                claimToken: null,
                leaseUntil: null,
                updatedAt: '$$NOW'
              }
            }
          ],
          { session, updatePipeline: true }
        )

        if (update.modifiedCount !== candidates.length) {
          throw new ApiInternalServerException({
            message: 'MongoDB did not sweep the full selected outbox batch',
            metadata: {
              code: 'MONGO_OUTBOX_SWEEP_BATCH_INCOMPLETE',
              selected: candidates.length,
              modified: update.modifiedCount
            }
          })
        }

        const rows = await this.repository
          .find({
            _id: { $in: candidateIds },
            status: TransactionOutboxStatusEnum.FAILED,
            failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED
          })
          .sort({ id: 1 })
          .session(session)
          .lean<TransactionalOutboxMongoModel[]>()

        swept = rows.map(({ id, eventId, attempts }) => ({ outboxId: id, eventId, attempts }))
      })
    } finally {
      await session.endSession()
    }

    for (const event of swept) {
      TransactionalOutboxUtils.emitEvent(this.event, this.logger, {
        type: TransactionOutboxLifecycleEventEnum.EXHAUSTED,
        ...event
      })
    }

    return swept
  }
}
