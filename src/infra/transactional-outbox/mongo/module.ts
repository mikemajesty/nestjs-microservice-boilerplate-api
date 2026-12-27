/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import { DynamicModule, Module, ModuleMetadata, Provider } from '@nestjs/common'
import { getConnectionToken } from '@nestjs/mongoose'
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule'
import type { Connection } from 'mongoose'

import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { IInProcessEventEmitterAdapter, InProcessEventEmitterLibModule } from '@/libs/event-emitter'

import { MongoConnectionName } from '../../database'
import { MongoDatabaseModule } from '../../database/mongo'
import type { TransactionalOutboxMongoModelRepository } from '../../database/mongo/schemas/transactional-outbox'
import { TransactionalOutboxMongoRecord } from '../../database/mongo/schemas/transactional-outbox'
import {
  ITransactionalOutboxEnqueuerAdapter,
  ITransactionalOutboxRepository,
  ITransactionalOutboxSweeperAdapter
} from '../adapter'
import { TransactionalOutboxSweeperService } from '../service'
import type { TransactionalOutboxModuleOptions } from '../types'
import { TransactionalOutboxUtils } from '../utils'
import { TransactionalOutboxMongoEnqueuer } from './enqueue'
import { TransactionalOutboxMongoRepository } from './repository'
import { TransactionalOutboxMongoSweeperRepository } from './sweeper'

@Module({})
export class TransactionalOutboxMongoModule {
  static forRoot(options: TransactionalOutboxModuleOptions = {}): DynamicModule {
    const sweeperEnabled = options.sweeper?.enabled ?? false
    const maxAttempts = options.maxAttempts ?? TransactionalOutboxUtils.DEFAULT_MAX_ATTEMPTS
    const sweeperProviders: Provider[] = []
    const sweeperImports: NonNullable<ModuleMetadata['imports']> = []

    if (sweeperEnabled) {
      sweeperImports.push(ScheduleModule.forRoot())
      const intervalMs = options.sweeper?.intervalMs ?? TransactionalOutboxUtils.DEFAULT_SWEEPER_INTERVAL_MS
      const batchSize = options.sweeper?.batchSize ?? TransactionalOutboxUtils.DEFAULT_SWEEPER_BATCH_SIZE

      sweeperProviders.push(
        {
          provide: ITransactionalOutboxSweeperAdapter,
          useFactory: (
            event: IInProcessEventEmitterAdapter,
            repository: TransactionalOutboxMongoModelRepository,
            logger: ILoggerAdapter
          ) =>
            new TransactionalOutboxMongoSweeperRepository({
              event,
              repository,
              logger,
              config: { maxAttempts, batchSize }
            }),
          inject: [IInProcessEventEmitterAdapter, TransactionalOutboxMongoRecord.name, ILoggerAdapter]
        },
        {
          provide: TransactionalOutboxSweeperService,
          useFactory: (
            sweeper: ITransactionalOutboxSweeperAdapter,
            logger: ILoggerAdapter,
            schedulerRegistry: SchedulerRegistry
          ) =>
            new TransactionalOutboxSweeperService({
              sweeper,
              logger,
              scheduler: schedulerRegistry,
              config: {
                intervalMs,
                dbConnectionName: MongoConnectionName.PRIMARY
              }
            }),
          inject: [ITransactionalOutboxSweeperAdapter, ILoggerAdapter, SchedulerRegistry]
        }
      )
    }

    return {
      module: TransactionalOutboxMongoModule,
      imports: [MongoDatabaseModule, InProcessEventEmitterLibModule, LoggerModule, ...sweeperImports],
      providers: [
        {
          provide: TransactionalOutboxMongoRecord.name,
          useFactory: (connection: Connection) => {
            const model: TransactionalOutboxMongoModelRepository = new TransactionalOutboxMongoRecord().repository(
              connection
            )
            model.connection = connection
            return model
          },
          inject: [getConnectionToken(MongoConnectionName.PRIMARY)]
        },
        {
          provide: ITransactionalOutboxEnqueuerAdapter,
          useFactory: (repository: TransactionalOutboxMongoModelRepository) =>
            new TransactionalOutboxMongoEnqueuer(repository),
          inject: [TransactionalOutboxMongoRecord.name]
        },
        {
          provide: ITransactionalOutboxRepository,
          useFactory: (
            event: IInProcessEventEmitterAdapter,
            repository: TransactionalOutboxMongoModelRepository,
            logger: ILoggerAdapter
          ) => new TransactionalOutboxMongoRepository({ event, repository, logger, config: { maxAttempts } }),
          inject: [IInProcessEventEmitterAdapter, TransactionalOutboxMongoRecord.name, ILoggerAdapter]
        },
        ...sweeperProviders
      ],
      exports: [ITransactionalOutboxEnqueuerAdapter, ITransactionalOutboxRepository]
    }
  }
}
