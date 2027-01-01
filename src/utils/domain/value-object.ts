/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/value-object.md
 */
import { isDeepStrictEqual } from 'node:util'

import { ApiUnprocessableEntityException } from '../exception'
import { ObjectUtils } from '../object'
import type { BaseZodType } from '../schema'

export const BaseValueObject = <T extends object>(schema: BaseZodType) => {
  abstract class ValueObject {
    protected constructor(value: T) {
      if (!schema) {
        throw new ApiUnprocessableEntityException({
          message: `${this.constructor.name} required a schema`,
          metadata: { code: 'VALUE_OBJECT_SCHEMA_REQUIRED' }
        })
      }

      Object.assign(this, schema.parse(value) as T)
      Object.freeze(this)
    }

    toData(): T {
      return schema.parse(this) as T
    }

    equals(other: unknown): boolean {
      if (!(other instanceof ValueObject) || other.constructor !== this.constructor) return false
      return isDeepStrictEqual(withoutUndefined(this.toData()), withoutUndefined(other.toData()))
    }

    /** The instance is already frozen on creation. Kept for existing callers. */
    freeze(): void {
      Object.freeze(this)
    }
  }

  return ValueObject
}

const withoutUndefined = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutUndefined)
  if (!ObjectUtils.isPlainObject(value)) return value

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key, withoutUndefined(item)])
  )
}
