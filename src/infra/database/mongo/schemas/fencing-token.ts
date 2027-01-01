/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/schema.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Prop, Schema as MongoSchema, SchemaFactory } from '@nestjs/mongoose'
import mongoose, { Document, PaginateModel,Schema as MongooseSchema } from 'mongoose'
import paginate from 'mongoose-paginate-v2'

import { MongoRepositoryModelSessionType } from '@/utils/mongoose'

import { IMongoSchema, MongoConnectionName } from '../../types'

const COLLECTION_NAME = `fencing_counters`

@MongoSchema({
  autoIndex: true,
  timestamps: true,
  collection: COLLECTION_NAME,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
})
export class FencingCounterMongoSchema implements IMongoSchema<FencingCounterMongoModel> {
  static readonly COUNTER_ID = 'global'
  static readonly COLLECTION_NAME = COLLECTION_NAME

  @Prop({ type: String, default: FencingCounterMongoSchema.COUNTER_ID })
  _id!: string

  @Prop({ required: true, type: mongoose.Schema.Types.BigInt })
  value!: bigint

  repository(connection: mongoose.Connection): FencingCounterMongoModelRepository {
    return connection.model<FencingCounterMongoModel, PaginateModel<FencingCounterMongoModel>>(
      this.constructor.name,
      FencingCounterSchema as MongooseSchema
    )
  }

  connectionName = MongoConnectionName.PRIMARY
}

const FencingCounterSchema = SchemaFactory.createForClass(FencingCounterMongoSchema)

FencingCounterSchema.index({ deletedAt: 1 })
FencingCounterSchema.index({ deletedAt: 1, createdAt: -1 })
FencingCounterSchema.index({ deletedAt: 1, updatedAt: -1 })
FencingCounterSchema.index({ deletedAt: 1, createdAt: -1, _id: 1 })
FencingCounterSchema.virtual('id').get(function () {
  return this._id
})

FencingCounterSchema.plugin(paginate)

export type FencingCounterMongoModel = Document<string> & FencingCounterMongoSchema
export type FencingCounterMongoModelRepository = MongoRepositoryModelSessionType<
  PaginateModel<FencingCounterMongoModel>
>
