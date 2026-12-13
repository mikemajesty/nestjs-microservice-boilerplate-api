/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/README.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import 'dotenv/config'

import path from 'path'
import type { DataSourceOptions } from 'typeorm'
import { DataSource } from 'typeorm'

import { name } from '../../../../package.json'
import { SnakeNamingStrategy } from '../../repository/utils'
import { SecretsService } from '../../secrets/service'
import { POSTGRES_POOL_OPTIONS } from './pool-options'

const entities = [path.join(__dirname, 'schemas/*.{ts,js}')]
const migrations = [path.join(__dirname, 'migrations/*.{ts,js}')]
const postgresUrl = SecretsService.buildPostgresUrl()

const parsedPostgresUrl = new URL(postgresUrl)
const requireSsl = parsedPostgresUrl.searchParams.get('sslmode') === 'require'

if (requireSsl) {
  parsedPostgresUrl.searchParams.delete('sslmode')
}

const dataSource = new DataSource({
  type: 'postgres',
  url: parsedPostgresUrl.toString(),
  schema: process.env.POSTGRES_SCHEMA,
  namingStrategy: new SnakeNamingStrategy(),
  logger: 'advanced-console',
  ssl:
    requireSsl || process.env.POSTGRES_SSL === 'true'
      ? {
          rejectUnauthorized: false
        }
      : false,
  applicationName: name,
  extra: {
    ...POSTGRES_POOL_OPTIONS,
    statement_timeout: 0,
    query_timeout: 0,
    lock_timeout: 10_000
  },
  migrationsTableName: 'migrations',
  migrations,
  migrationsRun: false,
  migrationsTransactionMode: 'each',
  entities,
  synchronize: false,
  metadataTableName: 'typeorm_metadata'
} as DataSourceOptions)

export default dataSource
