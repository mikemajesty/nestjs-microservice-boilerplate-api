/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import type { PaginateModel } from 'mongoose'
import type { Repository } from 'typeorm'

import type { IInProcessEventEmitterAdapter } from '@/libs/event-emitter'
import type { MongoRepositoryModelSessionType } from '@/utils/mongoose'
import { type InferSchema, Schema } from '@/utils/schema'

import type { TransactionalOutboxMongoModel } from '../database/mongo/schemas/transactional-outbox'
import type { TransactionalOutboxPostgresModel } from '../database/postgres/schemas/transactional-outbox'
import type { ILoggerAdapter } from '../logger'
import { TransactionOutboxFailureKindEnum, TransactionOutboxStatusEnum } from './entity'

export const TransactionalOutboxRepositoryConfigSchema = Schema.object({
  maxAttempts: Schema.number().int().positive()
}).strict()
export type TransactionalOutboxRepositoryConfig = InferSchema<typeof TransactionalOutboxRepositoryConfigSchema>

export const TransactionalOutboxSweeperConfigSchema = Schema.object({
  maxAttempts: Schema.number().int().positive(),
  batchSize: Schema.number().int().positive()
}).strict()
export type TransactionalOutboxSweeperConfig = InferSchema<typeof TransactionalOutboxSweeperConfigSchema>

const NEXT_ATTEMPT_AT_TOLERANCE_MS = 1_000

/**
 * Draft lifecycle signals for logging, metrics, or local observers.
 * This is not a stable API: names and payloads may change or be removed during implementation.
 * These signals are distinct from the domain events stored in the outbox table.
 */
export enum TransactionOutboxLifecycleEventEnum {
  ENQUEUED = 'transactional-outbox.enqueued',
  PUBLISHED = 'transactional-outbox.published',
  RETRY_SCHEDULED = 'transactional-outbox.retry-scheduled',
  EXHAUSTED = 'transactional-outbox.exhausted',
  PERMANENT_FAILURE = 'transactional-outbox.permanent-failure',
  CLAIM_RECOVERED = 'transactional-outbox.claim-recovered'
}

export type TransactionOutboxLifecycleEvent =
  | {
      type: TransactionOutboxLifecycleEventEnum.ENQUEUED
      outboxId: string
      eventId: string
      eventType: string
    }
  | {
      type: TransactionOutboxLifecycleEventEnum.PUBLISHED
      outboxId: string
      eventId: string
      publishedAt: Date
    }
  | {
      type: TransactionOutboxLifecycleEventEnum.RETRY_SCHEDULED
      outboxId: string
      eventId: string
      attempts: number
      nextAttemptAt: Date
    }
  | {
      type: TransactionOutboxLifecycleEventEnum.EXHAUSTED
      outboxId: string
      eventId: string
      attempts: number
    }
  | {
      type: TransactionOutboxLifecycleEventEnum.CLAIM_RECOVERED
      outboxId: string
      eventId: string
      previousLeaseUntil: Date
    }
  | {
      type: TransactionOutboxLifecycleEventEnum.PERMANENT_FAILURE
      outboxId: string
      eventId: string
      attempts: number
    }

export const OutboxEnqueueSchema = Schema.object({
  eventId: Schema.uuid(),
  eventType: Schema.string().trim().min(1).max(255),
  aggregateType: Schema.string().trim().min(1).max(255).optional(),
  aggregateId: Schema.string().trim().min(1).max(255).optional(),
  payload: Schema.unknown().refine((payload) => payload !== undefined, {
    message: 'Invalid input: expected nonoptional, received undefined'
  }),
  occurredAt: Schema.date().optional()
}).strict()

export type OutboxEnqueueInput = InferSchema<typeof OutboxEnqueueSchema>

export const OutboxEnqueueOutputSchema = Schema.object({
  eventId: Schema.uuid(),
  id: Schema.uuid()
}).strict()

