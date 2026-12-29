/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'
import { getConnectionToken } from '@nestjs/mongoose'
import type { ClientSession, Connection } from 'mongoose'

import { MongoDatabasePrimaryModule } from '@/infra/database/mongo'
import type { IdempotencyMongoModelRepository } from '@/infra/database/mongo/schemas/idempotency'
import { IdempotencyMongo } from '@/infra/database/mongo/schemas/idempotency'
import { ILoggerAdapter, LoggerModule } from '@/infra/logger'

import { IIdempotencyAdapter, IIdempotencyTransactionalAdapter } from '../adapter'
import { IIdempotencyRepository, IIdempotencyTransactionRepository } from '../repository'
import { IdempotencyMongoRepository } from './repository'
import { IdempotencyMongoService } from './service'

const schema = new IdempotencyMongo()

@Module({
  imports: [LoggerModule, MongoDatabasePrimaryModule],
  providers: [
    {
      provide: IdempotencyMongo,
      useFactory: (connection: Connection) => {
        const model: IdempotencyMongoModelRepository = schema.repository(connection)

        model.connection = connection

        return new IdempotencyMongoRepository({ repository: model })
      },
      inject: [getConnectionToken(schema.connectionName)]
    },
    {
      provide: IIdempotencyRepository,
      useExisting: IdempotencyMongo
    },
    {
      provide: IIdempotencyTransactionRepository<ClientSession>,
      useExisting: IdempotencyMongo
    },
    {
      provide: IIdempotencyAdapter,
      useFactory: (repository: IIdempotencyRepository, logger: ILoggerAdapter) =>
        new IdempotencyMongoService({ repository, logger }),
      inject: [IIdempotencyRepository, ILoggerAdapter]
    },
    {
      provide: IIdempotencyTransactionalAdapter<ClientSession>,
      useFactory: (repository: IIdempotencyTransactionRepository<ClientSession>, logger: ILoggerAdapter) =>
        new IdempotencyMongoService({ repository, logger }),
      inject: [IIdempotencyTransactionRepository<ClientSession>, ILoggerAdapter]
    }
  ],
  exports: [IIdempotencyAdapter, IIdempotencyTransactionalAdapter<ClientSession>]
})
export class IdempotencyMongoModule {}
