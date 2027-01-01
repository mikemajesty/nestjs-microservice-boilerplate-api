/**
 * MongoDB persistence model for transactional outbox records.
 *
 * Indexes are managed by migrations.
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/schema.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Connection, Document, PaginateModel,Schema as MongooseSchema } from 'mongoose'
import paginate from 'mongoose-paginate-v2'

import {
  TransactionalOutboxEntity,
  TransactionOutboxFailureKindEnum,
  TransactionOutboxStatusEnum
} from '@/infra/transactional-outbox/entity'
import { TransactionalOutboxUtils } from '@/infra/transactional-outbox/utils'
import { MongoRepositoryModelSessionType } from '@/utils/mongoose'

import { IMongoSchema, MongoConnectionName } from '../../types'

@Schema({
  collection: TransactionalOutboxUtils.STORAGE_NAME,
  autoIndex: false,
  timestamps: false,
  minimize: false,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
})
export class TransactionalOutboxMongo implements IMongoSchema<TransactionalOutboxMongoModel> {
  static readonly COLLECTION_NAME = TransactionalOutboxUtils.STORAGE_NAME

  @Prop({ required: true, type: String })
  id!: string

  @Prop({ required: true, type: String })
  eventId!: string

  @Prop({ required: true, type: String, maxlength: 255 })
  eventType!: string

  @Prop({ type: String, maxlength: 255, default: null })
  aggregateType!: string | null

  @Prop({ type: String, maxlength: 255, default: null })
  aggregateId!: string | null

  @Prop({
    type: MongooseSchema.Types.Mixed,
    required(this: TransactionalOutboxMongo) {
      return this.payload === undefined
    }
  })
  payload!: unknown

  @Prop({
    required: true,
    enum: TransactionOutboxStatusEnum,
    type: String,
    default: TransactionOutboxStatusEnum.PENDING
  })
  status!: TransactionOutboxStatusEnum

  @Prop({ enum: TransactionOutboxFailureKindEnum, type: String, default: null })
  failureKind!: TransactionOutboxFailureKindEnum | null

  @Prop({ required: true, type: Number, min: 0, default: 0 })
  attempts!: number

  @Prop({ type: String, default: null })
  lastError!: string | null

  @Prop({ required: true, type: Date })
  occurredAt!: Date

  @Prop({ required: true, type: Date })
  nextAttemptAt!: Date

  @Prop({ type: String, default: null })
  claimToken!: string | null

  @Prop({ type: Date, default: null })
  leaseUntil!: Date | null

  @Prop({ required: true, type: Date })
  createdAt!: Date

  @Prop({ required: true, type: Date })
  updatedAt!: Date

  @Prop({ type: Date, default: null })
  publishedAt!: Date | null

  repository(connection: Connection): TransactionalOutboxMongoModelRepository {
    return connection.model<TransactionalOutboxMongoModel, PaginateModel<TransactionalOutboxMongoModel>>(
      this.constructor.name,
      TransactionalOutboxMongoSchema as MongooseSchema
    )
  }

  connectionName = MongoConnectionName.PRIMARY
}

const TransactionalOutboxMongoSchema = SchemaFactory.createForClass(TransactionalOutboxMongo)
TransactionalOutboxMongoSchema.index(
  { eventId: 1 },
  { name: TransactionalOutboxUtils.EVENT_ID_UNIQUE_CONSTRAINT, unique: true }
)
TransactionalOutboxMongoSchema.index({ id: 1 }, { name: TransactionalOutboxUtils.ID_UNIQUE_INDEX, unique: true })
TransactionalOutboxMongoSchema.index(
  { status: 1, nextAttemptAt: 1, id: 1 },
  { name: TransactionalOutboxUtils.CLAIMABLE_INDEX }
)
TransactionalOutboxMongoSchema.index({ claimToken: 1 }, { name: TransactionalOutboxUtils.CLAIM_TOKEN_INDEX })
TransactionalOutboxMongoSchema.index(
  { status: 1, attempts: 1, leaseUntil: 1 },
  { name: TransactionalOutboxUtils.SWEEPABLE_INDEX }
)
TransactionalOutboxMongoSchema.index(
  { aggregateType: 1, aggregateId: 1, createdAt: 1 },
  { name: TransactionalOutboxUtils.AGGREGATE_INDEX }
)
TransactionalOutboxMongoSchema.plugin(paginate)

export { TransactionalOutboxMongoSchema }

export type TransactionalOutboxMongoModel = Document & TransactionalOutboxMongo & TransactionalOutboxEntity
export type TransactionalOutboxMongoModelRepository = MongoRepositoryModelSessionType<
  PaginateModel<TransactionalOutboxMongoModel>
>
