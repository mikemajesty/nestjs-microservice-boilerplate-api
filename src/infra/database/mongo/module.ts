/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/README.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { yellow } from 'colorette'
import { Connection } from 'mongoose'

import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { ISecretsAdapter, SecretsModule } from '@/infra/secrets'
import { ApiInternalServerException } from '@/utils/exception'
import { TimeoutBudget } from '@/utils/request/timeout-budget'

import { name } from '../../../../package.json'
import { MongoConnectionName } from '../types'
import { MongoService } from './service'

@Module({
  imports: [
    MongooseModule.forRootAsync({
      connectionName: MongoConnectionName.PRIMARY,
      useFactory: ({ MONGO: { MONGO_URL }, IS_DOCUMENTDB, IS_PRODUCTION }: ISecretsAdapter, logger: ILoggerAdapter) => {
        const connection = new MongoService().getConnection({ URI: MONGO_URL })
        return {
          retryAttempts: 1,
          retryDelay: 0,
          connectionErrorFactory: (error) => {
            logger.error(
              new ApiInternalServerException({
                message: error?.message ?? 'MongoDB connection failed',
                metadata: {
                  context: 'MongoConnection',
                  cause: error?.cause,
                  code: 'MONGO_CONNECTION_FAILED'
                }
              })
            )
            return error
          },
          connectionFactory: async (connection: Connection) => {
            if (connection.readyState === 1) {
              if (connection.db && !IS_PRODUCTION && !IS_DOCUMENTDB) {
                await connection.db.setProfilingLevel('slow_only')
                await connection.db.command({
                  profile: 1,
                  slowms: 200
                })
              }
              if (IS_DOCUMENTDB) {
                logger.log('🎯 mongo profiler skipped for Amazon DocumentDB')
              }
              logger.log('🎯 mongo connected successfully!')
            }
            connection.on('disconnected', () => {
              logger.error(
                new ApiInternalServerException({
                  message: 'mongo disconnected!',
                  metadata: {
                    context: 'MongoConnection',
                    code: 'MONGO_DISCONNECTED'
                  }
                })
              )
            })
            connection.on('reconnected', () => {
              logger.log(yellow('mongo reconnected!\n'))
            })
            connection.on('error', (error) => {
              logger.fatal(
                new ApiInternalServerException({
                  message: error.message || error,
                  metadata: {
                    context: 'MongoConnection',
                    code: 'MONGO_CONNECTION_FAILED'
                  }
                })
              )
            })

            return connection
          },
          uri: connection.uri,
          minPoolSize: 5,
          maxPoolSize: 25,
          maxIdleTimeMS: 300000,
          serverSelectionTimeoutMS: TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
          socketTimeoutMS: TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
          connectTimeoutMS: TimeoutBudget.DEPENDENCY_TIMEOUT_MS,
          heartbeatFrequencyMS: 10000,
          maxConnecting: 5,
          retryWrites: true,
          retryReads: true,
          readPreference: 'primaryPreferred',
          appName: name
        }
      },
      inject: [ISecretsAdapter, ILoggerAdapter],
      imports: [SecretsModule, LoggerModule]
    })
  ]
})
export class MongoDatabaseModule {}
