/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/repository.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { Document, Types } from 'mongoose'
import type { Brackets, FindOptionsWhere } from 'typeorm'

import type { IEntity } from '@/utils/domain'
import { ApiConflictException, ApiPreconditionFailedException } from '@/utils/exception'
import type { FieldQuery, FilterQuery } from '@/utils/mongoose'
import type {
  AnyFunction,
  DatabaseTransaction,
  EntityPartialKeys,
  OmitProperties,
  SchemaEntityKey
} from '@/utils/types'

export type UpdatedModel = {
  matchedCount: number
  modifiedCount: number
  acknowledged: boolean
  upsertedId: unknown
  upsertedCount: number
}

export type RemovedModel = {
  deletedCount: number
  deleted: boolean
}

export type CreatedModel = {
  id: string
  created: boolean
}

export type CreatedOrUpdateModel = {
  id: string
  created: boolean
  updated: boolean
}

export type EntityConstructor<T extends IEntity> = new (entity: T) => T

export enum DatabaseOperationEnum {
  EQUAL = 'equal',
  NOT_EQUAL = 'not_equal',
  NOT_CONTAINS = 'not_contains',
  CONTAINS = 'contains'
}

export type DatabaseOperationCommand<T> = {
  property: keyof T
  value: unknown[]
  command: DatabaseOperationEnum
}

type JoinValue<T> = T extends infer U | undefined
  ? U extends Array<infer V>
    ? V extends IEntity
      ? boolean
      : never
    : U extends IEntity
      ? boolean
      : never
  : never

export type JoinType<T> = {
  [K in keyof T as T[K] extends AnyFunction ? never : JoinValue<T[K]> extends never ? never : K]?: JoinValue<T[K]>
}

/**
 * Same as `EntityPartialKeys<T>`, but excludes properties that represent entity relations
 * (fields that extend `IEntity`, directly or as an array), since relation filtering
 * should be handled explicitly by the user via `JoinType<T>` joins.
 */
export type MakePartialFilter<T> = {
  [
    K in keyof T as K extends SchemaEntityKey
      ? never
      : T[K] extends AnyFunction
        ? never
        : JoinValue<T[K]> extends never
          ? K
          : never
  ]?: T[K]
}

type RelationKey<T> = {
  [K in keyof T]: T[K] extends AnyFunction ? never : JoinValue<T[K]> extends never ? never : K
}[keyof T]

/**
 * Same as `FilterQuery<T>`, but excludes properties that represent entity relations
 * (fields that extend `IEntity`, directly or as an array), since relation filtering
 * should be handled explicitly by the user via `JoinType<T>` joins.
 *
 * Note: built from scratch (not `OmitProperties<FilterQuery<T>, ...>`) because `FilterQuery<T>`
 * carries a catch-all `[key: string]: AnyType` index signature that would otherwise
 * allow any omitted relation key to be re-added.
 */
export type FilterQueryInput<T> = {
  [K in keyof T as K extends RelationKey<T> ? never : K]?: T[K] extends object
    ? FilterQuery<T[K]> | FieldQuery<T[K]>
    : FieldQuery<T[K]>
}

export type FencingWhere<T extends IEntity> = Brackets | FilterQueryInput<T>

export type ApplyUpdatePostgresInput<T extends IEntity, TProperty extends keyof EntityPartialKeys<T> & string> = {
  criteria: FindOptionsWhere<T>
  patch: Omit<EntityPartialKeys<T>, TProperty>
}

export type ApplyUpdateMongoInput<T extends IEntity, TProperty extends keyof EntityPartialKeys<T> & string> = {
  criteria: FilterQueryInput<T>
  patch: OmitProperties<Partial<T>, TProperty>
}

export type WithFencingTokenInput<T extends IEntity, TProperty extends keyof EntityPartialKeys<T>> = {
  /** Database transaction that contains the caller's related writes. */
  transaction: DatabaseTransaction

  /** Monotonically increasing token allocated for this callback. */
  fencingToken: bigint

  /** Atomically applies a patch only if the stored token is older, then stores this token. */
  applyFencedUpdate: (
    input: ApplyUpdatePostgresInput<T, TProperty> | ApplyUpdateMongoInput<T, TProperty>
  ) => Promise<void>
}

type WithOptimisticLockInput = {
  /** Version read by the caller; the stored value must still match before the update. */
  expectedVersion: bigint | number
}

/**
 * Operations available to an optimistic-lock callback.
 */
export type WithOptimisticLock<T extends IEntity, TProperty extends keyof EntityPartialKeys<T> & string> = {
  /** Atomically compares the expected version, applies the patch, and increments the version. */
  applyOptimisticUpdate: (
    input:
      | (ApplyUpdatePostgresInput<T, TProperty> & WithOptimisticLockInput)
      | (ApplyUpdateMongoInput<T, TProperty> & WithOptimisticLockInput)
  ) => Promise<void>
}

