/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */

import {
  TransactionalOutboxPostgresModel,
  TransactionalOutboxPostgresModelRepository,
  TransactionalOutboxPostgresSchema
} from '@/infra/database/postgres/schemas/transactional-outbox'
import { PostgresRepository } from '@/infra/repository/postgres/repository'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { ObjectUtils } from '@/utils/object'
import { OmitProperties } from '@/utils/types'

import { ITransactionalOutboxRepository } from '../adapter'
import { TransactionalOutboxEntity, TransactionOutboxFailureKindEnum, TransactionOutboxStatusEnum } from '../entity'
import type {
  OutboxClaimedEvent,
  OutboxClaimInput,
  OutboxClaimOutput,
  OutboxMarkFailedInput,
  OutboxMarkFailedOutput,
  OutboxMarkPermanentFailureInput,
  OutboxMarkPermanentFailureOutput,
  OutboxMarkPublishedInput,
  OutboxMarkPublishedOutput,
  TransactionalOutboxRepositoryArgs
} from '../types'
import {
  OutboxClaimedEventSchema,
  OutboxClaimSchema,
  OutboxMarkFailedSchema,
  OutboxMarkPermanentFailureSchema,
  OutboxMarkPublishedSchema,
  TransactionalOutboxRepositoryConfigSchema,
  TransactionOutboxLifecycleEventEnum
} from '../types'
import { TransactionalOutboxUtils } from '../utils'
import type { DeferredInvalidClaimedRow, MarkFailedRow, MarkPermanentFailureRow, MarkPublishedRow } from './types'

/** Constant table name inserted as raw SQL by the `sql` tag (never user input). */
const TABLE = () => TransactionalOutboxPostgresSchema.TABLE_NAME

/**
 * PostgreSQL transactional outbox repository.
 *
 * `maxAttempts` is the retry policy, injected through the constructor from
 * `TransactionalOutboxPostgresModule.forRoot({ maxAttempts })`. The claim and
 * `markFailed` use this value; the sweeper (`TransactionalOutboxPostgresSweeperRepository`)
 * receives the same value from the same `forRoot` call.
 */
