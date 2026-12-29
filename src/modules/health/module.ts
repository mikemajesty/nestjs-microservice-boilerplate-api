/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/module.md
 */
import { Module } from '@nestjs/common'
import { getConnectionToken } from '@nestjs/mongoose'
import { getDataSourceToken } from '@nestjs/typeorm'
import { Connection } from 'mongoose'
import NodeCache from 'node-cache'
import { DataSource } from 'typeorm'

import { ICacheAdapter } from '@/infra/cache'
import { CacheMemoryService } from '@/infra/cache/memory/service'
import { CacheRedisModule } from '@/infra/cache/redis'
import { MongoConnectionName, PostgresConnectionName } from '@/infra/database'
import { PostgresDatabasePrimaryModule } from '@/infra/database/postgres'
import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { ISecretsAdapter, SecretsModule } from '@/infra/secrets'

import { HealthController, RootHealthController } from './controller'
import { IHealthAdapter, IHealthCacheAdapter } from './interfaces'
import { HealthService } from './service'

@Module({
  imports: [LoggerModule, PostgresDatabasePrimaryModule, CacheRedisModule, SecretsModule],
  controllers: [HealthController, RootHealthController],
  providers: [
    {
      provide: IHealthAdapter,
      useFactory: async (
        connection: Connection,
        dataSource: DataSource,
        redis: ICacheAdapter,
        logger: ILoggerAdapter,
        secrets: ISecretsAdapter,
        cache: IHealthCacheAdapter
      ) => {
        const service = new HealthService({
          logger,
          secrets,
          nodeCache: cache,
          mongo: connection,
          postgres: dataSource,
          redis
        })
        return service
      },
      inject: [
        getConnectionToken(MongoConnectionName.PRIMARY),
        getDataSourceToken(PostgresConnectionName.PRIMARY),
        ICacheAdapter,
        ILoggerAdapter,
        ISecretsAdapter,
        IHealthCacheAdapter
      ]
    },
    {
      provide: IHealthCacheAdapter,
      useFactory: (logger: ILoggerAdapter): IHealthCacheAdapter => {
        const cache = new CacheMemoryService({ client: new NodeCache(), logger })
        cache.connect()
        return cache
      },
      inject: [ILoggerAdapter]
    }
  ],
  exports: [IHealthAdapter]
})
export class HealthModule {}
