/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/normalize-mongoose-filter.md
 */
import { MongoUtils } from '@/utils/mongoose'
import { ObjectUtils } from '@/utils/object'
/**
 * Normalizes a filter input into a MongoDB-compatible query object.
 *
 * This decorator prepares the filter before the decorated method
 * is executed by applying the following transformations:
 *
 * - Adds `deletedAt: null` to exclude soft-deleted documents.
 * - Converts a root-level `id` field into MongoDB's `_id` field and removes
 *   the original `id` property. A nested `customer.id` remains unchanged.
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
const LOGICAL_OPERATORS = ['$and', '$or', '$nor']

const normalize = (input: Record<string, unknown>, prefix = ''): Record<string, unknown> => {
  const result: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(input)) {
    const fullKey = prefix ? `${prefix}.${key}` : key

    if (LOGICAL_OPERATORS.includes(key) && Array.isArray(value)) {
      result[fullKey] = value.map((item) => normalize(MongoUtils.formatFilter(item)))
    } else if (!key.startsWith('$') && shouldFlatten(value)) {
      Object.assign(result, normalize(value, fullKey))
    } else {
      result[fullKey] = value
    }
  }

  return result
}

export function NormalizeMongooseFilter() {
  return (target: unknown, propertyKey: string, descriptor: PropertyDescriptor) => {
    const originalMethod = descriptor.value

    descriptor.value = function (...args: unknown[]) {
      if (args[0]) {
        const filter = MongoUtils.formatFilter<Record<string, unknown>>(args[0])
        args[0] = normalize({ ...filter, deletedAt: null })
      }

      return originalMethod.apply(this, args)
    }
  }
}

const shouldFlatten = (value: unknown): value is Record<string, unknown> => {
  if (!ObjectUtils.isPlainObject(value)) return false
  const keys = Object.keys(value)
  return keys.length > 0 && !keys.some((key) => key.startsWith('$'))
}
