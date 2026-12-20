/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/repository.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import {
  BaseEntity,
  ColumnType,
  EntityManager,
  FindManyOptions,
  FindOneOptions,
  FindOptionsOrder,
  FindOptionsSelect,
  FindOptionsWhere,
  In,
  IsNull,
  Not,
  QueryDeepPartialEntity,
  Raw,
  Repository,
  SaveOptions
} from 'typeorm'
import { PrimaryGeneratedColumnType } from 'typeorm/driver/types/ColumnTypes.js'
import { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata.js'

import { PostgresFencingTokenSeq } from '@/infra/database/types'
import { NormalizeTypeOrmFilter } from '@/utils/decorators'
import { IEntity } from '@/utils/domain'
import { ApiBadRequestException, ApiInternalServerException, ApiNotFoundException } from '@/utils/exception'
import { ObjectUtils } from '@/utils/object'
import { PaginationInput, PaginationOutput, PaginationUtils } from '@/utils/pagination'
import { EntityPartialKeys } from '@/utils/types'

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
  PostgresStartTransactionParams,
  RemovedModel,
  UpdatedModel,
  WithFencingTokenInput,
  WithOptimisticLock
} from '../types'
import { createRelations, WithDatabaseErrorContext } from '../utils'

const escapeLikeValue = (value: unknown): string => `${String(value)}`.replace(/[\\%_]/g, '\\$&')

export class TypeORMRepository<
  TModel extends BaseEntity & IEntity = BaseEntity & IEntity,
  TEntity extends IEntity = TModel