export type OutboxEnqueueOutput = InferSchema<typeof OutboxEnqueueOutputSchema>

export const OutboxClaimSchema = Schema.object({
  limit: Schema.number().int().positive(),
  leaseSeconds: Schema.number().int().positive()
}).strict()

export type OutboxClaimInput = InferSchema<typeof OutboxClaimSchema>

export const OutboxClaimedEventSchema = Schema.object({
  id: Schema.uuid(),
  eventId: Schema.uuid(),
  eventType: Schema.string(),
  aggregateType: Schema.string().nullable(),
  aggregateId: Schema.string().nullable(),
  status: Schema.enum(TransactionOutboxStatusEnum),
  payload: Schema.unknown(),
  occurredAt: Schema.date(),
  attempts: Schema.number().int().nonnegative(),
  createdAt: Schema.date(),
  claimToken: Schema.uuid(),
  leaseUntil: Schema.date()
}).strict()

export type OutboxClaimedEvent = InferSchema<typeof OutboxClaimedEventSchema>

export const OutboxClaimOutputSchema = Schema.object({
  events: Schema.array(OutboxClaimedEventSchema)
}).strict()

export type OutboxClaimOutput = InferSchema<typeof OutboxClaimOutputSchema>

export const OutboxMarkPublishedSchema = Schema.object({
  eventId: Schema.uuid(),
  claimToken: Schema.uuid(),
  publishedAt: Schema.date().optional()
}).strict()

export type OutboxMarkPublishedInput = InferSchema<typeof OutboxMarkPublishedSchema>

export const OutboxMarkPublishedOutputSchema = Schema.discriminatedUnion('updated', [
  Schema.object({
    updated: Schema.literal(true),
    publishedAt: Schema.date().readonly()
  }).strict(),
  Schema.object({
    updated: Schema.literal(false)
  }).strict()
])

export type OutboxMarkPublishedOutput = InferSchema<typeof OutboxMarkPublishedOutputSchema>

export const OutboxMarkFailedSchema = Schema.object({
  eventId: Schema.uuid(),
  error: Schema.string().trim().min(1).max(2000),
  claimToken: Schema.uuid(),
  /**
   * When the retry becomes due. A past value would make the row immediately
   * claimable again and burn the remaining attempts in a tight loop. The
   * tolerance absorbs small clock drift between the caller and this process.
   */
  nextAttemptAt: Schema.date().refine((date) => date.getTime() >= Date.now() - NEXT_ATTEMPT_AT_TOLERANCE_MS, {
    message: 'nextAttemptAt must not be in the past'
  })
}).strict()

export type OutboxMarkFailedInput = InferSchema<typeof OutboxMarkFailedSchema>

export const OutboxMarkFailedOutputSchema = Schema.discriminatedUnion('updated', [
  Schema.object({
    updated: Schema.literal(true),
    status: Schema.enum([TransactionOutboxStatusEnum.PENDING, TransactionOutboxStatusEnum.FAILED]),
    currentAttempt: Schema.number().int().nonnegative().readonly()
  }).strict(),
  Schema.object({
    updated: Schema.literal(false)
  }).strict()
])

export type OutboxMarkFailedOutput = InferSchema<typeof OutboxMarkFailedOutputSchema>

export const OutboxMarkPermanentFailureSchema = Schema.object({
  eventId: Schema.uuid(),
  error: Schema.string().trim().min(1).max(2000),
  claimToken: Schema.uuid()
}).strict()

export type OutboxMarkPermanentFailureInput = InferSchema<typeof OutboxMarkPermanentFailureSchema>

export const OutboxMarkPermanentFailureOutputSchema = Schema.discriminatedUnion('updated', [
  Schema.object({
    updated: Schema.literal(true),
    failureKind: Schema.literal(TransactionOutboxFailureKindEnum.PERMANENT).readonly()
  }).strict(),
  Schema.object({ updated: Schema.literal(false) }).strict()
])

