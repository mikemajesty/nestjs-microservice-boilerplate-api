/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/repository.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import {
  ClientSession,
  Document,
  InsertManyOptions,
  Model,
  mongo,
  MongooseUpdateQueryOptions,
  PaginateModel,
  QueryOptions,
  SaveOptions,
  Schema,
  UpdateQuery,
  UpdateWithAggregationPipeline
} from 'mongoose'

import { FencingCounterMongoSchema } from '@/infra/database/mongo/schemas/fencing-token'
import { DateUtils } from '@/utils/date'
import { NormalizeMongooseFilter } from '@/utils/decorators'
import { IEntity } from '@/utils/domain'
import { ApiBadRequestException, ApiInternalServerException, ApiNotFoundException } from '@/utils/exception'
import { FilterQuery, MongoRepositoryModelSessionType, MongoUtils } from '@/utils/mongoose'
import { ObjectUtils } from '@/utils/object'
import { PaginationInput, PaginationOutput, PaginationUtils } from '@/utils/pagination'
import { AnyType, EntityPartialKeys, OmitProperties } from '@/utils/types'

import { IRepository } from '../adapter'
import {
  ApiFencingTokenRejectedError,
  ApiOptimisticLockRejectedError,
  CreatedModel,
  CreatedOrUpdateModel,
  DatabaseOperationCommand,
  EntityConstructor,
  JoinType,
  MakePartialFilter,
  MongoDocument,
  MongoStartTransactionParams,
  RemovedModel,
  UpdatedModel,
  WithFencingTokenInput,
  WithOptimisticLock
} from '../types'
import { validateFindByCommandsFilter, WithDatabaseErrorContext } from '../utils'

export type MongoRepositoryArgs<Model extends MongoDocument, Entity extends IEntity> = {
  readonly repository: MongoRepositoryModelSessionType<PaginateModel<Model>>
  readonly entity: EntityConstructor<Entity>
}

@WithDatabaseErrorContext
export class MongoRepository<
  TModel extends MongoDocument = Document,
  TEntity extends IEntity = TModel & IEntity
