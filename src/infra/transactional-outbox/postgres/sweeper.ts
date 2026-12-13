/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import {
  TransactionalOutboxPostgresModel,
  TransactionalOutboxPostgresModelRepository,
  TransactionalOutboxSchema
} from '@/infra/database/postgres/schemas/transactional-outbox'
import type { ILoggerAdapter } from '@/infra/logger'
import { TypeORMRepository } from '@/infra/repository/postgres/repository'
import type { IInProcessEventEmitterAdapter } from '@/libs/event-emitter'
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'

import type { ITransactionalOutboxSweeperAdapter } from '../adapter'
import { TransactionalOutboxEntity, TransactionOutboxFailureKindEnum, TransactionOutboxStatusEnum } from '../entity'
import type { OutboxSweptEvent, TransactionOutboxLifecycleEvent } from '../types'
import { TransactionOutboxLifecycleEventEnum } from '../types'

/** Constant table name inserted as raw SQL by the `sql` tag (never user input). */
const TABLE = () => TransactionalOutboxSchema.TABLE_NAME

const SWEPT_LAST_ERROR = 'lease expired after max attempts'

export const TransactionalOutboxSweeperConfigSchema = Schema.object({
  maxAttempts: Schema.number().int().positive(),
  batchSize: Schema.number().int().positive()
}).strict()

export type TransactionalOutboxSweeperConfig = InferSchema<typeof TransactionalOutboxSweeperConfigSchema>

/**
 * Terminaliza eventos que atingiram `maxAttempts` mas ficaram em
 * `PENDING`/`PROCESSING` porque o worker morreu antes do `markFailed`.
 *
 * Usa o mesmo `maxAttempts` do repositório (ambos vêm do mesmo `forRoot`).
 * Só toca linhas com lease expirado, para não terminalizar um evento que um
 * worker vivo ainda está publicando.
 */
export class TransactionalOutboxSweeperRepository
  extends TypeORMRepository<TransactionalOutboxPostgresModel, TransactionalOutboxEntity>
  implements ITransactionalOutboxSweeperAdapter
{
  readonly batchSize: number

  private readonly maxAttempts: number

  constructor(
    private readonly event: IInProcessEventEmitterAdapter,
    readonly repository: TransactionalOutboxPostgresModelRepository,
    private readonly logger: ILoggerAdapter,
    config: TransactionalOutboxSweeperConfig
  ) {
    super(repository, TransactionalOutboxEntity)

    const { maxAttempts, batchSize } = TransactionalOutboxSweeperConfigSchema.parse(config)
    this.maxAttempts = maxAttempts
    this.batchSize = batchSize
  }

  async sweepExhausted(): Promise<OutboxSweptEvent[]> {
    const swept = await this.repository.sql<OutboxSweptEvent[]>`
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
          last_error   = COALESCE(o.last_error, ${SWEPT_LAST_ERROR}),
          claim_token  = NULL,
          lease_until  = NULL,
          updated_at   = now()
      FROM to_sweep
      WHERE o.id = to_sweep.id
      RETURNING o.id AS "outboxId", o.event_id AS "eventId", o.attempts
    `

    for (const row of swept) {
      this.emitEventInProcess({
        type: TransactionOutboxLifecycleEventEnum.EXHAUSTED,
        outboxId: row.outboxId,
        eventId: row.eventId,
        attempts: row.attempts
      })
    }

    return swept
  }

  /** O nome do evento vem de `payload.type`, então os dois não divergem. */
  private emitEventInProcess(payload: TransactionOutboxLifecycleEvent): void {
    try {
      this.event.emit<TransactionOutboxLifecycleEvent>({ event: payload.type, payload })
    } catch (error) {
      this.logger.warn({
        message: `error on emit event: ${payload.type}`,
        metadata: { cause: error, code: 'OUTBOX_EMIT_EVENT_FAILED' }
      })
    }
  }
}