/**
 * Options for starting a MongoDB transaction.
 *
 * Defines the read/write concern and read preference used for the
 * transaction. These options are applied at `startTransaction` and,
 * for `writeConcern`, take effect at `commitTransaction`.
 */
export type MongoStartTransactionParams = {
  /**
   * Consistency level for reads within the transaction.
   * - `local`: reads from the primary without waiting for replication (default).
   * - `majority`: reads data acknowledged by a majority of replica set members.
   * - `linearizable`: reads the latest data, guaranteeing linearizability (only with `w: 'majority'`).
   * - `available`: reads the most available data, potentially from stale secondaries.
   * - `snapshot`: reads from a consistent snapshot of the data at transaction start.
   */
  readConcern: { level: 'local' | 'majority' | 'linearizable' | 'available' | 'snapshot' }

  /**
   * Acknowledgment level for writes committed by the transaction.
   */
  writeConcern: {
    /**
     * Number of mongod instances (or `'majority'`) that must acknowledge the write.
     * - `'majority'`: requires a majority of voting data-bearing members (recommended for durability).
     * - `number`: requires the primary plus that many secondaries (e.g. `1` = primary only).
     */
    w: 'majority' | number
    /** Request acknowledgment that the write operation has been written to the on-disk journal. */
    readonly journal?: boolean
    /** Specify a time limit to prevent write operations from blocking indefinitely. */
    readonly wtimeoutMS?: number
  }

  /**
   * Read preference for the transaction.
   * - `primary`: always read from the primary (required for transactions).
   * - `primaryPreferred`: prefer primary, fall back to secondaries if unavailable.
   * - `secondary`: always read from a secondary.
   * - `secondaryPreferred`: prefer secondaries, fall back to primary.
   * - `nearest`: read from the nearest member.
   */
  readPreference: 'primary' | 'primaryPreferred' | 'secondary' | 'secondaryPreferred' | 'nearest'
}

/**
 * Isolation levels supported by PostgreSQL transactions.
 *
 * Note: PostgreSQL treats `ReadUncommitted` as `ReadCommitted` (dirty reads
 * are not supported). Use `Serializable` for the strictest guarantees.
 */
export enum PostgresIsolationLevel {
  /** Reads only committed data; each statement sees a fresh snapshot (default). */
  ReadCommitted = 'READ COMMITTED',
  /** Behaves like `READ COMMITTED` in PostgreSQL (dirty reads are not supported). */
  ReadUncommitted = 'READ UNCOMMITTED',
  /** All statements in the transaction see the same snapshot, taken at transaction start. */
  RepeatableRead = 'REPEATABLE READ',
  /** Strictest level; transactions execute as if serially, retrying on serialization conflicts. */
  Serializable = 'SERIALIZABLE'
}

/**
 * Options for starting a PostgreSQL transaction.
 *
 * Only the isolation level is configurable through TypeORM's
 * `startTransaction`; `readOnly` and `deferrable` are not exposed.
 */
export type PostgresStartTransactionParams = {
  /** Isolation level for the transaction. Defaults to `READ COMMITTED` when omitted. */
  isolationLevel?: PostgresIsolationLevel
}

/**
 * Union of transaction options accepted by the generic repository base.
 *
 * Each specialized repository (`MongoRepository`, `PostgresRepository`)
 * narrows this to its own params type when implementing `runInTransaction`.
 */
export type DatabaseTransactionParams = MongoStartTransactionParams | PostgresStartTransactionParams

export class ApiFencingTokenRejectedError extends ApiConflictException {
  constructor(readonly details: { token: bigint; column: string }) {
    super({
      message: 'Fencing token rejected',
      metadata: {
        details: [
          'The record was modified by another operation after this request was prepared, so the update was not applied. Please retry the operation.'
        ],
        operation: ApiFencingTokenRejectedError.name,
        code: 'FENCING_TOKEN_REJECTED',
        fencingToken: details.token.toString(),
        fencingColumn: details.column
      }
    })
  }
}

/**
 * Distinguishing "stale version" from "criteria did not match" would require
 * a verification read inside a transaction (to share the snapshot with the
 * UPDATE). Since both cases lead to the same caller action (reload and retry),
 * the error is intentionally ambiguous and no transaction is opened.
 */
export class ApiOptimisticLockRejectedError extends ApiPreconditionFailedException {
  /** @param details Expected version that failed the update and its entity column. */
  constructor(readonly details: { version: bigint | number; column: string }) {
    super({
      message: 'Optimistic lock rejected',
      metadata: {
        details: [
          'The record was modified by another operation or no longer exists, so the update was not applied.',
          'Reload the latest state before retrying.'
        ],
        operation: ApiOptimisticLockRejectedError.name,
        code: 'OPTIMISTIC_LOCK_REJECTED',
        optimisticLockToken: details.version.toString(),
        optimisticLockColumn: details.column
      }
    })
  }
}

export type MongoDocument = Document<string | Types.ObjectId>
