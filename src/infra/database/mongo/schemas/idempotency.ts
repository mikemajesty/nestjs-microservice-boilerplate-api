/**
 * MongoDB persistence model for idempotency records.
 *
 * Indexes are created by migrations. In particular, expiresAt is deliberately
 * not a TTL index because callers may still need the EXPIRED result.
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/schema.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Connection, Document, PaginateModel,Schema as MongooseSchema } from 'mongoose'
import paginate from 'mongoose-paginate-v2'

import { IdempotencyScopeEnum, IdempotencyStatusEnum } from '@/infra/idempotency/entity'
import { MongoRepositoryModelSessionType } from '@/utils/mongoose'

import { IMongoSchema, MongoConnectionName } from '../../types'

@Schema({
  collection: 'idempotency_records',
  autoIndex: false,
  timestamps: false,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
})
export class IdempotencyMongo implements IMongoSchema<IdempotencyMongoModel> {
  static readonly COLLECTION_NAME = 'idempotency_records'

  @Prop({ required: true, type: String })
  id!: string

  @Prop({ required: true, enum: IdempotencyScopeEnum, type: String })
  scope!: IdempotencyScopeEnum

  @Prop({ required: true, type: String })
  owner!: string

  @Prop({ required: true, type: String, maxlength: 255 })
  namespace!: string

  @Prop({ required: true, type: String, maxlength: 255 })
  key!: string

  @Prop({ required: true, type: String, minlength: 64, maxlength: 64 })
  fingerprint!: string

  @Prop({ required: true, enum: IdempotencyStatusEnum, type: String })
  status!: IdempotencyStatusEnum

  @Prop({ type: Number, default: null })
  responseStatus!: number | null

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  responseBody!: unknown

  @Prop({ required: true, type: Date })
  createdAt!: Date

  @Prop({ required: true, type: Date })
  updatedAt!: Date

  @Prop({ required: true, type: Date })
  expiresAt!: Date

  repository(connection: Connection): IdempotencyMongoModelRepository {
    return connection.model<IdempotencyMongoModel, PaginateModel<IdempotencyMongoModel>>(
      this.constructor.name,
      IdempotencyMongoSchema as MongooseSchema
    )
  }

  connectionName = MongoConnectionName.PRIMARY
}

const IdempotencyMongoSchema = SchemaFactory.createForClass(IdempotencyMongo)
IdempotencyMongoSchema.index(
  { scope: 1, namespace: 1, key: 1 },
  { name: 'uq_idempotency_records_scope_namespace_key', unique: true }
)
IdempotencyMongoSchema.plugin(paginate)

export { IdempotencyMongoSchema }

export type IdempotencyMongoModel = Document & IdempotencyMongo
export type IdempotencyMongoModelRepository = MongoRepositoryModelSessionType<PaginateModel<IdempotencyMongoModel>>
