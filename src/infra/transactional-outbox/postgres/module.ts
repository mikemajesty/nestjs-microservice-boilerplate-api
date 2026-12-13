import { DynamicModule, Module, ModuleMetadata, Provider } from '@nestjs/common'
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule'

import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { IInProcessEventEmitterAdapter, InProcessEventEmitterLibModule } from '@/libs/event-emitter'

import { PostgresConnectionName } from '../../database'
import {
  TransactionalOutboxPostgresModelRepository,
  TransactionalOutboxSchema,
  TypeOrmTransactionalOutboxModule
} from '../../database/postgres/schemas/transactional-outbox'
import { ITransactionalOutboxRepository, ITransactionalOutboxSweeperAdapter } from '../adapter'
import { TransactionalOutboxSweeperService } from '../service'
import { TransactionalOutboxModuleOptions } from '../types'
import { TransactionalOutboxPostgresRepository } from './repositoty'
import { TransactionalOutboxSweeperRepository } from './sweeper'

@Module({})
export class TransactionalOutboxPostgresModule {
  static forRoot(options: TransactionalOutboxModuleOptions = {}): DynamicModule {
    const sweeperEnabled = options.sweeper?.enabled ?? false
    const maxAttempts = options.maxAttempts ?? 8

    const sweeperProviders: Provider[] = []
    const sweeperImports: NonNullable<ModuleMetadata['imports']> = []

    if (sweeperEnabled) {
      // Registra o `SchedulerRegistry` (módulo global). Outro `ScheduleModule.forRoot()` com as
      // mesmas opções gera o mesmo token, e o Nest instancia o módulo uma vez só.
      sweeperImports.push(ScheduleModule.forRoot())

      const intervalMs = options.sweeper?.intervalMs ?? 30_000
      const batchSize = options.sweeper?.batchSize ?? 1000
      sweeperProviders.push(
        {
          provide: ITransactionalOutboxSweeperAdapter,
          useFactory: (
            event: IInProcessEventEmitterAdapter,
            repository: TransactionalOutboxPostgresModelRepository,
            logger: ILoggerAdapter
          ) => {
            return new TransactionalOutboxSweeperRepository(event, repository, logger, {
              maxAttempts,
              batchSize
            })
          },
          inject: [IInProcessEventEmitterAdapter, new TransactionalOutboxSchema().repository(), ILoggerAdapter]
        },
        {
          provide: TransactionalOutboxSweeperService,
          useFactory: (
            sweeper: ITransactionalOutboxSweeperAdapter,
            logger: ILoggerAdapter,
            schedulerRegistry: SchedulerRegistry
          ) =>
            new TransactionalOutboxSweeperService(sweeper, logger, schedulerRegistry, {
              intervalMs,
              dbConnectionName: PostgresConnectionName.PRIMARY
            }),
          inject: [ITransactionalOutboxSweeperAdapter, ILoggerAdapter, SchedulerRegistry]
        }
      )
    }

    return {
      module: TransactionalOutboxPostgresModule,
      imports: [
        TypeOrmTransactionalOutboxModule,
        InProcessEventEmitterLibModule,
        LoggerModule,
        ...sweeperImports
      ],
      providers: [
        {
          provide: ITransactionalOutboxRepository,
          useFactory: (
            event: IInProcessEventEmitterAdapter,
            repository: TransactionalOutboxPostgresModelRepository,
            logger: ILoggerAdapter
          ) => {
            return new TransactionalOutboxPostgresRepository(event, repository, logger, { maxAttempts })
          },
          inject: [IInProcessEventEmitterAdapter, new TransactionalOutboxSchema().repository(), ILoggerAdapter]
        },
        ...sweeperProviders
      ],
      exports: [ITransactionalOutboxRepository]
    }
  }
}
