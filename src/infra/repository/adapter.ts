/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/repository.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { IEntity } from '@/utils/domain'
import type { PaginationInput, PaginationOutput } from '@/utils/pagination'
import type { DatabaseTransaction, EntityPartialKeys } from '@/utils/types'

import type {
  CreatedModel,
  CreatedOrUpdateModel,
  DatabaseOperationCommand,
  DatabaseTransactionParams,
  JoinType,
  MakePartialFilter,
  RemovedModel,
  UpdatedModel,
  WithFencingTokenInput,
  WithOptimisticLock
} from './types'

/** Database-agnostic contract for persistence operations used by domain repositories. */
export abstract class IRepository<T extends IEntity> {
  /**
   * Applies pagination to a query.
   * @param input Pagination and filter parameters.
   * @returns Paginated result.
   * @example
   *   const result = await repo.applyPagination({ page: 1, limit: 10, filter: {} });
   * @param joins Optional join configuration for related entities.
   * @returns Paginated result including joined entities if specified.
   */
  abstract applyPagination(input: PaginationInput<T>, joins?: JoinType<T>): Promise<PaginationOutput<T>>

  /**
   * Executes a function within a database transaction.
   *
   * The transaction is started before `fn` is invoked and committed if `fn`
   * resolves. If `fn` throws, the transaction is aborted and the error is
   * rethrown. The driver-specific transaction options (read/write concern for
   * MongoDB, isolation level for PostgreSQL) are resolved by the specialized
   * repository.
   *
   * @param fn Async function executed inside the transaction. Receives the
   *   driver-specific context (a `ClientSession` for MongoDB, an
   *   `EntityManager` for PostgreSQL).
   * @param params Optional driver-specific transaction options. When omitted,
   *   the driver defaults are used (MongoDB: `readConcern: local`,
   *   `writeConcern: w: 1`, `readPreference: primary`; PostgreSQL:
   *   `READ COMMITTED`).
   * @returns The value returned by `fn` after a successful commit.
   * @throws The error thrown by `fn`, after the transaction is aborted.
   *
   * @example
   *   // MongoDB (fencing token update)
   *   await repo.runInTransaction(
   *     async (session) => {
   *       await repo.updateWithFencingToken('fencingToken', async ({ applyFencedUpdate }) => {
   *         await applyFencedUpdate({ criteria: { id: '1' }, patch: { value: 'bar' } });
   *       });
   *     },
   *     {
   *       readConcern: { level: 'snapshot' },
   *       writeConcern: { w: 'majority' },
   *       readPreference: 'primary',
   *     },
   *   );
   *
   *   // PostgreSQL (serializable transaction)
   *   await repo.runInTransaction(
   *     async (manager) => {
   *       await manager.update(Entity, { id: '1' }, { value: 'bar' });
   *     },
   *     { isolationLevel: PostgresIsolationLevel.Serializable },
   *   );
   */
  abstract runInTransaction<R>(
    fn: (context: DatabaseTransaction) => Promise<R>,
    params?: DatabaseTransactionParams
  ): Promise<R>
  /**
   * Executes an update guarded by optimistic locking.
   *
   * The `fn` callback receives an {@link WithOptimisticLock} context exposing
   * `applyOptimisticUpdate`, which must be called with the `expectedVersion`
   * previously read by the caller. The update is applied only if the stored
   * version still matches `expectedVersion`; otherwise the version was changed
   * concurrently and the update is rejected.
   *
   * Only the TypeORM/PostgreSQL implementation is available currently; the MongoDB implementation is pending.
   *
   * This method does not open a transaction. Each `applyOptimisticUpdate` call is atomic on its own,
   * but multiple calls in one callback are not atomic as a group. Use a single call for each update
   * whose version was read by the caller.
   *
   * On success, the stored version is incremented atomically by the database. On conflict
   * (`affected === 0`), {@link ApiOptimisticLockRejectedError} is thrown and no row is updated.
   * The caller should re-read the entity and retry, or surface the conflict to the user.
   *
   * @param versionProperty Name of the numeric, non-primary-key column used as
   *   the version field (e.g. `'version'`, `'revision'`). Must be mapped in the
   *   entity metadata.
   * @param fn Async function executed with the optimistic lock context. It is
   *   expected to call `applyOptimisticUpdate` exactly once per intended write.
   * @returns The value returned by `fn`.
   * @throws {ApiBadRequestException} If `versionProperty` is not a mapped
   *   numeric, non-primary-key column, if the criteria are empty, or if
   *   `expectedVersion` is not an integer.
   * @throws {ApiOptimisticLockRejectedError} If the stored version no longer
   *   matches `expectedVersion` (concurrent modification), or the criteria did
   *   not match any row.
   *
   * @example
   *   // Single update: no transaction needed.
   *   await repo.updateWithOptimisticLock('version', async ({ applyOptimisticUpdate }) => {
   *     await applyOptimisticUpdate({
   *       criteria: { id: '1' },
   *       patch: { name: 'bar' },
   *       expectedVersion, // version read before this update
   *     });
   *   });
   */
  abstract updateWithOptimisticLock<TProperty extends keyof EntityPartialKeys<T> & string, R>(
    versionProperty: TProperty,
    fn: (input: WithOptimisticLock<T, TProperty>) => Promise<R>
  ): Promise<R>

