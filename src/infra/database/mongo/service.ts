/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/README.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { MongooseModuleOptions } from '@nestjs/mongoose'

import type { IDatabaseAdapter } from '../adapter'
import type { ConnectionType } from '../types'

export class MongoService implements Partial<IDatabaseAdapter> {
  getConnection<TOpt = MongooseModuleOptions>({ URI }: ConnectionType): TOpt {
    return {
      uri: URI
    } as TOpt
  }
}