@WithErrorOperation()
export class TransactionalOutboxPostgresRepository
  extends PostgresRepository<TransactionalOutboxPostgresModel, TransactionalOutboxEntity>
  implements ITransactionalOutboxRepository
{
  private readonly args: OmitProperties<
    TransactionalOutboxRepositoryArgs<TransactionalOutboxPostgresModelRepository>,
    `config`
  >

  private readonly maxAttempts: number

  constructor(args: TransactionalOutboxRepositoryArgs<TransactionalOutboxPostgresModelRepository>) {
    super({ repository: args.repository, entity: TransactionalOutboxEntity })
    this.args = args
    this.maxAttempts = TransactionalOutboxRepositoryConfigSchema.parse(args.config).maxAttempts
  }

  /**
   * Claims a batch of eligible events and returns the valid rows, ordered by
   * `occurredAt` and `id`.
   *
   * Claiming increments `attempts`; this value is preserved when an invalid row
   * returns to `PENDING`. Exponential backoff gives a compatible version time
   * to take over, while `maxAttempts` limits deferrals and the sweeper
   * terminalizes rows that reach the limit.
   * Ordering applies only within the returned batch. With multiple workers, it
   * does not guarantee publication order or per-aggregate order.
   */
  @ValidateSchema(OutboxClaimSchema)
  async claimPending(input: OutboxClaimInput): Promise<OutboxClaimOutput> {
    // Literals align the predicate with the partial index for claimable rows.
    const rows = await this.args.repository.sql<unknown[]>`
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

      await this.deferInvalidClaimedRow(row, TransactionalOutboxUtils.formatSafeValidationReason(parsed.error.issues))
    }

    return { events }
  }

  /**
   * Marks a transient publish failure.
   *
   * If `attempts >= maxAttempts` (already incremented during claim), the row is
   * terminalized as `FAILED` with `failureKind = EXHAUSTED`. Otherwise, it
   * schedules a retry: `PENDING` with `nextAttemptAt` and `failureKind = NULL`.
   *
   * The CAS uses `claim_token`: if the lease expired and another worker claimed
   * the row again, `updated = false` and nothing is overwritten.
   */
  @ValidateSchema(OutboxMarkFailedSchema)
  async markFailed({
    claimToken,
    error,
    eventId,
    nextAttemptAt
  }: OutboxMarkFailedInput): Promise<OutboxMarkFailedOutput> {
    const [rows] = await this.args.repository.sql<[MarkFailedRow[], number]>`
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
          last_error = ${error.slice(0, TransactionalOutboxUtils.LAST_ERROR_MAX_LENGTH)},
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
    const [row] = rows

    if (!row) {
      TransactionalOutboxUtils.warnClaimLost(this.args.logger, eventId, 'fail')
      return { updated: false }
    }

    if (row.status === TransactionOutboxStatusEnum.FAILED) {
      TransactionalOutboxUtils.emitEvent(this.args.event, this.args.logger, {
        type: TransactionOutboxLifecycleEventEnum.EXHAUSTED,
        outboxId: row.outboxId,
        eventId,
        attempts: row.currentAttempt
      })

      return { updated: true, status: row.status, currentAttempt: row.currentAttempt }
    }

    TransactionalOutboxUtils.emitEvent(this.args.event, this.args.logger, {
      type: TransactionOutboxLifecycleEventEnum.RETRY_SCHEDULED,
      outboxId: row.outboxId,
      eventId,
      attempts: row.currentAttempt,
      nextAttemptAt
    })

    return { updated: true, status: row.status, currentAttempt: row.currentAttempt }
  }

  /**
   * Marks the event as published only if the claim still belongs to the caller.
   *
   * CAS uses `claim_token`: if the lease expired and another worker claimed the
   * row again (or the sweeper terminalized it), `updated = false`. Since this
   * method is called only after successful publication, this case is logged:
   * the event was published, but the row does not reflect that. `publishedAt`
   * is optional; if omitted, the database uses `now()`.
   */
  @ValidateSchema(OutboxMarkPublishedSchema)
  async markPublished({
    claimToken,
    eventId,
    publishedAt
  }: OutboxMarkPublishedInput): Promise<OutboxMarkPublishedOutput> {
    const [rows] = await this.args.repository.sql<[MarkPublishedRow[], number]>`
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
    const [row] = rows

    if (!row) {
      TransactionalOutboxUtils.warnClaimLost(this.args.logger, eventId, 'publish')
      return { updated: false }
    }

    TransactionalOutboxUtils.emitEvent(this.args.event, this.args.logger, {
      type: TransactionOutboxLifecycleEventEnum.PUBLISHED,
      outboxId: row.outboxId,
      eventId,
      publishedAt: row.publishedAt
    })

    return { updated: true, publishedAt: row.publishedAt }
  }

  /**
   * Terminalizes the event as `FAILED` for a non-retryable error (e.g. HTTP 400
   * or an invalid payload).
   *
   * This does not consume `maxAttempts` or schedule a retry. It moves directly
   * to `FAILED` with `failureKind = PERMANENT`. CAS uses `claim_token`; if the
   * lease expired and another worker claimed the row again, `updated = false`.
   */
  @ValidateSchema(OutboxMarkPermanentFailureSchema)
  async markPermanentFailure({
    claimToken,
    error,
    eventId
  }: OutboxMarkPermanentFailureInput): Promise<OutboxMarkPermanentFailureOutput> {
    const [rows] = await this.args.repository.sql<[MarkPermanentFailureRow[], number]>`
      UPDATE ${TABLE} o
      SET status       = ${TransactionOutboxStatusEnum.FAILED}::outbox_status,
          failure_kind = ${TransactionOutboxFailureKindEnum.PERMANENT}::outbox_failure_kind,
          last_error   = ${error.slice(0, TransactionalOutboxUtils.LAST_ERROR_MAX_LENGTH)},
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
    const [row] = rows

    if (!row) {
      TransactionalOutboxUtils.warnClaimLost(this.args.logger, eventId, 'permanentFailure')
      return { updated: false }
    }

    TransactionalOutboxUtils.emitEvent(this.args.event, this.args.logger, {
      type: TransactionOutboxLifecycleEventEnum.PERMANENT_FAILURE,
      outboxId: row.outboxId,
      eventId,
      attempts: row.currentAttempt
    })

    return { updated: true, failureKind: row.failureKind }
  }

  /**
   * Claiming increments `attempts`; this value is preserved when the row returns
   * to `PENDING`. Exponential backoff gives a compatible version time to take
   * over, while `maxAttempts` limits repeated deferrals and the sweeper
   * terminalizes rows that reach the limit. CAS prevents changing a row that has
   * been claimed again. The reason records only paths and codes, never invalid
   * values.
   */
  private async deferInvalidClaimedRow(row: unknown, reason: string): Promise<void> {
    const record = ObjectUtils.isPlainObject(row) ? row : {}
    const id = record.id
    const claimToken = record.claimToken
    const eventId = record.eventId

    TransactionalOutboxUtils.logInvalidClaimedRow(this.args.logger, id, eventId, reason)

    if (typeof id !== 'string' || typeof claimToken !== 'string') return

    try {
      const [rows] = await this.args.repository.sql<[DeferredInvalidClaimedRow[], number]>`
        UPDATE ${TABLE} o
        SET status          = ${TransactionOutboxStatusEnum.PENDING}::outbox_status,
            last_error      = ${`invalid claimed row: ${reason}`.slice(0, TransactionalOutboxUtils.LAST_ERROR_MAX_LENGTH)},
            next_attempt_at = now() + make_interval(
              secs => LEAST(
                ${TransactionalOutboxUtils.INVALID_ROW_RETRY_BASE_DELAY_SECONDS}::double precision
                  * power(
                    ${TransactionalOutboxUtils.INVALID_ROW_RETRY_EXPONENTIAL_BASE}::double precision,
                    LEAST(o.attempts - 1, ${TransactionalOutboxUtils.INVALID_ROW_RETRY_MAX_EXPONENT})::double precision
                  ),
                ${TransactionalOutboxUtils.INVALID_ROW_RETRY_MAX_DELAY_SECONDS}::double precision
              )
            ),
            claim_token     = NULL,
            lease_until     = NULL,
            updated_at      = now()
        WHERE o.id = ${id}
          AND o.claim_token = ${claimToken}
        RETURNING o.id AS "outboxId"
      `

      if (rows.length === 0) {
        TransactionalOutboxUtils.warnInvalidClaimLost(this.args.logger, id, eventId)
      }
    } catch (error) {
      TransactionalOutboxUtils.logInvalidRowDeferralFailure(this.args.logger, id, eventId, error)
    }
  }
}