  /**
   * Executes a callback in a transaction and supplies a monotonically increasing fencing token.
   *
   * Every protected write must use `applyFencedUpdate`, which checks the stored token and
   * stores the new token atomically with the patch. Writes made directly through the transaction
   * handle do not receive this protection. The token is allocated outside transactional rollback,
   * so failed callbacks consume their token and may leave gaps.
   *
   * @param fencingProperty Numeric, non-primary-key entity property that stores the accepted token.
   * @param fn Callback receiving the transaction, token, and guarded update operation.
   * @param fencingToken Optional positive token from an external lock service. If omitted, the
   *   database generates one. Use one token source consistently for each protected resource.
   * @returns The callback result after the transaction commits.
   * @throws {ApiFencingTokenRejectedError} If the record exists but already has a newer token.
   * @throws {ApiNotFoundException} If the update criteria match no record.
   */
  abstract updateWithFencingToken<TProperty extends keyof EntityPartialKeys<T> & string, R>(
    fencingProperty: TProperty,
    fn: (input: WithFencingTokenInput<T, TProperty>) => Promise<R>,
    fencingToken?: bigint
  ): Promise<R>

  /**
   * Creates a new document.
   * @param document Document to be created.
   * @param saveOptions Additional save options.
   * @returns Created model.
   * @example
   *   await repo.create({ name: 'foo' })
   */
  abstract create<TOptions = unknown>(document: T, saveOptions?: TOptions): Promise<CreatedModel>

  /**
   * Creates or updates a document.
   * @param updated Data to update or create.
   * @param options Additional options.
   * @returns Created or updated model.
   * @example
   *   await repo.createOrUpdate({ id: 1, name: 'bar' })
   */
  abstract createOrUpdate<TUpdate = EntityPartialKeys<T>, TOptions = unknown>(
    updated: TUpdate,
    options?: TOptions
  ): Promise<CreatedOrUpdateModel>

  /**
   * Inserts multiple documents.
   * @param document List of documents.
   * @param saveOptions Additional options.
   * @example
   *   await repo.insertMany([{ name: 'a' }, { name: 'b' }])
   */
  abstract insertMany<TOptions = unknown>(document: T[], saveOptions?: TOptions): Promise<void>

  /**
   * Finds a document by its ID.
   * @param id Document identifier.
   * @param options Additional options.
   * @returns Found document or null.
   * @example
   *   const doc = await repo.findById('123')
   */
  abstract findById<TOpt = unknown>(id: string | number, options?: TOpt): Promise<T | null>

  /**
   * Finds all documents matching the filter.
   * @param filter Query filter.
   * @param opt Additional options.
   * @returns List of documents.
   * @example
   *   const docs = await repo.findAll({ active: true })
   */
  abstract findAll<TQuery = MakePartialFilter<T>, TOpt = unknown>(filter?: TQuery, opt?: TOpt): Promise<T[]>

  /**
   * Finds documents by filter.
   * @param filter Query filter.
   * @param options Additional options.
   * @returns List of documents.
   * @example
   *   const docs = await repo.find({ name: 'foo' })
   *   // Find with multiple fields
   *   const docs2 = await repo.find({ name: 'foo', active: true })
   */
  abstract find<TQuery = MakePartialFilter<T>, TOptions = unknown>(
    filter: TQuery,
    options?: TOptions | null
  ): Promise<T[]>

