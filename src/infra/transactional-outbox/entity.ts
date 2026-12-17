/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import { BaseEntity } from '@/utils/domain'
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'

export enum TransactionOutboxStatusEnum {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  PUBLISHED = 'PUBLISHED',
  FAILED = 'FAILED'
}

export enum TransactionOutboxFailureKindEnum {
  EXHAUSTED = 'EXHAUSTED',
  PERMANENT = 'PERMANENT'
}

const ID = Schema.uuid().nullish()
const EventID = Schema.uuid()
const EventType = Schema.string().trim().min(1).max(255)
const AggregateType = Schema.string().trim().min(1).max(255).nullable().default(null)
const AggregateID = Schema.string().trim().min(1).max(255).nullable().default(null)
const Payload = Schema.unknown()
const Status = Schema.enum(TransactionOutboxStatusEnum).default(TransactionOutboxStatusEnum.PENDING)
const Attempts = Schema.int().min(0).default(0)
const LastError = Schema.string().nullable().default(null)
const OccurredAt = Schema.date().default(() => new Date())
const NextAttemptAt = Schema.date().default(() => new Date())
const ClaimToken = Schema.uuid().nullable().default(null)
const LeaseUntil = Schema.date().nullable().default(null)
const CreatedAt = Schema.date().optional()
const UpdatedAt = Schema.date().optional()
const PublishedAt = Schema.date().nullable().default(null)

export const TransactionalOutboxEntitySchema = Schema.object({
  id: ID,
  eventId: EventID,
  eventType: EventType,
  aggregateType: AggregateType,
  aggregateId: AggregateID,
  payload: Payload,
  status: Status,
  attempts: Attempts,
  lastError: LastError,
  occurredAt: OccurredAt,
  nextAttemptAt: NextAttemptAt,
  claimToken: ClaimToken,
  leaseUntil: LeaseUntil,
  createdAt: CreatedAt,
  updatedAt: UpdatedAt,
  publishedAt: PublishedAt
})

type TransactionalOutbox = InferSchema<typeof TransactionalOutboxEntitySchema>

export class TransactionalOutboxEntity extends BaseEntity<TransactionalOutbox>() {
  readonly eventId!: TransactionalOutbox['eventId']

  readonly eventType!: TransactionalOutbox['eventType']

  readonly aggregateType!: TransactionalOutbox['aggregateType']

  readonly aggregateId!: TransactionalOutbox['aggregateId']

  readonly payload!: TransactionalOutbox['payload']

  readonly status!: TransactionalOutbox['status']

  readonly attempts!: TransactionalOutbox['attempts']

  readonly lastError!: TransactionalOutbox['lastError']

  readonly occurredAt!: TransactionalOutbox['occurredAt']

  readonly nextAttemptAt!: TransactionalOutbox['nextAttemptAt']

  readonly claimToken!: TransactionalOutbox['claimToken']

  readonly leaseUntil!: TransactionalOutbox['leaseUntil']

  readonly publishedAt!: TransactionalOutbox['publishedAt']

  constructor(entity: TransactionalOutbox) {
    super(TransactionalOutboxEntitySchema)
    this.validate(entity)
    this.ensureID()
  }
}
