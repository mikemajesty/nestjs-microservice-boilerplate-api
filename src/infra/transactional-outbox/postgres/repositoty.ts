/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import {
  TransactionalOutboxPostgresModel,
  TransactionalOutboxPostgresModelRepository,
  TransactionalOutboxSchema
} from '@/infra/database/postgres/schemas/transactional-outbox'
import { ILoggerAdapter } from '@/infra/logger'
import { TypeORMRepository } from '@/infra/repository/postgres/repository'
import { IInProcessEventEmitterAdapter } from '@/libs/event-emitter'
import { ValidateSchema } from '@/utils/decorators'
import { ApiInternalServerException } from '@/utils/exception'
import { Schema } from '@/utils/schema'

import { ITransactionalOutboxRepository } from '../adapter'
import { TransactionalOutboxEntity, TransactionOutboxFailureKindEnum, TransactionOutboxStatusEnum } from '../entity'
import {
  OutboxClaimedEvent,
  OutboxClaimedEventSchema,
  OutboxClaimInput,
  OutboxClaimOutput,
  OutboxClaimSchema,
  OutboxMarkFailedInput,
  OutboxMarkFailedOutput,
  OutboxMarkFailedSchema,
  OutboxMarkPermanentFailureInput,
  OutboxMarkPermanentFailureOutput,
  OutboxMarkPermanentFailureSchema,
  OutboxMarkPublishedInput,
  OutboxMarkPublishedOutput,
  OutboxMarkPublishedSchema,
  TransactionOutboxLifecycleEvent,
  TransactionOutboxLifecycleEventEnum
} from '../types'
import {
  TransactionalOutboxRepositoryConfig,
  MarkFailedRow,
  MarkPublishedRow,
  MarkPermanentFailureRow,
  DeferredInvalidClaimedRow
} from './types'

const LAST_ERROR_MAX_LENGTH = 2_000
const INVALID_ROW_RETRY_BASE_DELAY_SECONDS = 60
const INVALID_ROW_RETRY_MAX_DELAY_SECONDS = 900
const INVALID_ROW_RETRY_MAX_EXPONENT = 4

/** Constant table name inserted as raw SQL by the `sql` tag (never user input). */
const TABLE = () => TransactionalOutboxSchema.TABLE_NAME

/** Com NaN ou 0, `attempts < maxAttempts` é sempre falso e o claim volta vazio sem erro. */
export const TransactionalOutboxRepositoryConfigSchema = Schema.object({
  maxAttempts: Schema.number().int().positive()
}).strict()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function formatSafeValidationReason(issues: readonly { path: readonly unknown[]; code: string }[]): string {
  return issues
    .map(({ path, code }) => `${path.length > 0 ? path.map(String).join('.') : '<root>'}: ${code}`)
    .join('; ')
}

/**
 * Repositório Postgres do transactional outbox.
 *
 * `maxAttempts` é política de retry, injetada no construtor a partir de
 * `TransactionalOutboxPostgresModule.forRoot({ maxAttempts })`. O claim e o
 * `markFailed` usam esse valor; o sweeper (`TransactionalOutboxSweeperRepository`)
 * recebe o mesmo valor do mesmo `forRoot`.
 */
