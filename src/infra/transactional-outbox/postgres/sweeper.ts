/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import type {
  TransactionalOutboxPostgresModel,
  TransactionalOutboxPostgresModelRepository
} from '@/infra/database/postgres/schemas/transactional-outbox'
import { TransactionalOutboxPostgresSchema } from '@/infra/database/postgres/schemas/transactional-outbox'
import { PostgresRepository } from '@/infra/repository/postgres/repository'
import { WithErrorOperation } from '@/utils/decorators'
import { OmitProperties } from '@/utils/types'

import type { ITransactionalOutboxSweeperAdapter } from '../adapter'
import { TransactionalOutboxEntity, TransactionOutboxFailureKindEnum, TransactionOutboxStatusEnum } from '../entity'
import type { OutboxSweptEvent, TransactionalOutboxSweeperRepositoryArgs } from '../types'
import { TransactionalOutboxSweeperConfigSchema, TransactionOutboxLifecycleEventEnum } from '../types'
import { TransactionalOutboxUtils } from '../utils'

/** Constant table name inserted as raw SQL by the `sql` tag (never user input). */
const TABLE = () => TransactionalOutboxPostgresSchema.TABLE_NAME

/**
 * Terminalizes events that reached `maxAttempts` but remained in
 * `PENDING`/`PROCESSING` because the worker died before calling `markFailed`.
 */
@WithErrorOperation()
export class TransactionalOutboxPostgresSweeperRepository
  extends PostgresRepository<TransactionalOutboxPostgresModel, TransactionalOutboxEntity>
  implements ITransactionalOutboxSweeperAdapter
{
  private readonly args: OmitProperties<
    TransactionalOutboxSweeperRepositoryArgs<TransactionalOutboxPostgresModelRepository>,
    `config`
  >
  readonly batchSize: number

  private readonly maxAttempts: number

  constructor(args: TransactionalOutboxSweeperRepositoryArgs<TransactionalOutboxPostgresModelRepository>) {
    super({ repository: args.repository, entity: TransactionalOutboxEntity })

    const { maxAttempts, batchSize } = TransactionalOutboxSweeperConfigSchema.parse(args.config)
    this.maxAttempts = maxAttempts
    this.batchSize = batchSize
    this.args = args
  }

  async sweepExhausted(): Promise<OutboxSweptEvent[]> {
    const [rows] = await this.args.repository.sql<[OutboxSweptEvent[], number]>`
      WITH to_sweep AS (
        SELECT t.id
        FROM ${TABLE} t
        WHERE t.status IN ('PENDING', 'PROCESSING')
          AND t.attempts >= ${this.maxAttempts}
          AND (t.lease_until IS NULL OR t.lease_until <= now())
        ORDER BY t.id
        LIMIT ${this.batchSize}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE ${TABLE} o
      SET status       = ${TransactionOutboxStatusEnum.FAILED}::outbox_status,
          failure_kind = ${TransactionOutboxFailureKindEnum.EXHAUSTED}::outbox_failure_kind,
          last_error   = COALESCE(o.last_error, ${TransactionalOutboxUtils.SWEPT_LAST_ERROR}),
          claim_token  = NULL,
          lease_until  = NULL,
          updated_at   = now()
      FROM to_sweep
      WHERE o.id = to_sweep.id
      RETURNING o.id AS "outboxId", o.event_id AS "eventId", o.attempts
    `

    for (const row of rows) {
      TransactionalOutboxUtils.emitEvent(this.args.event, this.args.logger, {
        type: TransactionOutboxLifecycleEventEnum.EXHAUSTED,
        outboxId: row.outboxId,
        eventId: row.eventId,
        attempts: row.attempts
      })
    }

    return rows
  }
}
