/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/migration.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { IMongoMigration } from '@mikemajesty/mongo-migration'
import { Db } from 'mongodb'
import { IdempotencyMongoRecord } from '../schemas/idempotency'

export class CreateIdempotencyIndexes implements IMongoMigration {
  get version(): string {
    return '20261205044500000'
  }

  async up(db: Db): Promise<void> {
    await db
      .collection(IdempotencyMongoRecord.COLLECTION_NAME)
      .createIndex(
        { scope: 1, namespace: 1, key: 1 },
        { name: 'uq_idempotency_records_scope_namespace_key', unique: true },
        undefined
      )
  }

  async down(db: Db): Promise<void> {
    await db.collection(IdempotencyMongoRecord.COLLECTION_NAME).dropIndex('uq_idempotency_records_scope_namespace_key')
  }
}
