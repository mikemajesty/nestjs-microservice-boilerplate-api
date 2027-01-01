/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/schema.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import mongoose, { Document, PaginateModel,Schema as MongooseSchema } from 'mongoose'
import paginate from 'mongoose-paginate-v2'

import { CatEntity } from '@/core/cat/entity/cat'
import { MongoRepositoryModelSessionType } from '@/utils/mongoose'

import { IMongoSchema, MongoConnectionName } from '../../types'

@Schema({
  collection: 'cats',
  autoIndex: true,
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
})
export class CatMongoSchema implements IMongoSchema<CatMongoModel> {
  @Prop({ type: String })
  _id!: string

  @Prop({ min: 0, max: 200, required: true, type: String })
  name!: string

  @Prop({ min: 0, max: 200, required: true, type: String })
  breed!: string

  @Prop({ min: 0, max: 200, required: true, type: Number })
  age!: number

  @Prop({ type: Date, default: null })
  deletedAt!: Date

  repository(connection: mongoose.Connection): MongoRepositoryModelSessionType<PaginateModel<CatMongoModel, {}, {}>> {
    return connection.model<CatMongoModel, PaginateModel<CatMongoModel>>(
      this.constructor.name,
      CatSchema as MongooseSchema
    )
  }

  connectionName = MongoConnectionName.PRIMARY
}

const CatSchema = SchemaFactory.createForClass(CatMongoSchema)

CatSchema.index({ name: 1 }, { partialFilterExpression: { deletedAt: { $eq: null } } })

CatSchema.index({ deletedAt: 1 })

CatSchema.index({ deletedAt: 1, createdAt: -1 })
CatSchema.index({ deletedAt: 1, updatedAt: -1 })

CatSchema.index({ deletedAt: 1, createdAt: -1, _id: 1 })

CatSchema.plugin(paginate)

CatSchema.virtual('id').get(function () {
  return this._id
})

export type CatMongoModel = Document<string> & CatEntity
export type CatMongoModelRepository = MongoRepositoryModelSessionType<PaginateModel<CatMongoModel>>
