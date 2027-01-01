/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import { DynamicModule, Module, ModuleMetadata, Provider } from '@nestjs/common'
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule'
import { TypeOrmModule } from '@nestjs/typeorm'

import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { IInProcessEventEmitterAdapter, InProcessEventEmitterLibModule } from '@/libs/event-emitter'

import {
  TransactionalOutboxPostgresModelRepository,
  TransactionalOutboxPostgresSchema
} from '../../database/postgres/schemas/transactional-outbox'
import {
  ITransactionalOutboxEnqueuerAdapter,
  ITransactionalOutboxRepository,
  ITransactionalOutboxSweeperAdapter
} from '../adapter'
import { TransactionalOutboxSweeperService } from '../service'
import { TransactionalOutboxModuleOptions } from '../types'
import { TransactionalOutboxUtils } from '../utils'
import { TransactionalOutboxPostgresEnqueuer } from './enqueue'
import { TransactionalOutboxPostgresRepository } from './repository'
import { TransactionalOutboxPostgresSweeperRepository } from './sweeper'

const schema = new TransactionalOutboxPostgresSchema()

@Module({})
export class TransactionalOutboxPostgresModule {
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
            repository: TransactionalOutboxPostgresModelRepository,
            logger: ILoggerAdapter
          ) => {
            return new TransactionalOutboxPostgresSweeperRepository({
              event,
              repository,
              logger,
              config: {
                maxAttempts,
                batchSize
              }
            })
          },
          inject: [IInProcessEventEmitterAdapter, schema.repository(), ILoggerAdapter]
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
                dbConnectionName: schema.connectionName
              },
              database: `postgres`
            }),
          inject: [ITransactionalOutboxSweeperAdapter, ILoggerAdapter, SchedulerRegistry]
        }
      )
    }

    return {
      module: TransactionalOutboxPostgresModule,
      imports: [
        TypeOrmModule.forFeature([TransactionalOutboxPostgresSchema], schema.connectionName),
        InProcessEventEmitterLibModule,
        LoggerModule,
        ...sweeperImports
      ],
      providers: [
        {
          provide: ITransactionalOutboxEnqueuerAdapter,
          useFactory: () => new TransactionalOutboxPostgresEnqueuer()
        },
        {
          provide: ITransactionalOutboxRepository,
          useFactory: (
            event: IInProcessEventEmitterAdapter,
            repository: TransactionalOutboxPostgresModelRepository,
            logger: ILoggerAdapter
          ) => {
            return new TransactionalOutboxPostgresRepository({ event, repository, logger, config: { maxAttempts } })
          },
          inject: [IInProcessEventEmitterAdapter, schema.repository(), ILoggerAdapter]
        },
        ...sweeperProviders
      ],
      exports: [ITransactionalOutboxRepository, ITransactionalOutboxEnqueuerAdapter]
    }
  }
}
