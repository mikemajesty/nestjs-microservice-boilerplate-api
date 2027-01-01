/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
export {
  ITransactionalOutboxEnqueuerAdapter,
  ITransactionalOutboxRepository,
  ITransactionalOutboxSweeperAdapter
} from './adapter'
export { TransactionOutboxFailureKindEnum, TransactionOutboxStatusEnum } from './entity'
export { TransactionalOutboxMongoModule } from './mongo'
export { TransactionalOutboxPostgresModule } from './postgres'
export type {
  OutboxClaimedEvent,
  OutboxClaimInput,
  OutboxClaimOutput,
  OutboxEnqueueInput,
  OutboxEnqueueOutput,
  OutboxMarkFailedInput,
  OutboxMarkFailedOutput,
  OutboxMarkPermanentFailureInput,
  OutboxMarkPermanentFailureOutput,
  OutboxMarkPublishedInput,
  OutboxMarkPublishedOutput,
  OutboxSweptEvent,
  TransactionalOutboxModuleOptions
} from './types'
