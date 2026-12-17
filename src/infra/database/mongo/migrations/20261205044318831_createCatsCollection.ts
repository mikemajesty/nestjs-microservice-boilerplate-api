/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/migration.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { IMongoMigration } from '@mikemajesty/mongo-migration'
import { Db } from 'mongodb'

export class CreateCatsCollection implements IMongoMigration {
  get version(): string {
    return '20261205044318831'
  }

  async up(db: Db): Promise<void> {
    await db.createCollection('cats')
  }

  async down(db: Db): Promise<void> {
    await db.dropCollection('cats')
  }
}
