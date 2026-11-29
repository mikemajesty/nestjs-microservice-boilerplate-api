/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/normalize-mongo-filter.md
 */
import type { IEntity } from '@/utils/domain'
import type { FilterQuery } from '@/utils/mongoose'

/**
 * Normalizes a filter input into a MongoDB-compatible query object.
 *
 * This decorator prepares the filter before the decorated method
 * is executed by applying the following transformations:
 *
 * - Adds `deletedAt: null` to exclude soft-deleted documents.
 * - Converts the `id` field into MongoDB's `_id` field and removes
 *   the original `id` property.
 * - Flattens nested filter objects into MongoDB dot notation.
 *
 * Nested objects are converted into dot-separated field paths,
 * allowing filters to target nested document properties.
 *
 * Arrays are preserved as values and are not recursively flattened.
 *
 * If the input is undefined or null, the original method is executed
 * without applying any transformations.
 *
 * The normalized filter replaces the original method's first argument
 * before the decorated method is executed.
 *
 * @example
 * // Input:
 * // {
 * //   id: '123',
 * //   profile: {
 * //     firstName: 'John',
 * //     address: {
 * //       city: 'London'
 * //     }
 * //   }
 * // }
 *
 * // Normalized input:
 * // {
 * //   _id: '123',
 * //   'profile.firstName': 'John',
 * //   'profile.address.city': 'London',
 * //   deletedAt: null
 * // }
 *
 * @example
 * // Input:
 * // {
 * //   status: 'active',
 * //   metadata: {
 * //     category: 'customer'
 * //   }
 * // }
 *
 * // Normalized input:
 * // {
 * //   status: 'active',
 * //   'metadata.category': 'customer',
 * //   deletedAt: null
 * // }
 */
export function NormalizeMongoFilter() {
  return (target: unknown, propertyKey: string, descriptor: PropertyDescriptor) => {
    const originalMethod = descriptor.value

    descriptor.value = function (...args: unknown[]) {
      const input = args[0] as FilterQuery<IEntity> | undefined

      if (!input) {
        return originalMethod.apply(this, args)
      }

      Object.assign(input, { deletedAt: null })

      if (input.id) {
        input._id = input.id
        Reflect.deleteProperty(input, 'id')
      }

      args[0] = convertFilterToMongo(input)

      return originalMethod.apply(this, args)
    }
  }
}

const convertFilterToMongo = (input: FilterQuery<IEntity>): Record<string, unknown> => {
  const flat: Record<string, unknown> = {}
  flattenKeys(input, flat)
  return flat
}

const flattenKeys = (input: Record<string, unknown>, target: Record<string, unknown>, prefix = '') => {
  for (const key in input) {
    const value = input[`${key}`]
    const fullKey = prefix ? `${prefix}.${key}` : key

    if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenKeys(value as Record<string, unknown>, target, fullKey)
      continue
    }

    target[`${fullKey}`] = value
  }
}
