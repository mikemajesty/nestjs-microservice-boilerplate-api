/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'

import { ICacheAdapter } from '../adapter'
import { CacheMemoryService } from './service'

@Module({
  imports: [],
  providers: [
    {
      provide: ICacheAdapter,
      useFactory: () => {
        const cacheService = new CacheMemoryService()
        cacheService.connect()
        return cacheService
      },
      inject: []
    }
  ],
  exports: [ICacheAdapter]
})
export class CacheMemoryModule {}
