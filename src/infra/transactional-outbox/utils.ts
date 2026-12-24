/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import type { ILoggerAdapter } from '@/infra/logger'
import type { IInProcessEventEmitterAdapter } from '@/libs/event-emitter'
import { ApiBadRequestException, ApiConflictException, ApiInternalServerException } from '@/utils/exception'

import { TransactionalOutboxEntity, TransactionOutboxStatusEnum } from './entity'
import type { OutboxEnqueueInput, OutboxEnqueueOutput, TransactionOutboxLifecycleEvent } from './types'
import { OutboxEnqueueOutputSchema } from './types'

export class TransactionalOutboxUtils {
  static readonly STORAGE_NAME = 'transactional_outbox_records'
  static readonly EVENT_ID_UNIQUE_CONSTRAINT = 'uq_transactional_outbox_records_event_id'
  static readonly ID_UNIQUE_INDEX = 'uq_transactional_outbox_records_id'
  static readonly CLAIMABLE_INDEX = 'idx_transactional_outbox_records_claimable'
  static readonly CLAIM_TOKEN_INDEX = 'idx_transactional_outbox_records_claim_token'
  static readonly SWEEPABLE_INDEX = 'idx_transactional_outbox_records_sweepable'
  static readonly AGGREGATE_INDEX = 'idx_transactional_outbox_records_aggregate'

  static readonly DEFAULT_MAX_ATTEMPTS = 8
  static readonly DEFAULT_SWEEPER_INTERVAL_MS = 30_000
  static readonly DEFAULT_SWEEPER_BATCH_SIZE = 1_000

  static readonly LAST_ERROR_MAX_LENGTH = 2_000
  static readonly INVALID_ROW_RETRY_BASE_DELAY_SECONDS = 60
  static readonly INVALID_ROW_RETRY_EXPONENTIAL_BASE = 2
  static readonly INVALID_ROW_RETRY_MAX_EXPONENT = 4
  static readonly INVALID_ROW_RETRY_MAX_DELAY_SECONDS = 900
  static readonly MILLISECONDS_PER_SECOND = 1_000
  static readonly SWEPT_LAST_ERROR = 'lease expired after max attempts'

  static assertActiveEnqueueTransaction(isActive: boolean | undefined, operation: string): void {
    if (!isActive) {
      throw new ApiInternalServerException({
        message: 'transactional outbox enqueue requires an active transaction',
        metadata: {
          operation,
          code: 'OUTBOX_ENQUEUE_REQUIRES_ACTIVE_TRANSACTION'
        }
      })
    }
  }

  static assertAggregatePair(input: OutboxEnqueueInput, operation: string): void {
    const hasAggregateType = input.aggregateType !== null && input.aggregateType !== undefined
    const hasAggregateId = input.aggregateId !== null && input.aggregateId !== undefined

    if (hasAggregateType !== hasAggregateId) {
      throw new ApiBadRequestException({
        message: 'aggregateType and aggregateId must be provided together',
        metadata: {
          operation,
          code: 'OUTBOX_ENQUEUE_AGGREGATE_PAIR_INVALID'
        }
      })
    }
  }

  static createEntity(input: OutboxEnqueueInput, now = new Date(), operation?: string): TransactionalOutboxEntity {
    return new TransactionalOutboxEntity({
      eventId: input.eventId,
      eventType: input.eventType,
      aggregateType: input.aggregateType ?? null,
      aggregateId: input.aggregateId ?? null,
      payload: this.normalizeJsonPayload(input.payload, operation),
      status: TransactionOutboxStatusEnum.PENDING,
      attempts: 0,
      lastError: null,
      occurredAt: input.occurredAt ?? now,
      nextAttemptAt: now,
      claimToken: null,
      leaseUntil: null,
      publishedAt: null
    })
  }

  static normalizeJsonPayload(payload: unknown, operation: string | undefined): unknown {
    try {
      const serialized = JSON.stringify(payload)
      if (serialized === undefined) throw new Error('payload does not serialize to JSON')
      return JSON.parse(serialized)
    } catch (cause) {
      throw new ApiBadRequestException({
        message: 'outbox payload must be JSON-serializable',
        metadata: { operation: operation ?? undefined, code: 'OUTBOX_ENQUEUE_PAYLOAD_INVALID', cause }
      })
    }
  }

  static enqueueOutput(entity: TransactionalOutboxEntity): OutboxEnqueueOutput {
    return OutboxEnqueueOutputSchema.parse({ id: entity.id, eventId: entity.eventId })
  }

  static duplicateEventIdException(eventId: string, operation: string): ApiConflictException {
    return new ApiConflictException({
      message: `outbox event ${eventId} already exists`,
      metadata: {
        operation,
        code: 'OUTBOX_EVENT_ID_ALREADY_ENQUEUED',
        eventId
      }
    })
  }

  static formatSafeValidationReason(issues: readonly { path: readonly unknown[]; code: string }[]): string {
    return issues
      .map(({ path, code }) => `${path.length > 0 ? path.map(String).join('.') : '<root>'}: ${code}`)
      .join('; ')
  }

  static warnClaimLost(
    logger: ILoggerAdapter,
    eventId: string,
    operation: 'fail' | 'publish' | 'permanentFailure'
  ): void {
    const details = {
      fail: {
        message: `outbox claim lost while recording failure for event ${eventId}`,
        code: 'OUTBOX_FAILED_CLAIM_LOST'
      },
      publish: {
        message: `outbox claim lost after publishing event ${eventId}; it may be published again`,
        code: 'OUTBOX_PUBLISHED_CLAIM_LOST'
      },
      permanentFailure: {
        message: `outbox claim lost while marking event ${eventId} as permanently failed`,
        code: 'OUTBOX_PERMANENT_FAILURE_CLAIM_LOST'
      }
    }[operation]

    logger.warn({ message: details.message, metadata: { code: details.code, eventId } })
  }

  static logInvalidClaimedRow(logger: ILoggerAdapter, id: unknown, eventId: unknown, reason: string): void {
    logger.error(
      new ApiInternalServerException({
        message: 'invalid outbox row returned by claim; retry deferred',
        metadata: { code: 'OUTBOX_CLAIM_INVALID_ROW', id, eventId, reason }
      })
    )
  }

  static logInvalidRowDeferralFailure(logger: ILoggerAdapter, id: unknown, eventId: unknown, cause: unknown): void {
    logger.error(
      new ApiInternalServerException({
        message: 'failed to defer invalid outbox row',
        metadata: { code: 'OUTBOX_DEFER_INVALID_ROW_FAILED', id, eventId, cause }
      })
    )
  }

  static warnInvalidClaimLost(logger: ILoggerAdapter, id: unknown, eventId: unknown): void {
    logger.warn({
      message: 'outbox claim changed before invalid row could be deferred',
      metadata: { code: 'OUTBOX_CLAIM_INVALID_ROW_CLAIM_LOST', id, eventId }
    })
  }

  static emitEvent(
    event: IInProcessEventEmitterAdapter,
    logger: ILoggerAdapter,
    payload: TransactionOutboxLifecycleEvent
  ): void {
    try {
      event.emit<TransactionOutboxLifecycleEvent>({ event: payload.type, payload })
    } catch (error) {
      logger.warn({
        message: `error on emit event: ${payload.type}`,
        metadata: { cause: error, code: 'OUTBOX_EMIT_EVENT_FAILED' }
      })
    }
  }
}