export class TransactionalOutboxPostgresRepository
  extends TypeORMRepository<TransactionalOutboxPostgresModel, TransactionalOutboxEntity>
  implements ITransactionalOutboxRepository
{
  private readonly maxAttempts: number

  constructor(
    private readonly event: IInProcessEventEmitterAdapter,
    readonly repository: TransactionalOutboxPostgresModelRepository,
    private readonly logger: ILoggerAdapter,
    config: TransactionalOutboxRepositoryConfig
  ) {
    super(repository, TransactionalOutboxEntity)

    const { maxAttempts } = TransactionalOutboxRepositoryConfigSchema.parse(config)
    this.maxAttempts = maxAttempts
  }

  /**
   * Reivindica um lote de eventos elegíveis e devolve os válidos, ordenados
   * por `occurredAt` e `id`.
   *
   * O claim incrementa `attempts`; esse valor é mantido quando uma linha
   * inválida volta a `PENDING`. O backoff exponencial dá tempo para uma versão
   * compatível assumir, enquanto `maxAttempts` limita os adiamentos e o sweeper
   * terminaliza linhas que atingem o limite.
   * A ordenação é apenas dentro do lote retornado; com vários workers, não
   * garante ordem de publicação nem ordem por agregado.
   */
  @ValidateSchema(OutboxClaimSchema)
  async claimPending(input: OutboxClaimInput): Promise<OutboxClaimOutput> {
    // Literais alinham o predicado ao índice parcial de linhas claimable.
    const rows = await this.repository.sql<unknown[]>`
      WITH claimed AS (
        SELECT t.id
        FROM ${TABLE} t
        WHERE t.status IN ('PENDING', 'PROCESSING')
          AND t.attempts < ${this.maxAttempts}
          AND t.next_attempt_at <= now()
          AND (t.lease_until IS NULL OR t.lease_until <= now())
        ORDER BY t.next_attempt_at ASC, t.id ASC
        LIMIT ${input.limit}
        FOR UPDATE SKIP LOCKED
      ),
      updated AS (
        UPDATE ${TABLE} o
        SET status       = ${TransactionOutboxStatusEnum.PROCESSING}::outbox_status,
            claim_token  = gen_random_uuid(),
            lease_until  = now() + make_interval(secs => ${input.leaseSeconds}),
            attempts     = o.attempts + 1,
            updated_at   = now()
        FROM claimed
        WHERE o.id = claimed.id
        RETURNING
          o.id,
          o.event_id       AS "eventId",
          o.event_type     AS "eventType",
          o.aggregate_type AS "aggregateType",
          o.aggregate_id   AS "aggregateId",
          o.status,
          o.payload,
          o.occurred_at    AS "occurredAt",
          o.attempts,
          o.created_at     AS "createdAt",
          o.claim_token    AS "claimToken",
          o.lease_until    AS "leaseUntil"
      )
      SELECT * FROM updated
      ORDER BY "occurredAt" ASC, id ASC
    `

    const events: OutboxClaimedEvent[] = []

    for (const row of rows) {
      const parsed = OutboxClaimedEventSchema.safeParse(row)

      if (parsed.success) {
        events.push(parsed.data)
        continue
      }

      await this.deferInvalidClaimedRow(row, formatSafeValidationReason(parsed.error.issues))
    }

    return { events }
  }

  /**
   * Marca falha transitória de publicação.
   *
   * Se `attempts >= maxAttempts` (já incrementado no claim), terminaliza como
   * `FAILED` com `failureKind = EXHAUSTED`. Caso contrário, agenda retry:
   * `PENDING` com `nextAttemptAt` e `failureKind = NULL`.
   *
   * O CAS é feito por `claim_token`: se o lease expirou e outro worker
   * re-claimou, `updated = false` e nada é sobrescrito.
   */
  @ValidateSchema(OutboxMarkFailedSchema)
  async markFailed({
    claimToken,
    error,
    eventId,
    nextAttemptAt
  }: OutboxMarkFailedInput): Promise<OutboxMarkFailedOutput> {
    const [row] = await this.repository.sql<MarkFailedRow[]>`
      UPDATE ${TABLE} o
      SET status = CASE
            WHEN o.attempts >= ${this.maxAttempts}
            THEN ${TransactionOutboxStatusEnum.FAILED}::outbox_status
            ELSE ${TransactionOutboxStatusEnum.PENDING}::outbox_status
          END,
          failure_kind = CASE
            WHEN o.attempts >= ${this.maxAttempts}
            THEN ${TransactionOutboxFailureKindEnum.EXHAUSTED}::outbox_failure_kind
            ELSE NULL
          END,
          last_error = ${error.slice(0, LAST_ERROR_MAX_LENGTH)},
          next_attempt_at = CASE
            WHEN o.attempts >= ${this.maxAttempts} THEN o.next_attempt_at
            ELSE ${nextAttemptAt}
          END,
          claim_token  = NULL,
          lease_until  = NULL,
          updated_at   = now()
      WHERE o.event_id = ${eventId}
        AND o.claim_token = ${claimToken}
      RETURNING o.id AS "outboxId", o.status, o.attempts AS "currentAttempt"
    `

    if (!row) return { updated: false }

    if (row.status === TransactionOutboxStatusEnum.FAILED) {
      this.emitEventInProcess({
        type: TransactionOutboxLifecycleEventEnum.EXHAUSTED,
        outboxId: row.outboxId,
        eventId,
        attempts: row.currentAttempt
      })
    } else {
      this.emitEventInProcess({
        type: TransactionOutboxLifecycleEventEnum.RETRY_SCHEDULED,
        outboxId: row.outboxId,
        eventId,
        attempts: row.currentAttempt,
        nextAttemptAt
      })
    }

    return { updated: true, status: row.status, currentAttempt: row.currentAttempt }
  }

  /**
   * Marca o evento como publicado, apenas se o claim ainda for do chamador.
   *
   * CAS por `claim_token`: se o lease expirou e outro worker re-claimou (ou o
   * sweeper terminalizou), `updated = false`. Como este método só é chamado
   * depois de uma publicação bem-sucedida, esse caso é logado: o evento saiu,
   * mas a linha não reflete isso. `publishedAt` é opcional; se ausente, o
   * banco usa `now()`.
   */
  @ValidateSchema(OutboxMarkPublishedSchema)
  async markPublished({
    claimToken,
    eventId,
    publishedAt
  }: OutboxMarkPublishedInput): Promise<OutboxMarkPublishedOutput> {
    const [row] = await this.repository.sql<MarkPublishedRow[]>`
      UPDATE ${TABLE} o
      SET status       = ${TransactionOutboxStatusEnum.PUBLISHED}::outbox_status,
          published_at = COALESCE(${publishedAt ?? null}, now()),
          claim_token  = NULL,
          lease_until  = NULL,
          updated_at   = now()
      WHERE o.event_id = ${eventId}
        AND o.claim_token = ${claimToken}
      RETURNING o.id AS "outboxId", o.published_at AS "publishedAt"
    `

    if (!row) {
      this.logger.warn({
        message: `outbox claim lost after publishing event ${eventId}; it may be published again`,
        metadata: { code: 'OUTBOX_PUBLISHED_CLAIM_LOST', eventId }
      })
      return { updated: false }
    }

    this.emitEventInProcess({
      type: TransactionOutboxLifecycleEventEnum.PUBLISHED,
      outboxId: row.outboxId,
      eventId,
      publishedAt: row.publishedAt
    })

    return { updated: true, publishedAt: row.publishedAt }
  }

  /**
   * Terminaliza o evento como FAILED por erro não-retryable (400, payload inválido).
   *
   * Não consome `maxAttempts` e não agenda retry: vai direto para `FAILED` com
   * `failureKind = PERMANENT`. O CAS é feito por `claim_token`; se o lease
   * expirou e outro worker re-claimou, `updated = false`.
   */
  @ValidateSchema(OutboxMarkPermanentFailureSchema)
  async markPermanentFailure({
    claimToken,
    error,
    eventId
  }: OutboxMarkPermanentFailureInput): Promise<OutboxMarkPermanentFailureOutput> {
    const [row] = await this.repository.sql<MarkPermanentFailureRow[]>`
      UPDATE ${TABLE} o
      SET status       = ${TransactionOutboxStatusEnum.FAILED}::outbox_status,
          failure_kind = ${TransactionOutboxFailureKindEnum.PERMANENT}::outbox_failure_kind,
          last_error   = ${error.slice(0, LAST_ERROR_MAX_LENGTH)},
          claim_token  = NULL,
          lease_until  = NULL,
          updated_at   = now()
      WHERE o.event_id = ${eventId}
        AND o.claim_token = ${claimToken}
      RETURNING
        o.id            AS "outboxId",
        o.failure_kind  AS "failureKind",
        o.attempts      AS "currentAttempt"
    `

    if (!row) return { updated: false }

    this.emitEventInProcess({
      type: TransactionOutboxLifecycleEventEnum.PERMANENT_FAILURE,
      outboxId: row.outboxId,
      eventId,
      attempts: row.currentAttempt
    })

    return { updated: true, failureKind: row.failureKind }
  }

  /**
   * O claim incrementa `attempts`; esse valor é mantido quando a linha volta a
   * `PENDING`. O backoff exponencial dá tempo para uma versão compatível assumir,
   * enquanto `maxAttempts` limita adiamentos repetidos e o sweeper terminaliza
   * linhas que atingem o limite. O CAS impede alterar uma linha re-reivindicada.
   * O motivo registra apenas caminhos e códigos, nunca valores inválidos.
   */
  private async deferInvalidClaimedRow(row: unknown, reason: string): Promise<void> {
    const record = isRecord(row) ? row : {}
    const id = record.id
    const claimToken = record.claimToken
    const eventId = record.eventId

    this.logger.error(
      new ApiInternalServerException({
        message: 'invalid outbox row returned by claim; retry deferred',
        metadata: { code: 'OUTBOX_CLAIM_INVALID_ROW', id, eventId, reason }
      })
    )

    if (typeof id !== 'string' || typeof claimToken !== 'string') return

    try {
      const [deferred] = await this.repository.sql<DeferredInvalidClaimedRow[]>`
        UPDATE ${TABLE} o
        SET status          = ${TransactionOutboxStatusEnum.PENDING}::outbox_status,
            last_error      = ${`invalid claimed row: ${reason}`.slice(0, LAST_ERROR_MAX_LENGTH)},
            next_attempt_at = now() + make_interval(
              secs => LEAST(
                ${INVALID_ROW_RETRY_BASE_DELAY_SECONDS}::double precision
                  * power(
                    2::double precision,
                    LEAST(o.attempts - 1, ${INVALID_ROW_RETRY_MAX_EXPONENT})::double precision
                  ),
                ${INVALID_ROW_RETRY_MAX_DELAY_SECONDS}::double precision
              )
            ),
            claim_token     = NULL,
            lease_until     = NULL,
            updated_at      = now()
        WHERE o.id = ${id}
          AND o.claim_token = ${claimToken}
        RETURNING o.id AS "outboxId"
      `

      if (!deferred) {
        this.logger.warn({
          message: 'outbox claim changed before invalid row could be deferred',
          metadata: { code: 'OUTBOX_CLAIM_INVALID_ROW_CLAIM_LOST', id, eventId }
        })
      }
    } catch (error) {
      this.logger.error(
        new ApiInternalServerException({
          message: 'failed to defer invalid outbox row',
          metadata: { code: 'OUTBOX_DEFER_INVALID_ROW_FAILED', id, eventId, cause: error }
        })
      )
    }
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
