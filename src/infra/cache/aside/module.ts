/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache-aside.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'

import { ILoggerAdapter, LoggerModule } from '@/infra/logger'

import { ICacheAdapter } from '../adapter'
import { CacheRedisModule } from '../redis'
import { ICacheAsideAdapter } from './adapter'
import { CacheAsideService } from './service'

@Module({
  imports: [LoggerModule, CacheRedisModule],
  providers: [
    {
      provide: ICacheAsideAdapter,
      useFactory: (logger: ILoggerAdapter, redisCache: ICacheAdapter) =>
        new CacheAsideService({ logger, cache: redisCache }),
      inject: [ILoggerAdapter, ICacheAdapter]
    }
  ],
  exports: [ICacheAsideAdapter]
})
export class CacheAsideModule {}
