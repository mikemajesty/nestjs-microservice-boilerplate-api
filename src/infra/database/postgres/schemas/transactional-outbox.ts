/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/schema.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import { DynamicModule } from '@nestjs/common'
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm'
import { BaseEntity, Check, Column, CreateDateColumn, Entity, Index, Repository, UpdateDateColumn } from 'typeorm'

import {
  TransactionalOutboxEntity,
  TransactionOutboxFailureKindEnum,
  TransactionOutboxStatusEnum
} from '@/infra/transactional-outbox/entity'
import { TransactionalOutboxUtils } from '@/infra/transactional-outbox/utils'
import { AnyFunction, IPostgresSchema } from '@/utils/types'

import { PostgresConnectionName } from '../../types'

const TABLE_NAME = TransactionalOutboxUtils.STORAGE_NAME

@Entity({ name: TABLE_NAME })
@Index(TransactionalOutboxUtils.EVENT_ID_UNIQUE_CONSTRAINT, ['eventId'], { unique: true })
@Index(TransactionalOutboxUtils.CLAIMABLE_INDEX, ['nextAttemptAt', 'id'], {
  where: `"status" IN ('PENDING', 'PROCESSING')`
})
@Index(TransactionalOutboxUtils.SWEEPABLE_INDEX, ['status', 'attempts', 'leaseUntil'], {
  where: `"status" IN ('PENDING', 'PROCESSING')`
})
@Index(TransactionalOutboxUtils.AGGREGATE_INDEX, ['aggregateType', 'aggregateId', 'createdAt'])
@Check('ck_transactional_outbox_records_status', `"status" IN ('PENDING', 'PROCESSING', 'PUBLISHED', 'FAILED')`)
@Check('ck_transactional_outbox_records_attempts_nonnegative', '"attempts" >= 0')
@Check(
  'ck_transactional_outbox_records_claim_lease',
  `("status" = 'PROCESSING' AND "claim_token" IS NOT NULL AND "lease_until" IS NOT NULL)
    OR ("status" <> 'PROCESSING' AND "claim_token" IS NULL AND "lease_until" IS NULL)`
)
@Check(
  'ck_transactional_outbox_records_failure_kind',
  `("status" <> 'FAILED' AND "failure_kind" IS NULL)
    OR ("status" = 'FAILED' AND "failure_kind" IS NOT NULL AND "failure_kind" IN ('EXHAUSTED', 'PERMANENT'))`
)
@Check(
  'ck_transactional_outbox_records_published_at',
  `("status" = 'PUBLISHED' AND "published_at" IS NOT NULL)
    OR ("status" <> 'PUBLISHED' AND "published_at" IS NULL)`
)
@Check('ck_transactional_outbox_records_aggregate_pair', '("aggregate_type" IS NULL) = ("aggregate_id" IS NULL)')
export class TransactionalOutboxSchema extends BaseEntity implements IPostgresSchema {
  static readonly TABLE_NAME = TABLE_NAME

  @Column({ type: 'uuid', primary: true })
  id!: string

  @Column({ type: 'uuid' })
  eventId!: string

  @Column({ type: 'varchar', length: 255 })
  eventType!: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  aggregateType!: string | null

  @Column({ type: 'varchar', length: 255, nullable: true })
  aggregateId!: string | null

  @Column({ type: 'jsonb' })
  payload!: unknown

  @Column({
    type: 'enum',
    enum: TransactionOutboxStatusEnum,
    enumName: 'outbox_status',
    default: TransactionOutboxStatusEnum.PENDING
  })
  status!: TransactionOutboxStatusEnum

  @Column({
    type: 'enum',
    enum: TransactionOutboxFailureKindEnum,
    enumName: 'outbox_failure_kind',
    nullable: true,
    default: null
  })
  failureKind!: TransactionOutboxFailureKindEnum | null

  @Column({ type: 'integer', default: 0 })
  attempts!: number

  @Column({ type: 'text', nullable: true })
  lastError!: string | null

  @Column({ type: 'timestamptz', default: () => 'CURRENT_TIMESTAMP' })
  occurredAt!: Date

  @Column({ type: 'timestamptz', default: () => 'CURRENT_TIMESTAMP' })
  nextAttemptAt!: Date

  @Column({ type: 'uuid', nullable: true })
  claimToken!: string | null

  @Column({ type: 'timestamptz', nullable: true })
  leaseUntil!: Date | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt?: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt?: Date

  @Column({ type: 'timestamptz', nullable: true })
  publishedAt!: Date | null

  repository(): AnyFunction | string {
    return getRepositoryToken(TransactionalOutboxSchema, PostgresConnectionName.PRIMARY)
  }
}

export type TransactionalOutboxPostgresModel = TransactionalOutboxSchema & TransactionalOutboxEntity
export type TransactionalOutboxPostgresModelRepository = Repository<TransactionalOutboxPostgresModel>
export const TypeOrmTransactionalOutboxModule: DynamicModule = TypeOrmModule.forFeature(
  [TransactionalOutboxSchema],
  PostgresConnectionName.PRIMARY
)
