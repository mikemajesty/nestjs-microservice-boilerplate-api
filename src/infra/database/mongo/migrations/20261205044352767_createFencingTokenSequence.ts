/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/migration.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { IMongoMigration } from '@mikemajesty/mongo-migration'
import { Db } from 'mongodb'
import { FencingCounterMongoSchema } from '../schemas/fencing-token'

export class CreateFencingTokenSequence implements IMongoMigration {
  get version(): string {
    return '20261205044352767'
  }

  async up(db: Db): Promise<void> {
    await db
      .collection<FencingCounterMongoSchema>('fencing_counters')
      .updateOne({ _id: 'global' }, { $setOnInsert: { value: 0n } }, { upsert: true })
  }

  async down(db: Db): Promise<void> {
    await db.dropCollection('fencing_counters')
  }
}
