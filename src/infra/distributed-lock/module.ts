/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/distributed-lock.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'

import { ICacheAdapter } from '../cache'
import { CacheRedisModule } from '../cache/redis'
import { ILoggerAdapter, LoggerModule } from '../logger'
import { IDistributedLockAdapter } from './adapter'
import { DistributedLockService } from './service'

@Module({
  imports: [CacheRedisModule, LoggerModule],
  providers: [
    {
      provide: IDistributedLockAdapter,
      useFactory: (cache: ICacheAdapter, logger: ILoggerAdapter) => {
        return new DistributedLockService({ cache, logger })
      },
      inject: [ICacheAdapter, ILoggerAdapter]
    }
  ],
  exports: [IDistributedLockAdapter]
})
export class DistributedLockModule {}
