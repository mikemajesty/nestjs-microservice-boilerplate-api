/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/repository.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
export { IRepository } from './adapter'
export type {
  ApplyUpdateMongoInput,
  ApplyUpdatePostgresInput,
  CreatedModel,
  CreatedOrUpdateModel,
  DatabaseOperationCommand,
  DatabaseTransactionParams,
  EntityConstructor,
  FencingWhere,
  FilterQueryInput,
  JoinType,
  MakePartialFilter,
  MongoStartTransactionParams,
  PostgresStartTransactionParams,
  RemovedModel,
  UpdatedModel,
  WithFencingTokenInput,
  WithOptimisticLock
} from './types'
export {
  ApiFencingTokenRejectedError,
  ApiOptimisticLockRejectedError,
  DatabaseOperationEnum,
  PostgresIsolationLevel
} from './types'