> implements IRepository<TEntity> {
  private readonly BIGINT_COLUMN_TYPES = new Set<PrimaryGeneratedColumnType>(['bigint', 'int8']) as Set<ColumnType>

  constructor(
    readonly repository: Repository<TModel>,
    private readonly Entity: EntityConstructor<TEntity>
  ) {}

  @WithDatabaseErrorContext
  async updateWithOptimisticLock<TProperty extends keyof EntityPartialKeys<TEntity> & string, R>(
    versionProperty: TProperty,
    fn: (input: WithOptimisticLock<TEntity, TProperty>) => Promise<R>
  ): Promise<R> {
    return fn({
      applyOptimisticUpdate: async ({ criteria, patch, expectedVersion }) => {
        const column = this.repository.metadata.findColumnWithPropertyName(versionProperty)

        this.assertNumericColumn(column as ColumnMetadata, versionProperty)

        const nextVersion = this.incrementVersion(expectedVersion, column as ColumnMetadata, versionProperty)

        if (ObjectUtils.isPlainObject(criteria) && ObjectUtils.isEmpty(criteria)) {
          throw new ApiBadRequestException({
            message: 'Optimistic lock update criteria cannot be empty (would update the whole table)',
            metadata: { code: 'POSTGRES_OPTIMISTIC_LOCK_CRITERIA_EMPTY' }
          })
        }

        const where = { ...criteria, [versionProperty]: expectedVersion } as FindOptionsWhere<TModel>

        const res = await this.repository.update(where, {
          ...patch,
          [versionProperty]: nextVersion
        } as QueryDeepPartialEntity<TModel>)

        if (res.affected === 0) {
          throw new ApiOptimisticLockRejectedError({
            version: expectedVersion,
            column: versionProperty
          })
        }
      }
    })
  }

  @WithDatabaseErrorContext
  async updateWithFencingToken<TProperty extends keyof EntityPartialKeys<TEntity> & string, R>(
    fencingProperty: TProperty,
    fn: (input: WithFencingTokenInput<TEntity, TProperty>) => Promise<R>,
    fencingToken?: bigint
  ): Promise<R> {
    const column = this.repository.metadata.findColumnWithPropertyName(fencingProperty)
    this.assertNumericColumn(column, fencingProperty)

    if (fencingToken !== undefined && fencingToken <= 0n) {
      throw new ApiBadRequestException({
        message: 'External fencing token must be a positive bigint',
        metadata: { code: 'POSTGRES_FENCING_TOKEN_INVALID', fencingProperty }
      })
    }

    return this.runInTransaction(async (manager) => {
      const nextToken =
        fencingToken ??
        BigInt((await manager.query(`SELECT nextval($1::regclass) AS token`, [PostgresFencingTokenSeq]))[0].token)
      return this.runFencedUpdates(manager, fencingProperty, column, nextToken, fn)
    })
  }

  private runFencedUpdates<TProperty extends keyof EntityPartialKeys<TEntity> & string, R>(
    manager: EntityManager,
    fencingProperty: TProperty,
    column: ColumnMetadata,
    fencingToken: bigint,
    fn: (input: WithFencingTokenInput<TEntity, TProperty>) => Promise<R>
  ): Promise<R> {
    const fencingColumn = this.repository.manager.dataSource.driver.escape(column.databaseName)
    const fencingTokenString = fencingToken.toString()
    const fencedCondition = `COALESCE(${fencingColumn}, 0) < CAST(:fencingToken AS bigint)`
    const applyFencedUpdate: WithFencingTokenInput<TEntity, TProperty>['applyFencedUpdate'] = async ({
      criteria,
      patch
    }) => {
      if (ObjectUtils.isEmpty(criteria)) {
        throw new ApiBadRequestException({
          message: 'Fenced update criteria cannot be empty (would update the whole table)',
          metadata: { code: 'POSTGRES_FENCING_CRITERIA_EMPTY' }
        })
      }

      const res = await manager
        .createQueryBuilder()
        .update(this.repository.target)
        .set({
          ...patch,
          [fencingProperty]: fencingTokenString
        } as QueryDeepPartialEntity<TModel>)
        .where(criteria)
        .andWhere(fencedCondition, { fencingToken: fencingTokenString })
        .execute()

      if (res.affected === 0) {
        const exists = await manager
          .createQueryBuilder()
          .select('1')
          .from(this.repository.target, 't')
          .where(criteria)
          .limit(1)
          .getExists()

        if (exists) {
          throw new ApiFencingTokenRejectedError({ token: fencingToken, column: fencingProperty })
        }

        throw new ApiNotFoundException({
          message: 'Fenced update criteria did not match any document',
          metadata: {
            code: 'POSTGRES_FENCING_CRITERIA_NO_MATCH',
            model: this.repository.metadata.name
          }
        })
      }
    }

    return fn({ transaction: manager, fencingToken, applyFencedUpdate })
  }

  @WithDatabaseErrorContext
  async runInTransaction<R>(
    fn: (manager: EntityManager) => Promise<R>,
    params?: PostgresStartTransactionParams
  ): Promise<R> {
    const queryRunner = this.repository.manager.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction(params?.isolationLevel)
    try {
      const result = await fn(queryRunner.manager)
      await queryRunner.commitTransaction()
      return result
    } catch (err) {
      if (queryRunner.isTransactionActive) {
        await queryRunner.rollbackTransaction()
      }
      throw err
    } finally {
      await queryRunner.release()
    }
  }

  @WithDatabaseErrorContext
  async applyPagination<R>(input: PaginationInput<R>, joins?: JoinType<TEntity>): Promise<PaginationOutput<TEntity>> {
    const skip = PaginationUtils.calculateSkip(input)

    const relations = createRelations(joins)

    const [docs, total] = await this.repository.findAndCount({
      take: input.limit,
      skip,
      order: input.sort as FindOptionsOrder<TModel>,
      where: { ...input.search, deletedAt: IsNull() } as FindOptionsWhere<TModel>,
      relations: relations as FindManyOptions<TModel>['relations']
    })

    return {
      docs: this.hydrateAll(docs).map((entity) => entity.toData() as TEntity),
      total,
      page: input.page,
      limit: input.limit,
      totalPages: PaginationUtils.calculateTotalPages({ limit: input.limit, total })
    }
  }

  @WithDatabaseErrorContext
  async findOr(propertyList: (keyof TEntity)[], value: string): Promise<TEntity[]> {
    const filter = propertyList.map((property) => {
      return { [property]: value, deletedAt: IsNull() }
    })

    const models = await this.repository.find({
      where: filter as FindOptionsWhere<TModel>[] | FindOptionsWhere<TModel>
    })
    return this.hydrateAll(models)
  }

  @WithDatabaseErrorContext
  async create<TOptions = SaveOptions>(document: TEntity, saveOptions?: TOptions): Promise<CreatedModel> {
    const entity = this.repository.create(document as unknown as TModel)
    const model = await entity.save(saveOptions as SaveOptions)
    return { created: model.hasId(), id: model.id }
  }

  @WithDatabaseErrorContext
  async findById(id: string): Promise<TEntity | null> {
    const model = await this.repository.findOne({ where: { id } } as FindOneOptions<TModel>)
    return model ? this.hydrate(model) : null
  }

  @WithDatabaseErrorContext
  async insertMany(document: TEntity[]): Promise<void> {
    await this.repository.insert(document as object[])
  }

  @WithDatabaseErrorContext
  async createOrUpdate<TUpdate = EntityPartialKeys<TEntity>>(updated: TUpdate): Promise<CreatedOrUpdateModel> {
    const documentEntity: IEntity = updated as IEntity
    if (!documentEntity?.id) {
      throw new ApiInternalServerException({
        message: `${ObjectUtils.nameOf<IEntity>(`id`)} is required`,
        metadata: {
          code: 'CREATE_OR_UPDATE_ID_REQUIRED'
        }
      })
    }

    const exists = await this.findById(documentEntity.id)

    if (!exists) {
      const created = await this.create(updated as unknown as TEntity)

      return { id: created.id, created: true, updated: false }
    }

    const row = await this.repository.update({ id: exists.id } as FindOptionsWhere<TModel>, updated as object)

    return { id: exists.id, created: false, updated: (row.affected || 0) > 0 }
  }

  @WithDatabaseErrorContext
  async findAll(): Promise<TEntity[]> {
    return this.hydrateAll(await this.repository.find())
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async find<TQuery = MakePartialFilter<TEntity>>(filter: TQuery): Promise<TEntity[]> {
    const models = await this.repository.find({
      where: filter
    } as FindOneOptions<TModel>)
    return this.hydrateAll(models)
  }

  @WithDatabaseErrorContext
  async findIn(filter: { [key in keyof MakePartialFilter<TEntity>]: string[] }): Promise<TEntity[]> {
    const where: { [key: string]: unknown } = {
      deletedAt: IsNull()
    }

    for (const key of Object.keys(filter)) {
      if (key === 'deletedAt') continue
      where[key] = In((filter as { [key: string]: string[] })[key])
    }

    const models = await this.repository.find({
      where
    } as FindOneOptions<TModel>)
    return this.hydrateAll(models)
  }

  @WithDatabaseErrorContext
  async findOneByCommands(filterList: DatabaseOperationCommand<TEntity>[]): Promise<TEntity | null> {
    const searchList: { [key: string]: unknown } = {}

    const postgresSearch = {
      equal: {
        query: (value: unknown[]) =>
          Raw((alias) => `${alias} ILIKE ANY(:values)`, { values: value.map(escapeLikeValue) }),
        like: false
      },
      not_equal: {
        query: (value: unknown[]) =>
          Raw((alias) => `${alias} NOT ILIKE ALL(:values)`, { values: value.map(escapeLikeValue) }),
        like: false
      },
      not_contains: {
        query: (value: unknown[]) =>
          Raw((alias) => `${alias} NOT ILIKE ALL(:values)`, {
            values: value.map((v) => `%${escapeLikeValue(v)}%`)
          }),
        like: true
      },
      contains: {
        query: (value: unknown[]) =>
          Raw((alias) => `${alias} ILIKE ANY(:values)`, { values: value.map((v) => `%${escapeLikeValue(v)}%`) }),
        like: true
      }
    }

    for (const filter of filterList) {
      searchList[`${filter.property.toString()}`] = postgresSearch[filter.command].query(filter.value)
    }

    const result = await this.repository.findOne({
      where: searchList
    } as FindOneOptions<TModel>)

    if (!result) {
      return null
    }

    return this.hydrate(result)
  }

  @WithDatabaseErrorContext
  async findByCommands(filterList: DatabaseOperationCommand<TEntity>[]): Promise<TEntity[]> {
    const searchList: { [key: string]: unknown } = {}

    const postgresSearch = {
      equal: {
        query: (value: unknown[]) =>
          Raw((alias) => `${alias} ILIKE ANY(:values)`, { values: value.map(escapeLikeValue) }),
        like: false
      },
      not_equal: {
        query: (value: unknown[]) =>
          Raw((alias) => `${alias} NOT ILIKE ALL(:values)`, { values: value.map(escapeLikeValue) }),
        like: false
      },
      not_contains: {
        query: (value: unknown[]) =>
          Raw((alias) => `${alias} NOT ILIKE ALL(:values)`, {
            values: value.map((v) => `%${escapeLikeValue(v)}%`)
          }),
        like: true
      },
      contains: {
        query: (value: unknown[]) =>
          Raw((alias) => `${alias} ILIKE ANY(:values)`, { values: value.map((v) => `%${escapeLikeValue(v)}%`) }),
        like: true
      }
    }

    for (const filter of filterList) {
      searchList[`${filter.property.toString()}`] = postgresSearch[filter.command].query(filter.value)
    }

    const models = await this.repository.find({
      where: searchList
    } as FindOneOptions<TModel>)
    return this.hydrateAll(models)
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async remove<TQuery = MakePartialFilter<TEntity>>(filter: TQuery): Promise<RemovedModel> {
    const data = await this.repository.delete(filter as FindOptionsWhere<TModel>)
    return { deletedCount: data.affected || 0, deleted: !!data.affected }
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async findOne<TQuery = MakePartialFilter<TEntity>>(filter: TQuery): Promise<TEntity | null> {
    const model = await this.repository.findOne({
      where: filter
    } as FindOneOptions<TModel>)
    return model ? this.hydrate(model) : null
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async updateOne<TQuery = MakePartialFilter<TEntity>, TUpdate = EntityPartialKeys<TEntity>>(
    filter: TQuery,
    updated: TUpdate
  ): Promise<UpdatedModel> {
    const data = await this.repository.update(filter as FindOptionsWhere<TModel>, Object.assign({}, updated))
    return {
      modifiedCount: data.affected || 0,
      upsertedCount: 0,
      upsertedId: 0,
      matchedCount: data.affected || 0,
      acknowledged: !!data.affected
    }
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async findOneAndUpdate<TQuery = MakePartialFilter<TEntity>, TUpdate = EntityPartialKeys<TEntity>>(
    filter: TQuery,
    updated: TUpdate
  ): Promise<TEntity | null> {
    await this.repository.update(filter as FindOptionsWhere<TModel>, updated as object)

    return this.findOne(filter)
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async updateMany<TQuery = MakePartialFilter<TEntity>, TUpdate = EntityPartialKeys<TEntity>>(
    filter: TQuery,
    updated: TUpdate
  ): Promise<UpdatedModel> {
    const data = await this.repository.update(filter as FindOptionsWhere<TModel>, updated as object)
    return {
      modifiedCount: data.affected || 0,
      upsertedCount: 0,
      upsertedId: 0,
      matchedCount: data.affected || 0,
      acknowledged: !!data.affected
    }
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async findOneWithSelectFields<TQuery = MakePartialFilter<TEntity>>(
    filter: TQuery,
    includeProperties: (keyof TEntity)[]
  ): Promise<TEntity | null> {
    const select = includeProperties.map((e) => `${e.toString()}`) as (keyof TModel)[]
    const model = await this.repository.findOne({
      where: filter as FindOptionsWhere<TModel>,
      select: this.createSelect(select)
    })
    return model ? this.hydrate(model) : null
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter(1)
  async findAllWithSelectFields<TQuery = MakePartialFilter<TEntity>>(
    includeProperties: (keyof TEntity)[],
    filter?: TQuery
  ): Promise<TEntity[]> {
    const select = includeProperties.map((e) => `${e.toString()}`) as (keyof TModel)[]
    const models = await this.repository.find({
      where: filter as FindOptionsWhere<TModel>,
      select: this.createSelect(select)
    })
    return this.hydrateAll(models)
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async findOneWithExcludeFields(filter: unknown, excludeProperties: (keyof TEntity)[]): Promise<TEntity | null> {
    const select = excludeProperties.map((e) => `${e.toString()}`)
    const model = await this.repository.findOne({
      where: filter as FindOptionsWhere<TModel>,
      select: this.excludeColumns(select)
    })
    return model ? this.hydrate(model) : null
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter(1)
  async findAllWithExcludeFields<TQuery = MakePartialFilter<TEntity>>(
    excludeProperties: (keyof TEntity)[],
    filter?: TQuery
  ): Promise<TEntity[]> {
    const select = excludeProperties.map((e) => `${e.toString()}`)
    const models = await this.repository.find({
      where: filter as FindOptionsWhere<TModel>,
      select: this.excludeColumns(select)
    })
    return this.hydrateAll(models)
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async findOneWithRelation<Filter = MakePartialFilter<TEntity>>(
    filter: Filter,
    joins?: JoinType<TEntity>
  ): Promise<TEntity | null> {
    const relations = createRelations(joins)

    const options: FindOneOptions<TModel> = {
      where: filter as FindOptionsWhere<TModel>
    }

    if (Object.keys(relations).length > 0) {
      options.relations = relations as FindOneOptions<TModel>['relations']
    }

    const model = await this.repository.findOne(options)
    return model ? this.hydrate(model) : null
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async findAllWithRelation<Filter = MakePartialFilter<TEntity>>(
    filter?: Filter,
    joins?: JoinType<TEntity>
  ): Promise<TEntity[]> {
    const relations = createRelations(joins)

    const where = (filter ?? {}) as FindOptionsWhere<TModel>

    const options: FindManyOptions<TModel> = { where }

    if (Object.keys(relations).length > 0) {
      options.relations = relations as FindManyOptions<TModel>['relations']
    }

    return this.hydrateAll(await this.repository.find(options))
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async exists<TQuery = MakePartialFilter<TEntity>>(filter: TQuery): Promise<boolean> {
    const result = await this.repository.exists({ where: filter as FindOptionsWhere<TModel> })
    return result
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async existsOnUpdate<TQuery = MakePartialFilter<TEntity>>(filter: TQuery, id: string | number): Promise<boolean> {
    const result = await this.repository.exists({
      where: { ...filter, id: Not(id) } as FindOptionsWhere<TModel>
    })
    return result
  }

  @WithDatabaseErrorContext
  @NormalizeTypeOrmFilter()
  async softRemove(entity: MakePartialFilter<TEntity>): Promise<TEntity> {
    const model = await this.repository.findOne({
      where: entity as unknown as FindOptionsWhere<TModel>
    })

    if (!model) {
      throw new ApiInternalServerException({
        message: 'entity not found',
        metadata: {
          context: `${this.constructor.name}.softRemove`,
          code: 'SOFT_REMOVE_ENTITY_NOT_FOUND'
        }
      })
    }

    return this.hydrate(await this.repository.softRemove(model))
  }

  protected hydrate(model: TModel): TEntity {
    if (!this.Entity || model instanceof this.Entity) {
      return model as unknown as TEntity
    }
    return new this.Entity(model as unknown as TEntity)
  }

  private hydrateAll(models: TModel[]): TEntity[] {
    return models.map((model) => this.hydrate(model))
  }

  private createSelect(includeProperties: (keyof TModel)[]): FindOptionsSelect<TModel> {
    if (includeProperties.length === 0) {
      return {}
    }
    const select: Record<string, boolean> = {}

    includeProperties.forEach((property) => {
      select[String(property)] = true
    })

    return select as FindOptionsSelect<TModel>
  }

  private incrementVersion(
    version: number | bigint | string,
    column: ColumnMetadata,
    versionProperty: string
  ): number | bigint {
    const isBigIntCol = this.BIGINT_COLUMN_TYPES.has(this.normalizeColumnType(column, versionProperty))

    const fail = (): never => {
      throw new ApiBadRequestException({
        message: `Invalid optimistic lock version: '${String(version)}' is not a valid integer`,
        metadata: {
          code: 'OPTIMISTIC_LOCK_INVALID_VERSION',
          receivedVersion: String(version)
        }
      })
    }

    if (typeof version === 'number' && !Number.isSafeInteger(version)) {
      fail()
    }

    if (isBigIntCol) {
      try {
        const parsed = BigInt(version)

        if (parsed < 0n) {
          fail()
        }

        return parsed + 1n
      } catch {
        return fail()
      }
    }

    const parsed = Number(version)

    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      fail()
    }

    return parsed + 1
  }

  private excludeColumns(columnsToExclude: string[]): FindOptionsSelect<TModel> {
    const excludeSet = new Set(columnsToExclude)
    const select: Record<string, boolean> = {}

    this.repository.metadata.columns.forEach((column) => {
      const columnName = column.propertyName
      if (!excludeSet.has(columnName)) {
        select[column.propertyPath] = true
      }
    })

    return select as FindOptionsSelect<TModel>
  }

  private INTEGER_COLUMN_TYPES = new Set<ColumnType>([
    'int',
    'int2',
    'int4',
    'int8',
    'int64',
    'integer',
    'tinyint',
    'smallint',
    'mediumint',
    'bigint'
  ])

  private DECIMAL_COLUMN_TYPES = new Set<ColumnType>(['dec', 'decimal', 'smalldecimal', 'fixed', 'numeric', 'number'])

  private normalizeColumnType(column: ColumnMetadata | undefined, property: string): ColumnType {
    if (!column) {
      throw new ApiBadRequestException({
        message: `Property '${property}' is not a mapped database column`,
        metadata: { code: 'COLUMN_NOT_FOUND', property }
      })
    }

    const raw = column.type
    const type = typeof raw === 'function' ? raw.name : String(raw ?? '')
    return type.toLowerCase().split('(')[0].trim() as ColumnType
  }

  private assertNumericColumn(column: ColumnMetadata | undefined, property: string): asserts column is ColumnMetadata {
    const normalized = this.normalizeColumnType(column, property)

    const isNumeric = this.INTEGER_COLUMN_TYPES.has(normalized) || this.DECIMAL_COLUMN_TYPES.has(normalized)

    if ((column as ColumnMetadata).isPrimary || !isNumeric) {
      throw new ApiBadRequestException({
        message: `Property '${property}' must be a non-PK numeric column`,
        metadata: {
          code: 'COLUMN_INVALID_TYPE',
          property,
          columnType: normalized,
          isPrimary: (column as ColumnMetadata).isPrimary
        }
      })
    }
  }
}
