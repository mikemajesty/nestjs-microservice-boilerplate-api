/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'

import { ILoggerAdapter, LoggerModule } from '@/infra/logger'

import { ICacheAdapter } from '../adapter'
import { CacheMemoryService } from './service'

@Module({
  imports: [LoggerModule],
  providers: [
    {
      provide: ICacheAdapter,
      useFactory: (logger: ILoggerAdapter) => {
        const cacheService = new CacheMemoryService(logger)
        cacheService.connect()
        return cacheService
      },
      inject: [ILoggerAdapter]
    }
  ],
  exports: [ICacheAdapter]
})
export class CacheMemoryModule {}
