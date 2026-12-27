/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'
import { EntityManager } from 'typeorm'

import { ILoggerAdapter, LoggerModule } from '@/infra/logger'

import {
  IdempotencyPostgresModelRepository,
  IdempotencySchema,
  TypeOrmIdempotencyModule
} from '../../database/postgres/schemas/idempotency'
import { IIdempotencyAdapter, IIdempotencyTransactionalAdapter } from '../adapter'
import { IIdempotencyRepository, IIdempotencyTransactionRepository } from '../repository'
import { IdempotencyPostgresRepository } from './repository'
import { IdempotencyPostgresService } from './service'

@Module({
  imports: [TypeOrmIdempotencyModule, LoggerModule],
  providers: [
    {
      provide: IdempotencySchema.name,
      useValue: new IdempotencySchema().repository()
    },
    {
      provide: IIdempotencyRepository,
      useFactory: (repository: IdempotencyPostgresModelRepository) => {
        return new IdempotencyPostgresRepository({ repository })
      },
      inject: [IdempotencySchema.name]
    },
    {
      provide: IIdempotencyTransactionRepository<EntityManager>,
      useFactory: (repository: IdempotencyPostgresModelRepository) => {
        return new IdempotencyPostgresRepository({ repository })
      },
      inject: [IdempotencySchema.name]
    },
    {
      provide: IIdempotencyAdapter,
      useFactory(repo: IIdempotencyRepository, logger: ILoggerAdapter) {
        return new IdempotencyPostgresService({ logger, repository: repo })
      },
      inject: [IIdempotencyRepository, ILoggerAdapter]
    },
    {
      provide: IIdempotencyTransactionalAdapter<EntityManager>,
      useFactory(repo: IIdempotencyTransactionRepository<EntityManager>, logger: ILoggerAdapter) {
        return new IdempotencyPostgresService({ logger, repository: repo })
      },
      inject: [IIdempotencyTransactionRepository<EntityManager>, ILoggerAdapter]
    }
  ],
  exports: [IIdempotencyAdapter, IIdempotencyTransactionalAdapter<EntityManager>]
})
export class IdempotencyPostgresModule {}
