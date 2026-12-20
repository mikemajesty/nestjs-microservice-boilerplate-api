/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/README.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { UUIDUtils } from '@/utils/uuid'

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
