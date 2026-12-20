/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/migration.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { runMongoMigrationCLI } from '@mikemajesty/mongo-migration'
import 'dotenv/config'
import path from 'path'
import { CreateCatsCollection } from './20261205044318831_createCatsCollection'
import { CreateFencingTokenSequence } from './20261205044352767_createFencingTokenSequence'
import { CreateIdempotencyIndexes } from './20261205044500000_createIdempotencyIndexes'

void runMongoMigrationCLI({
  uri: process.env.MONGO_URL as string,
  dbName: process.env.MONGO_DATABASE as string,
  changelogCollection: 'changelog',
  migrations: [new CreateCatsCollection(), new CreateFencingTokenSequence(), new CreateIdempotencyIndexes()],
  logLevels: ['warn', 'error'],
  migrationsPath: path.resolve(__dirname),
  naming: {
    class: `PascalCase`,
    file: `camelCase`
  }
})
