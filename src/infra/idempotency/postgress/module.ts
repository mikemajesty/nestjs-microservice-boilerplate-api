import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { EntityManager, Repository } from 'typeorm'

import { ILoggerAdapter, LoggerModule } from '@/infra/logger'

import { PostgresConnectionName } from '../../database'
import { IdempotencySchema } from '../../database/postgres/schemas/idempotency'
import { IIdempotencyAdapter, IIdempotencyTransactionalAdapter } from '../adapter'
import { IIdempotencyRepository, IIdempotencyTransactionRepository } from '../repository'
import { IdempotencyPostgresModel, IdempotencyPostgresRepository } from './repository'
import { IdempotencyPostgresService } from './service'

@Module({
  imports: [TypeOrmModule.forFeature([IdempotencySchema], PostgresConnectionName.POSTGRES), LoggerModule],
  providers: [
    {
      provide: IdempotencySchema.name,
      useValue: new IdempotencySchema().repository()
    },
    {
      provide: IIdempotencyRepository,
      useFactory: (repository: Repository<IdempotencyPostgresModel>) => {
        return new IdempotencyPostgresRepository(repository)
      },
      inject: [IdempotencySchema.name]
    },
    {
      provide: IIdempotencyTransactionRepository<EntityManager>,
      useFactory: (repository: Repository<IdempotencyPostgresModel>) => {
        return new IdempotencyPostgresRepository(repository)
      },
      inject: [IdempotencySchema.name]
    },
    {
      provide: IIdempotencyAdapter,
      useFactory(repo: IIdempotencyRepository, logger: ILoggerAdapter) {
        return new IdempotencyPostgresService(repo, logger)
      },
      inject: [IIdempotencyRepository, ILoggerAdapter]
    },
    {
      provide: IIdempotencyTransactionalAdapter<EntityManager>,
      useFactory(repo: IIdempotencyTransactionRepository<EntityManager>, logger: ILoggerAdapter) {
        return new IdempotencyPostgresService(repo, logger)
      },
      inject: [IIdempotencyTransactionRepository<EntityManager>, ILoggerAdapter]
    }
  ],
  exports: [IIdempotencyAdapter, IIdempotencyTransactionalAdapter<EntityManager>]
})
export class IdempotencyPostgresModule {}