  /**
   * Finds documents where the specified fields are in a list of values.
   * @param filter Object with arrays of values per field.
   * @param options Additional options.
   * @returns List of documents.
   * @example
   *   await repo.findIn({ id: ['1', '2'] })
   *   await repo.findIn({ status: ['active', 'pending'] })
   */
  abstract findIn<TOptions = unknown>(
    filter: { [key in keyof MakePartialFilter<T>]: string[] },
    options?: TOptions | null
  ): Promise<T[]>

  /**
   * Finds documents where at least one of the specified fields matches the value.
   * @param propertyList List of properties.
   * @param value Value to search for.
   * @param options Additional options.
   * @returns List of documents.
   * @example
   *   await repo.findOr(['email', 'username'], 'foo@bar.com')
   *   await repo.findOr(['cpf', 'cnpj'], '12345678900')
   */
  abstract findOr<TOptions = unknown>(
    propertyList: Array<keyof MakePartialFilter<T>>,
    value: string,
    options?: TOptions
  ): Promise<T[]>

  /**
   * Finds documents using custom operation commands.
   * @param filterList List of commands.
   * @param options Additional options.
   * @returns List of documents.
   * @example
   *   await repo.findByCommands([
   *     { property: 'age', value: [18], command: DatabaseOperationEnum.EQUAL },
   *     { property: 'status', value: ['active', 'pending'], command: DatabaseOperationEnum.CONTAINS }
   *   ])
   */
  abstract findByCommands<TOptions = unknown>(
    filterList: DatabaseOperationCommand<T>[],
    options?: TOptions | null
  ): Promise<T[]>

  /**
   * Finds a document using custom operation commands.
   * @param filterList List of commands.
   * @param options Additional options.
   * @returns Found document or null.
   * @example
   *   await repo.findOneByCommands([
   *     { property: 'email', value: ['foo@bar.com'], command: DatabaseOperationEnum.EQUAL }
   *   ])
   */
  abstract findOneByCommands<TOptions = unknown>(
    filterList: DatabaseOperationCommand<T>[],
    options?: TOptions | null
  ): Promise<T | null>

  /**
   * Removes documents matching the filter.
   * @param filter Removal filter.
   * @param opt Additional options.
   * @returns Removed model.
   * @example
   *   await repo.remove({ id: '123' })
   */
  abstract remove<TQuery = MakePartialFilter<T>, TOpt = unknown>(filter: TQuery, opt?: TOpt): Promise<RemovedModel>

  /**
   * Finds a document matching the filter.
   * @param filter Query filter.
   * @param options Additional options.
   * @returns Found document or null.
   * @example
   *   await repo.findOne({ email: 'foo@bar.com' })
   *   await repo.findOne({ id: '123', active: true })
   */
  abstract findOne<TQuery = MakePartialFilter<T>, TOptions = unknown>(
    filter: TQuery,
    options?: TOptions
  ): Promise<T | null>

  /**
   * Updates a document matching the filter.
   * @param filter Query filter.
   * @param updated Data to update.
   * @param options Additional options.
   * @returns Updated model.
   * @example
   *   await repo.updateOne({ id: '1' }, { name: 'novo' })
   */
  abstract updateOne<TQuery = MakePartialFilter<T>, TUpdate = EntityPartialKeys<T>, TOptions = unknown>(
    filter: TQuery,
    updated: TUpdate,
    options?: TOptions
  ): Promise<UpdatedModel>

  /**
   * Finds and updates a document.
   * @param filter Query filter.
   * @param updated Data to update.
   * @param options Additional options.
   * @returns Updated document or null.
   * @example
   *   await repo.findOneAndUpdate({ id: '1' }, { name: 'novo' })
   */
  abstract findOneAndUpdate<TQuery = MakePartialFilter<T>, TUpdate = EntityPartialKeys<T>, TOptions = unknown>(
    filter: TQuery,
    updated: TUpdate,
    options?: TOptions
  ): Promise<T | null>

