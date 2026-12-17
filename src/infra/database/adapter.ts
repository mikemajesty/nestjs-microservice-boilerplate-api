/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/README.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { ConnectionType } from './types'

export abstract class IDatabaseAdapter {
  /** Returns a named database connection. */
  abstract getConnection<TConnection>(model: ConnectionType): TConnection

  /** Returns the configured database client. */
  abstract getDatabase<TInstance = unknown>(): TInstance
}
