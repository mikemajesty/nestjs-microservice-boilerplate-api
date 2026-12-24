/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/README.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { TypeOrmModuleOptions } from '@nestjs/typeorm'

import { WithErrorOperation } from '@/utils/decorators'

import { name } from '../../../../package.json'
import type { IDatabaseAdapter } from '../adapter'
import type { ConnectionType } from '../types'

@WithErrorOperation()
export class PostgresService implements IDatabaseAdapter {
  getConnection<TOpt = TypeOrmModuleOptions & { url: string }>({ URI }: ConnectionType): TOpt {
    const postgresUrl = new URL(URI)
    const sslMode = postgresUrl.searchParams.get('sslmode')
    const requireSsl = sslMode === 'require'

    if (requireSsl) {
      postgresUrl.searchParams.delete('sslmode')
    }

    return {
      type: 'postgres',
      url: postgresUrl.toString(),
      database: name,
      ...(requireSsl && { ssl: { rejectUnauthorized: false } })
    } as TOpt
  }
}