  /**
   * Updates multiple documents.
   * @param filter Query filter.
   * @param updated Data to update.
   * @param options Additional options.
   * @returns Updated model.
   * @example
   *   await repo.updateMany({ active: true }, { active: false })
   */
  abstract updateMany<TQuery = MakePartialFilter<T>, TUpdate = EntityPartialKeys<T>, TOptions = unknown>(
    filter: TQuery,
    updated: TUpdate,
    options?: TOptions
  ): Promise<UpdatedModel>

  /**
   * Finds a document excluding specific fields.
   * @param filter Query filter.
   * @param excludeProperties Properties to exclude.
   * @param options Additional options.
   * @returns Found document or null.
   * @example
   *   await repo.findOneWithExcludeFields({ id: '123' }, ['password', 'token'])
   */
  abstract findOneWithExcludeFields<TQuery = MakePartialFilter<T>, TOptions = unknown>(
    filter: TQuery,
    excludeProperties: Array<keyof T>,
    options?: TOptions
  ): Promise<T | null>

  /**
   * Finds all documents excluding specific fields.
   * @param excludeProperties Properties to exclude.
   * @param filter Query filter.
   * @param options Additional options.
   * @returns List of documents.
   * @example
   *   await repo.findAllWithExcludeFields(['password'], { active: true })
   */
  abstract findAllWithExcludeFields<TQuery = MakePartialFilter<T>, TOptions = unknown>(
    excludeProperties: Array<keyof T>,
    filter?: TQuery | null,
    options?: TOptions
  ): Promise<T[]>

  /**
   * Finds a document including only specific fields.
   * @param filter Query filter.
   * @param includeProperties Properties to include.
   * @param options Additional options.
   * @returns Found document or null.
   * @example
   *   await repo.findOneWithSelectFields({ id: '123' }, ['name', 'email'])
   */
  abstract findOneWithSelectFields<TQuery = MakePartialFilter<T>, TOptions = unknown>(
    filter: TQuery,
    includeProperties: Array<keyof T>,
    options?: TOptions
  ): Promise<T | null>

  /**
   * Finds all documents including only specific fields.
   * @param includeProperties Properties to include.
   * @param filter Query filter.
   * @param options Additional options.
   * @returns List of documents.
   * @example
   *   await repo.findAllWithSelectFields(['name', 'email'], { active: true })
   */
  abstract findAllWithSelectFields<TQuery = MakePartialFilter<T>, TOptions = unknown>(
    includeProperties: Array<keyof T>,
    filter?: TQuery | null,
    options?: TOptions
  ): Promise<T[]>

  /**
   * Finds a document with join on other entities.
   * @param filter Query filter.
   * @param joins Join configuration.
   * @returns Found document or null.
   * @example
   *   await repo.findOneWithRelation({ id: '123' }, { profile: true })
   */
  abstract findOneWithRelation<Filter = MakePartialFilter<T>>(filter: Filter, joins?: JoinType<T>): Promise<T | null>

  /**
   * Finds all documents with join on other entities.
   * @param filter Query filter.
   * @param joins Join configuration.
   * @returns List of documents.
   * @example
   *   await repo.findAllWithRelation({ active: true }, { profile: true, roles: true })
   */
  abstract findAllWithRelation<Filter = MakePartialFilter<T>>(filter?: Filter, joins?: JoinType<T>): Promise<T[]>

  /**
   * Checks if a document exists matching the filter.
   * @param filter Query filter.
   * @returns true if exists, false otherwise.
   * @example
   *   const exists = await repo.exists({ email: 'foo@bar.com' })
   */
  abstract exists<TQuery = MakePartialFilter<T>>(filter: TQuery): Promise<boolean>

  /**
   * Checks if a document exists (except the given id) matching the filter.
   * @param filter Query filter.
   * @param id ID to ignore.
   * @returns true if exists, false otherwise.
   */
  abstract existsOnUpdate<TQuery = MakePartialFilter<T>>(filter: TQuery, id: string | number): Promise<boolean>

  /**
   * Performs a logical (soft) delete of the document.
   * @param entity Entity to be removed.
   * @returns Removed entity.
   * @example
   *   await repo.softRemove({ id: '123' })
   */
  abstract softRemove(entity: MakePartialFilter<T>): Promise<T>
}
