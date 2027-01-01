/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/uuid.md
 */
import { randomUUID } from 'node:crypto'

import { v5 as uuidV5, v7 as uuidV7, validate } from 'uuid'

import { ApiInternalServerException } from './exception'

export class UUIDUtils {
  static v4(): string {
    return randomUUID()
  }

  /** Time-ordered UUID: IDs sort by creation time, which keeps B-tree indexes compact. */
  static v7(): string {
    return uuidV7()
  }

  /**
   * Deterministic UUID: the same `name` and `namespace` always produce the same ID.
   * Use it to derive a stable ID from a natural key (an email, an external reference).
   */
  static v5(name: string, namespace: string): string {
    if (!validate(namespace)) {
      throw new ApiInternalServerException({
        message: 'UUID v5 namespace must be a valid UUID',
        metadata: { operation: `${UUIDUtils.name}.v5`, code: 'INVALID_UUID_NAMESPACE' }
      })
    }

    return uuidV5(name, namespace)
  }
}
