/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/migration.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import { IMongoMigration } from '@mikemajesty/mongo-migration'
import { Db } from 'mongodb'

import { TransactionalOutboxUtils } from '@/infra/transactional-outbox/utils'

import { TransactionalOutboxMongoRecord } from '../schemas/transactional-outbox'

export class CreateTransactionalOutboxIndexes implements IMongoMigration {
  get version(): string {
    return '20261205044600000'
  }

  async up(db: Db): Promise<void> {
    const collection = db.collection(TransactionalOutboxMongoRecord.COLLECTION_NAME)

    await collection.createIndex(
      { eventId: 1 },
      { name: TransactionalOutboxUtils.EVENT_ID_UNIQUE_CONSTRAINT, unique: true },
      undefined
    )
    await collection.createIndex({ id: 1 }, { name: TransactionalOutboxUtils.ID_UNIQUE_INDEX, unique: true }, undefined)
    await collection.createIndex(
      { status: 1, nextAttemptAt: 1, id: 1 },
      { name: TransactionalOutboxUtils.CLAIMABLE_INDEX },
      undefined
    )
    await collection.createIndex({ claimToken: 1 }, { name: TransactionalOutboxUtils.CLAIM_TOKEN_INDEX }, undefined)
    await collection.createIndex(
      { status: 1, attempts: 1, leaseUntil: 1 },
      { name: TransactionalOutboxUtils.SWEEPABLE_INDEX },
      undefined
    )
    await collection.createIndex(
      { aggregateType: 1, aggregateId: 1, createdAt: 1 },
      { name: TransactionalOutboxUtils.AGGREGATE_INDEX },
      undefined
    )
  }

  async down(db: Db): Promise<void> {
    const collection = db.collection(TransactionalOutboxMongoRecord.COLLECTION_NAME)

    await collection.dropIndex(TransactionalOutboxUtils.AGGREGATE_INDEX)
    await collection.dropIndex(TransactionalOutboxUtils.SWEEPABLE_INDEX)
    await collection.dropIndex(TransactionalOutboxUtils.CLAIM_TOKEN_INDEX)
    await collection.dropIndex(TransactionalOutboxUtils.CLAIMABLE_INDEX)
    await collection.dropIndex(TransactionalOutboxUtils.ID_UNIQUE_INDEX)
    await collection.dropIndex(TransactionalOutboxUtils.EVENT_ID_UNIQUE_CONSTRAINT)
  }
}
