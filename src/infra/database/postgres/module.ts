/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/README.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { bold, red } from 'colorette'
import path from 'path'
import { DataSource, DataSourceOptions } from 'typeorm'

import { LoggerService } from '@/infra/logger/service'
import { SnakeNamingStrategy } from '@/infra/repository/utils'
import { ISecretsAdapter, SecretsModule } from '@/infra/secrets'

import { name } from '../../../../package.json'
import { PostgresConnectionName } from '../types'
import { POSTGRES_POOL_OPTIONS } from './pool-options'
import { PostgresService } from './service'

const logger = new LoggerService()

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      name: PostgresConnectionName.PRIMARY,
      useFactory: ({ POSTGRES: { POSTGRES_URL }, IS_LOCAL }: ISecretsAdapter) => {
        const conn = new PostgresService().getConnection({ URI: POSTGRES_URL })
        logger.log(
          `🐘 postgres SSL: ${POSTGRES_URL.includes('sslmode=require') ? 'enabled (sslmode=require detected)' : 'disabled'}`
        )
        return {
          ...conn,
          logging: false,
          autoLoadEntities: true,
          namingStrategy: new SnakeNamingStrategy(),
          synchronize: IS_LOCAL,
          migrationsTableName: 'migrations',
          migrations: [path.join(__dirname, '/migrations/*.{ts,js}')],
          entities: [path.join(__dirname, '/schemas/*.{ts,js}')],
          applicationName: name,
          extra: {
            ...POSTGRES_POOL_OPTIONS
          }
        }
      },
      async dataSourceFactory(options) {
        const dataSource = new DataSource(options as DataSourceOptions)
        const destroy = dataSource.destroy.bind(dataSource)

        dataSource.destroy = async () => {
          await destroy()
          logger.log(bold(red('🎯 postgres disconnected')))
        }

        return dataSource.initialize()
      },
      imports: [SecretsModule],
      inject: [ISecretsAdapter]
    })
  ]
})
/**
 * Registers the primary Postgres connection.
 *
 * This module is ALREADY imported by `InfraModule`. Do not import it anywhere else.
 *
 * Although it is not explicitly marked with `@Global()`, the connection is
 * available to the whole application: internally, `TypeOrmModule.forRootAsync`
 * imports the library's `TypeOrmCoreModule`, which is `@Global()`.
 *
 * Feature modules can therefore inject the `DataSource` directly, or use
 * `TypeOrmModule.forFeature` with the connection name to get repositories.
 *
 * Importing this file elsewhere can also cause a "data source is already
 * registered" warning in E2E tests, because `forRootAsync` registers the
 * connection name as soon as the file is loaded.
 */
export class PostgresDatabasePrimaryModule {}
