/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/README.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'

import { CacheAsideModule } from './cache/aside'
import { CacheMemoryModule } from './cache/memory'
import { CacheRedisModule } from './cache/redis'
import { MongoDatabasePrimaryModule } from './database/mongo'
import { PostgresDatabasePrimaryModule } from './database/postgres'
import { DistributedLockModule } from './distributed-lock'
import { EmailModule } from './email'
import { HttpModule } from './http'
import { IdempotencyMongoModule } from './idempotency/mongo'
import { IdempotencyPostgresModule } from './idempotency/postgres'
import { LoggerModule } from './logger'
import { SecretsModule } from './secrets'
import { TransactionalOutboxMongoModule } from './transactional-outbox'
import { TransactionalOutboxPostgresModule } from './transactional-outbox/postgres'

@Module({
  imports: [
    SecretsModule,
    MongoDatabasePrimaryModule,
    PostgresDatabasePrimaryModule,
    LoggerModule,
    HttpModule,
    CacheRedisModule,
    CacheMemoryModule,
    EmailModule,
    DistributedLockModule,
    CacheAsideModule,
    IdempotencyMongoModule,
    IdempotencyPostgresModule,
    TransactionalOutboxPostgresModule.forRoot(),
    TransactionalOutboxMongoModule.forRoot()
  ],
  exports: [
    SecretsModule,
    MongoDatabasePrimaryModule,
    PostgresDatabasePrimaryModule,
    LoggerModule,
    HttpModule,
    CacheRedisModule,
    CacheMemoryModule,
    EmailModule,
    CacheAsideModule,
    DistributedLockModule,
    IdempotencyMongoModule,
    IdempotencyPostgresModule,
    TransactionalOutboxPostgresModule,
    TransactionalOutboxMongoModule
  ]
})
export class InfraModule {}