export type OutboxMarkPermanentFailureOutput = InferSchema<typeof OutboxMarkPermanentFailureOutputSchema>

/** A row the sweeper moved to `FAILED`/`EXHAUSTED`. */
export type OutboxSweptEvent = {
  outboxId: string
  eventId: string
  attempts: number
}

export type TransactionalOutboxModuleOptions = {
  /**
   * Maximum number of delivery attempts before a message is considered exhausted.
   *
   * Must be a positive integer. It is the single source for every check below:
   * - `claimPending` refuses to claim rows whose `attempts` already reached this
   *   value, so a poison message is never re-claimed indefinitely.
   * - `markFailed` terminalizes the row as `FAILED`/`EXHAUSTED` once `attempts`
   *   reaches this value.
   * - `sweepExhausted` terminalizes rows that reached this value but were left
   *   orphaned because the worker died before calling `markFailed`.
   *
   * How many retries make sense is a business decision for the domain, so
   * override it when the default does not fit.
   *
   * @default 8
   */
  maxAttempts?: number

  /**
   * Optional background sweeper that terminalizes poison messages.
   *
   * A poison message is a row that reached `maxAttempts` but stayed in
   * `PENDING`/`PROCESSING` because the worker crashed (OOM, timeout, kill)
   * before calling `markFailed`. Without the sweeper, those rows are never
   * re-claimed (the claim filters `attempts < maxAttempts`) and never become
   * `FAILED` — they sit orphaned forever.
   *
   * Omit this field (or set `enabled: false`) to disable the sweeper. When
   * disabled, no timer is registered and no background query runs.
   */
  sweeper?: {
    /**
     * Whether to run the sweeper. Required when `sweeper` is provided.
     *
     * Enable this in production once the outbox is actively publishing. Leave
     * it off while the outbox is not yet in use — there is no cost to enabling
     * it later.
     *
     * If multiple contexts share the same `transactional_outbox` table, enable
     * the sweeper in only one of them, using the global `maxAttempts`.
     * Concurrent sweepers with different limits will terminalize each other's
     * messages prematurely.
     * @default false
     */
    enabled: boolean

    /**
     * How often the sweeper runs, in milliseconds.
     *
     * The sweeper is a maintenance job, not a latency-sensitive path: a poison
     * message can wait a few seconds before being terminalized without any
     * practical impact. Defaults to `30_000` (30s).
     *
     * Lower values drain orphaned rows faster but add query load. Raise it if
     * the outbox is mostly idle and you want to reduce background noise.
     *
     * @default 30_000
     */
    intervalMs?: number

    /**
     * Maximum number of rows terminalized per sweep batch.
     *
     * Each call processes at most `batchSize` rows. The sweeper service requests
     * another batch while the previous one is full, so a backlog drains without
     * waiting for the next interval while each operation remains bounded.
     *
     * Tune this only if you observe a large backlog draining too slowly.
     * Defaults to `1_000`.
     *
     * @default 1_000
     */
    batchSize?: number
  }
}

export type TransactionalOutboxRepositoryArgs<
  IRepo extends
    | Repository<TransactionalOutboxPostgresModel>
    | MongoRepositoryModelSessionType<PaginateModel<TransactionalOutboxMongoModel>>
> = {
  readonly event: IInProcessEventEmitterAdapter
  readonly repository: IRepo
  readonly logger: ILoggerAdapter
  readonly config: TransactionalOutboxRepositoryConfig
}

export type TransactionalOutboxSweeperRepositoryArgs<
  IRepo extends
    | Repository<TransactionalOutboxPostgresModel>
    | MongoRepositoryModelSessionType<PaginateModel<TransactionalOutboxMongoModel>>
> = {
  readonly event: IInProcessEventEmitterAdapter
  readonly repository: IRepo
  readonly logger: ILoggerAdapter
  readonly config: TransactionalOutboxSweeperConfig
}
