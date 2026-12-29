/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'

import { LoggerModule } from '@/infra/logger'

import { ICacheAdapter } from '../adapter'
import { CacheMemoryService } from './service'

@Module({
  imports: [LoggerModule],
  providers: [
    {
      provide: ICacheAdapter,
      useValue: CacheMemoryService
    }
  ],
  exports: [ICacheAdapter]
})
export class CacheMemoryModule {}
