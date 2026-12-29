/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/README.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
/// <reference types="mongoose-paginate-v2" />
import type { Connection, PaginateModel } from 'mongoose'

import type { MongoRepositoryModelSessionType } from '@/utils/mongoose'
import type { AnyFunction } from '@/utils/types'
import { UUIDUtils } from '@/utils/uuid'

import type { MongoDocument } from '../repository/types'
import { SecretsService } from '../secrets/service'
import { EnvEnum } from '../secrets/types'

export type ConnectionType = {
  URI: string
}

const createConnectionName = (name: string) => {
  if (SecretsService.Environment === EnvEnum.TEST) {
    return `${name}_${UUIDUtils.v4()}`
  }
  return name
}

export const MongoConnectionName = {
  PRIMARY: createConnectionName(`MONGO_PRIMARY_CONNECTION`)
} as const

export const PostgresConnectionName = {
  PRIMARY: createConnectionName(`POSTGRES_PRIMARY_CONNECTION`)
} as const

export const PostgresFencingTokenSeq = `fencing_token_seq` as const

export interface IMongoSchema<T extends MongoDocument> {
  repository(connection: Connection): MongoRepositoryModelSessionType<PaginateModel<T>>
  connectionName: string
}

export interface IPostgresSchema {
  repository(): AnyFunction | string
  connectionName: string
}