> implements IRepository<TEntity> {
  private readonly deps: OmitProperties<MongoRepositoryArgs<TModel, TEntity>, `repository`>

  private mongoRepository: MongoRepositoryModelSessionType<PaginateModel<TModel>>

  constructor(args: Readonly<MongoRepositoryArgs<TModel, TEntity>>) {
    this.mongoRepository = args.repository
    Object.assign(this.mongoRepository, args.repository, { connection: args.repository.collection })
    this.deps = args
  }

  async updateWithOptimisticLock<TProperty extends keyof EntityPartialKeys<TEntity> & string, R>(
    versionProperty: TProperty,
    fn: (input: WithOptimisticLock<TEntity, TProperty>) => Promise<R>
  ): Promise<R> {
    this.assertNumericSchemaPath(versionProperty)

    return fn({
      applyOptimisticUpdate: async ({ criteria, patch, expectedVersion }) => {
        if (ObjectUtils.isPlainObject(criteria) && ObjectUtils.isEmpty(criteria)) {
          throw new ApiBadRequestException({
            message: 'Optimistic lock update criteria cannot be empty',
            metadata: {
              code: 'MONGO_OPTIMISTIC_LOCK_CRITERIA_EMPTY'
            }
          })
        }

        const invalidExpectedVersion =
          typeof expectedVersion === 'number'
            ? !Number.isSafeInteger(expectedVersion) || expectedVersion < 0
            : expectedVersion < 0n

        if (invalidExpectedVersion) {
          throw new ApiBadRequestException({
            message: 'Optimistic lock version must be a non-negative integer; number values must be safe integers',
            metadata: {
              code: 'OPTIMISTIC_LOCK_INVALID_VERSION',
              property: versionProperty,
              expectedVersion
            }
          })
        }

        const normalizedCriteria = MongoUtils.formatFilter<FilterQuery<TModel>>(criteria)

        const where: FilterQuery<TModel> = {
          ...normalizedCriteria,
          [versionProperty]: expectedVersion
        } as FilterQuery<TModel>

        const safePatch = { ...patch } as Partial<TEntity>
        delete safePatch[versionProperty]

        const update: UpdateQuery<TModel> = {
          $set: safePatch,
          $inc: {
            [versionProperty]: 1
          }
        } as UpdateQuery<TModel>

        const res = await this.mongoRepository.updateOne(where, update, {
          writeConcern: {
            w: 'majority'
          }
        })

        if (res.matchedCount === 0) {
          throw new ApiOptimisticLockRejectedError({
            version: expectedVersion,
            column: versionProperty
          })
        }
      }
    })
  }

  async updateWithFencingToken<TProperty extends keyof EntityPartialKeys<TEntity> & string, R>(
    fencingProperty: TProperty,
    fn: (input: WithFencingTokenInput<TEntity, TProperty>) => Promise<R>,
    fencingToken?: bigint
  ): Promise<R> {
    this.assertNumericSchemaPath(fencingProperty)

    if (fencingToken !== undefined && fencingToken <= 0n) {
      throw new ApiBadRequestException({
        message: 'External fencing token must be a positive bigint',
        metadata: { code: 'MONGO_FENCING_TOKEN_INVALID', fencingProperty }
      })
    }

    if (fencingToken !== undefined) {
      return this.runFencedUpdates(fencingProperty, fencingToken, fn)
    }

    const counter = await new FencingCounterMongoSchema().repository(this.mongoRepository.db).findOneAndUpdate(
      { _id: FencingCounterMongoSchema.COUNTER_ID },
      { $inc: { value: 1n } },
      {
        upsert: true,
        returnDocument: 'after',
        includeResultMetadata: false,
        writeConcern: { w: 'majority' }
      }
    )

    if (!counter) {
      throw new ApiInternalServerException({
        message: 'MongoDB fencing token counter is not initialized; run database migrations first',
        metadata: { code: 'MONGO_FENCING_TOKEN_COUNTER_NOT_INITIALIZED' }
      })
    }

    return this.runFencedUpdates(fencingProperty, BigInt(counter.value.toString()), fn)
  }

  private runFencedUpdates<TProperty extends keyof EntityPartialKeys<TEntity> & string, R>(
    fencingProperty: TProperty,
    fencingToken: bigint,
    fn: (input: WithFencingTokenInput<TEntity, TProperty>) => Promise<R>
  ): Promise<R> {
    return this.runInTransaction(
      (session) => {
        const applyFencedUpdate: WithFencingTokenInput<TEntity, TProperty>['applyFencedUpdate'] = async ({
          criteria,
          patch
        }) => {
          if (ObjectUtils.isEmpty(criteria)) {
            throw new ApiBadRequestException({
              message: 'Fenced update criteria cannot be empty (would update the whole table)',
              metadata: { code: 'MONGO_FENCING_CRITERIA_EMPTY' }
            })
          }
          const normalizedCriteria = MongoUtils.formatFilter<FilterQuery<TModel>>(criteria)
          const fencedFilter = {
            $and: [
              normalizedCriteria,
              {
                $or: [
                  { [fencingProperty]: { $lt: fencingToken } },
                  { [fencingProperty]: { $exists: false } },
                  { [fencingProperty]: null }
                ]
              }
            ]
          }
          const update = {
            $set: { ...patch, [fencingProperty]: fencingToken }
          } as UpdateQuery<TModel>
          const rejectFencing = (): never => {
            throw new ApiFencingTokenRejectedError({ token: fencingToken, column: fencingProperty })
          }
          const result = await this.mongoRepository
            .updateOne(fencedFilter, update, { session })
            .catch((error: unknown) => {
              if (isMongoWriteConflict(error)) rejectFencing()
              throw error
            })
          if (result.matchedCount === 0) {
            const exists = await this.mongoRepository.findOne(normalizedCriteria, { _id: 1 }, { session })
            if (exists) rejectFencing()
            throw new ApiNotFoundException({
              message: 'Fenced update criteria did not match any document',
              metadata: { code: 'MONGO_FENCING_CRITERIA_NO_MATCH', model: this.mongoRepository.modelName }
            })
          }
        }

        return fn({ transaction: session, fencingToken, applyFencedUpdate })
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary'
      }
    )
  }

  async runInTransaction<R>(
    fn: (session: ClientSession) => Promise<R>,
    params?: MongoStartTransactionParams
  ): Promise<R> {
    const session = await this.mongoRepository.db.startSession()
    try {
      session.startTransaction(params)

      const result = await fn(session)
      await session.commitTransaction()
      return result
    } catch (err) {
      if (session.inTransaction()) {
        await session.abortTransaction()
      }
      throw err
    } finally {
      await session.endSession()
    }
  }

  async applyPagination<R>(input: PaginationInput<R>, joins?: JoinType<TEntity>): Promise<PaginationOutput<TEntity>> {
    const populatePaths = this.getPopulatePaths(joins)
    const filter = Object.assign({}, input.search as FilterQuery<R>, { deletedAt: null })
    const cats = await this.mongoRepository.paginate(filter, {
      page: input.page,
      limit: input.limit,
      sort: input.sort as object,
      populate: populatePaths,
      options: {}
    })
    return {
      docs: this.hydrateAll(cats.docs).map((entity) => entity.toData() as TEntity),
      limit: input.limit,
      page: input.page,
      total: cats.totalDocs,
      totalPages: PaginationUtils.calculateTotalPages({ limit: input.limit, total: cats.totalDocs })
    }
  }

  async insertMany<TOptions>(documents: TEntity[], saveOptions?: TOptions): Promise<void> {
    await this.mongoRepository.insertMany(documents, saveOptions as InsertManyOptions)
  }

  async create<TOptions>(document: TEntity, saveOptions?: TOptions): Promise<CreatedModel> {
    const createdEntity = new this.mongoRepository({
      ...document,
      _id: (document as { _id?: string })._id || document.id
    })
    const savedResult = await createdEntity.save(saveOptions as SaveOptions)
    return { id: savedResult._id.toString(), created: !!savedResult._id }
  }

  async createOrUpdate<TDoc = UpdateWithAggregationPipeline | UpdateQuery<TEntity>>(
    document: TDoc,
    options?: unknown
  ): Promise<CreatedOrUpdateModel> {
    const doc = document as Record<string, AnyType>
    if (!doc['id']) {
      throw new ApiBadRequestException({ message: 'id is required', metadata: { code: 'CREATE_OR_UPDATE_MISSING_ID' } })
    }

    const exists = await this.findById(doc['id'])

    if (!exists) {
      const createdEntity = new this.mongoRepository({ ...document, _id: doc['id'] })
      const savedResult = await createdEntity.save(options as SaveOptions)
      return { id: savedResult._id.toString(), created: true, updated: false }
    }

    await this.mongoRepository.updateOne(
      { _id: doc['id'] },
      { $set: document as Record<string, unknown> },
      options as MongooseUpdateQueryOptions<IEntity>
    )

    return { id: doc['id'].toString(), created: false, updated: true }
  }

  @NormalizeMongooseFilter()
  async find<TFil = FilterQuery<TEntity>, TOptions = FilterQuery<IEntity>>(
    filter: TFil,
    options?: TOptions
  ): Promise<TEntity[]> {
    const defaultOptions = options
    const results = await this.mongoRepository.find(
      filter as FilterQuery<TModel>,
      undefined,
      defaultOptions as FilterQuery<IEntity>
    )
    return this.hydrateAll(results)
  }

  async findById(id: string | number): Promise<TEntity | null> {
    const model = await this.mongoRepository.findById(id)
    return model ? this.hydrate(model) : null
  }

  @NormalizeMongooseFilter()
  async findOne<TFil = FilterQuery<TEntity>, TQue = FilterQuery<IEntity>>(
    filter: TFil,
    options?: TQue
  ): Promise<TEntity | null> {
    const defaultOptions = options
    const data = await this.mongoRepository.findOne(
      filter as FilterQuery<TModel>,
      undefined,
      defaultOptions as FilterQuery<IEntity>
    )
    return data ? this.hydrate(data) : null
  }

  @NormalizeMongooseFilter()
  async findAll<TFil = FilterQuery<TEntity>, TOpt = FilterQuery<IEntity>>(
    filter?: TFil,
    options?: TOpt
  ): Promise<TEntity[]> {
    const defaultOptions = options
    const modelList = await this.mongoRepository.find(
      filter as FilterQuery<TModel>,
      undefined,
      defaultOptions as FilterQuery<IEntity>
    )
    return this.hydrateAll(modelList)
  }

  @NormalizeMongooseFilter()
  async remove<TQuery = FilterQuery<TEntity>, TOpt = unknown>(filter: TQuery, options?: TOpt): Promise<RemovedModel> {
    const { deletedCount } = await this.mongoRepository.deleteOne(
      filter as FilterQuery<TModel>,
      options as Parameters<Model<TModel>['deleteOne']>[1]
    )
    return { deletedCount: deletedCount || 0, deleted: !!deletedCount }
  }

  @NormalizeMongooseFilter()
  async updateOne<
    TQuery = FilterQuery<TEntity>,
    TUpdate = UpdateWithAggregationPipeline | UpdateQuery<TEntity>,
    TOptions = MongooseUpdateQueryOptions
  >(filter: TQuery, updated: TUpdate, options?: TOptions): Promise<UpdatedModel> {
    return await this.mongoRepository.updateOne(
      filter as FilterQuery<TModel>,
      { $set: Object.assign({}, updated) },
      options as MongooseUpdateQueryOptions
    )
  }

  @NormalizeMongooseFilter()
  async findOneAndUpdate<TQuery = FilterQuery<TEntity>, TUpdate = UpdateWithAggregationPipeline | UpdateQuery<TEntity>>(
    filter: TQuery,
    updated: TUpdate,
    options: unknown = {}
  ): Promise<TEntity | null> {
    const updateOptions = {
      ...(options as FilterQuery<IEntity>),
      returnDocument: 'after' as const
    } as QueryOptions

    const model = await this.mongoRepository.findOneAndUpdate(
      filter as FilterQuery<TModel>,
      { $set: updated as UpdateWithAggregationPipeline | UpdateQuery<TModel> },
      updateOptions
    )

    return model ? this.hydrate(model) : null
  }

  @NormalizeMongooseFilter()
  async updateMany<
    TQuery = FilterQuery<TEntity>,
    TUpdate = UpdateWithAggregationPipeline | UpdateQuery<TEntity>,
    TOptions = MongooseUpdateQueryOptions
  >(filter: TQuery, updated: TUpdate, options?: TOptions): Promise<UpdatedModel> {
    return await this.mongoRepository.updateMany(
      filter as FilterQuery<TModel>,
      { $set: updated as UpdateWithAggregationPipeline | UpdateQuery<TModel> },
      options as MongooseUpdateQueryOptions
    )
  }

  async findIn<TOptions = FilterQuery<IEntity>>(
    input: { [key in keyof TEntity]: string[] },
    options?: TOptions
  ): Promise<TEntity[]> {
    const where: FilterQuery<IEntity & Document<string>> = { deletedAt: null }
    const filter = MongoUtils.formatFilter<Record<string, string[]>>(input)

    for (const [key, values] of Object.entries(filter)) {
      Object.assign(where, { [key]: { $in: values } })
    }

    const data = await this.mongoRepository.find(where, undefined, options as FilterQuery<IEntity>)
    return this.hydrateAll(data)
  }

  async findOr<TOptions = FilterQuery<IEntity>>(
    propertyList: (keyof TEntity)[],
    value: string,
    options?: TOptions
  ): Promise<TEntity[]> {
    const filter = propertyList.map((key) => {
      return { [key === 'id' ? '_id' : key]: value }
    })

    const defaultOptions = options
    const data = await this.mongoRepository.find(
      { $or: filter as FilterQuery<TModel>[], deletedAt: null } as FilterQuery<IEntity>,
      undefined,
      defaultOptions as FilterQuery<IEntity>
    )
    return this.hydrateAll(data)
  }

  async findOneByCommands<TOptions = FilterQuery<IEntity>>(
    filterList: DatabaseOperationCommand<TEntity>[],
    options?: TOptions
  ): Promise<TEntity | null> {
    const searchList = this.buildCommandFilter(filterList)
    const defaultOptions = options
    const data = await this.mongoRepository.findOne(searchList, undefined, defaultOptions as FilterQuery<IEntity>)
    return data ? this.hydrate(data) : null
  }

  async findByCommands<TOptions = FilterQuery<IEntity>>(
    filterList: DatabaseOperationCommand<TEntity>[],
    options?: TOptions
  ): Promise<TEntity[]> {
    const searchList = this.buildCommandFilter(filterList)
    const defaultOptions = options
    const data = await this.mongoRepository.find(searchList, undefined, defaultOptions as FilterQuery<IEntity>)
    return this.hydrateAll(data)
  }

  @NormalizeMongooseFilter()
  async findOneWithExcludeFields<TQuery = FilterQuery<TEntity>, TOptions = FilterQuery<IEntity>>(
    filter: TQuery,
    excludeProperties: Array<keyof TEntity>,
    options?: TOptions
  ): Promise<TEntity | null> {
    const exclude = excludeProperties.map((e) => `-${e.toString()}`)
    const defaultOptions = options

    const data = await this.mongoRepository
      .findOne(filter as FilterQuery<TModel>, undefined, defaultOptions as FilterQuery<IEntity>)
      .select(exclude.join(' '))

    const entity = data ? this.hydrate(data) : null
    if (entity) {
      excludeProperties.forEach((property) => Reflect.deleteProperty(entity, property))
    }
    return entity
  }

  async findAllWithExcludeFields<TQuery = FilterQuery<TEntity>, TOptions = FilterQuery<IEntity>>(
    excludeProperties: Array<keyof TEntity>,
    filter?: TQuery,
    options?: TOptions
  ): Promise<TEntity[]> {
    const exclude = excludeProperties.map((e) => `-${e.toString()}`)
    const processedFilter = this.applyFilterWhenFilterParameterIsNotFirstOption(filter as FilterQuery<TModel>)
    const defaultOptions = options

    const data = await this.mongoRepository
      .find(processedFilter, undefined, defaultOptions as FilterQuery<IEntity>)
      .select(exclude.join(' '))

    return this.hydrateAll(data).map((entity) => {
      excludeProperties.forEach((property) => Reflect.deleteProperty(entity, property))
      return entity
    })
  }

  @NormalizeMongooseFilter()
  async findOneWithSelectFields<TQuery = FilterQuery<TEntity>, TOptions = FilterQuery<IEntity>>(
    filter: TQuery,
    includeProperties: Array<keyof TEntity>,
    options?: TOptions
  ): Promise<TEntity | null> {
    const include = includeProperties.map((e) => `${e.toString()}`)
    const defaultOptions = options

    const data = await this.mongoRepository
      .findOne(filter as FilterQuery<TModel>, undefined, defaultOptions as FilterQuery<IEntity>)
      .select(include.join(' '))

    return data ? this.hydrate(data) : null
  }

  async findAllWithSelectFields<TQuery = FilterQuery<TEntity>, TOptions = FilterQuery<IEntity>>(
    includeProperties: Array<keyof TEntity>,
    filter?: TQuery,
    options?: TOptions
  ): Promise<TEntity[]> {
    const include = includeProperties.map((e) => `${e.toString()}`)
    const processedFilter = this.applyFilterWhenFilterParameterIsNotFirstOption(filter as FilterQuery<TModel>)
    const defaultOptions = options

    const data = await this.mongoRepository
      .find(processedFilter, undefined, defaultOptions as FilterQuery<IEntity>)
      .select(include.join(' '))

    return this.hydrateAll(data)
  }

  @NormalizeMongooseFilter()
  async findOneWithRelation<Filter = MakePartialFilter<TEntity>>(
    filter: Filter,
    joins?: JoinType<TEntity>
  ): Promise<TEntity | null> {
    const populatePaths = this.getPopulatePaths(joins)

    const query = this.mongoRepository.findOne(filter as FilterQuery<TModel>)

    const finalQuery = populatePaths.reduce((queryAccumulator, path) => queryAccumulator.populate(path), query)

    const data = await finalQuery.exec()
    if (!data) {
      return null
    }
    return this.hydrate(data)
  }

  @NormalizeMongooseFilter()
  async findAllWithRelation<Filter = MakePartialFilter<TEntity>>(
    filter?: Filter,
    joins?: JoinType<TEntity>
  ): Promise<TEntity[]> {
    const populatePaths = this.getPopulatePaths(joins)

    const query = this.mongoRepository.find(filter ?? {})

    const finalQuery = populatePaths.reduce((queryAccumulator, path) => queryAccumulator.populate(path), query)

    const data = await finalQuery.exec()

    if (!data.length) {
      return []
    }

    return this.hydrateAll(data)
  }

  @NormalizeMongooseFilter()
  async exists<TQuery = MakePartialFilter<TEntity>>(filter: TQuery): Promise<boolean> {
    const query = this.mongoRepository.exists(filter as FilterQuery<TModel>)

    const result = await query
    return !!result
  }

  @NormalizeMongooseFilter()
  async existsOnUpdate<TQuery = MakePartialFilter<TEntity>>(filter: TQuery, id: string | number): Promise<boolean> {
    const query = { ...filter, _id: { $ne: id } }
    const operation = this.mongoRepository.exists(query as FilterQuery<TModel>)

    const result = await operation
    return !!result
  }

  @NormalizeMongooseFilter()
  async softRemove(entity: MakePartialFilter<TEntity>): Promise<TEntity> {
    return (await this.findOneAndUpdate(
      entity as FilterQuery<TEntity>,
      { deletedAt: DateUtils.now() } as UpdateQuery<TEntity>
    )) as TEntity
  }

  private NUMERIC_MONGOOSE_SCHEMA_TYPES = new Set<NumericMongooseSchemaType>([
    Schema.Types.BigInt.schemaName,
    Schema.Types.Decimal128.schemaName,
    Schema.Types.Double.schemaName,
    Schema.Types.Int32.schemaName,
    Schema.Types.Number.schemaName
  ])

  private assertNumericSchemaPath(property: string): void {
    const schemaPath = this.mongoRepository.schema.path(property)
    const isPrimary = property === 'id' || property === '_id' || schemaPath?.path === '_id'

    if (!schemaPath && !isPrimary) {
      throw new ApiBadRequestException({
        message: `Lock property '${property}' is not a mapped schema path`,
        metadata: { code: 'COLUMN_NOT_FOUND', property }
      })
    }

    if (
      isPrimary ||
      !schemaPath ||
      !this.NUMERIC_MONGOOSE_SCHEMA_TYPES.has(schemaPath.instance as NumericMongooseSchemaType)
    ) {
      throw new ApiBadRequestException({
        message: `Lock property '${property}' must be a non-primary-key numeric path`,
        metadata: {
          code: 'COLUMN_INVALID_TYPE',
          property,
          columnType: schemaPath?.instance,
          isPrimary
        }
      })
    }
  }

  private getPopulatePaths(joins?: JoinType<TEntity>): string[] {
    if (!joins) return []

    return Object.keys(joins).filter((key) => joins[key as keyof JoinType<TEntity>] === true)
  }

  private buildCommandFilter(filterList: DatabaseOperationCommand<TEntity>[]): FilterQuery<TModel> {
    const mongoSearch = {
      equal: { type: '$in', like: false },
      not_equal: { type: '$nin', like: false },
      not_contains: { type: '$nin', like: true },
      contains: { type: '$in', like: true }
    }

    const searchList: Record<string, unknown> = {}

    validateFindByCommandsFilter(filterList)

    for (const filter of filterList) {
      const command = mongoSearch[filter.command]

      if (command.like) {
        Object.assign(searchList, {
          [filter.property === 'id' ? '_id' : (filter.property as string)]: {
            [command.type]: filter.value.map(
              (value) => new RegExp(`${value as string}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
            )
          }
        })
        continue
      }

      Object.assign(searchList, {
        [filter.property === 'id' ? '_id' : (filter.property as string)]: { [command.type]: filter.value }
      })
    }

    Object.assign(searchList, { deletedAt: null })
    return searchList as FilterQuery<TModel>
  }

  private applyFilterWhenFilterParameterIsNotFirstOption(filter?: FilterQuery<TModel>): FilterQuery<TModel> {
    if (!filter) {
      return { deletedAt: null } as Record<string, unknown> as FilterQuery<TModel>
    }

    const processedFilter = { ...filter } as Record<string, unknown>

    if (processedFilter.id) {
      processedFilter._id = processedFilter.id
      delete processedFilter.id
    }

    if (!processedFilter.deletedAt) {
      processedFilter.deletedAt = null
    }

    return processedFilter as FilterQuery<TModel>
  }

  protected hydrate(document: TModel): TEntity {
    const object = document.toObject({ virtuals: true }) as TEntity
    if (!this.deps.entity || object instanceof this.deps.entity) {
      return object
    }
    return new this.deps.entity(object)
  }

  private hydrateAll(documents: TModel[]): TEntity[] {
    return documents.map((document) => this.hydrate(document))
  }
}

type NumericMongooseSchemaType =
  | typeof Schema.Types.BigInt.schemaName
  | typeof Schema.Types.Decimal128.schemaName
  | typeof Schema.Types.Double.schemaName
  | typeof Schema.Types.Int32.schemaName
  | typeof Schema.Types.Number.schemaName

const isMongoWriteConflict = (error: unknown): error is InstanceType<typeof mongo.MongoServerError> =>
  error instanceof mongo.MongoServerError && (error.code === 112 || error.codeName === 'WriteConflict')
