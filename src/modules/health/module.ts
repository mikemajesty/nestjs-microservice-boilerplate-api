/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/module.md
 */
import { Module } from '@nestjs/common'
import { getConnectionToken } from '@nestjs/mongoose'
import { getDataSourceToken } from '@nestjs/typeorm'
import { Redis } from 'ioredis'
import { Connection } from 'mongoose'
import NodeCache from 'node-cache'
import { DataSource } from 'typeorm'

import { ICacheAdapter } from '@/infra/cache'
import { CacheMemoryService } from '@/infra/cache/memory/service'
import { CacheRedisModule } from '@/infra/cache/redis'
import { MongoConnectionName, PostgresConnectionName } from '@/infra/database'
import { PostgresDatabaseModule } from '@/infra/database/postgres'
import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { ISecretsAdapter, SecretsModule } from '@/infra/secrets'

import { HealthController, RootHealthController } from './controller'
import { IHealthAdapter, IHealthCacheAdapter } from './interfaces'
import { HealthService } from './service'

@Module({
  imports: [LoggerModule, PostgresDatabaseModule, CacheRedisModule, SecretsModule],
  controllers: [HealthController, RootHealthController],
  providers: [
    {
      provide: IHealthAdapter,
      useFactory: async (
        connection: Connection,
        dataSource: DataSource,
        redis: ICacheAdapter<Redis>,
        logger: ILoggerAdapter,
        secrets: ISecretsAdapter,
        cache: IHealthCacheAdapter
      ) => {
        const service = new HealthService({ logger, secrets })
        service.postgres = dataSource
        service.mongo = connection
        service.redis = redis
        service.cache = cache
        return service
      },
      inject: [
        getConnectionToken(MongoConnectionName.PRIMARY),
        getDataSourceToken(PostgresConnectionName.PRIMARY),
        ICacheAdapter<Redis>,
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
