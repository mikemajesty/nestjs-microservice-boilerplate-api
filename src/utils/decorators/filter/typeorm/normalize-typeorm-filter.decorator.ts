/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/normalize-typeorm-filter.md
 */
import { IsNull } from 'typeorm'

/**
 * Normalizes a TypeORM filter by applying the soft-delete condition.
 *
 * This decorator ensures that the filter includes a `deletedAt: IsNull()`
 * condition, excluding soft-deleted entities from the query.
 *
 * The decorator supports both single filter objects and arrays of filters.
 *
 * When an array is provided, each filter is normalized individually.
 * When a single filter object is provided, it is normalized directly.
 *
 * The `filterIndex` parameter specifies which method argument contains
 * the filter to be normalized. It defaults to `0`, meaning the first
 * argument of the decorated method.
 *
 * The original filter properties are preserved, except for `deletedAt`,
 * which is always overwritten with `IsNull()`.
 *
 * If the specified argument is undefined, it is normalized as an empty filter.
 * Empty arrays remain unchanged. Null and other non-object values are passed
 * to the original method without modification.
 *
 * The normalized filter replaces the original argument before the
 * decorated method is executed.
 *
 * @param filterIndex - The index of the method argument containing
 * the filter. Defaults to `0`.
 *
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/normalize-typeorm-filter.md
 *
 * @example
 * // Normalize the first method argument.
 * @NormalizeTypeormFilter()
 *
 * // Input:
 * // { name: 'John', deletedAt: new Date() }
 *
 * // Normalized input:
 * // { name: 'John', deletedAt: IsNull() }
 *
 * @example
 * // Normalize the second method argument.
 * @NormalizeTypeormFilter(1)
 *
 * // Method:
 * // findById(id: string, filter: TypeOrmFilter)
 *
 * // The filter argument is normalized, while the id argument
 * // remains unchanged.
 *
 * @example
 * // Array of filters:
 * // [
 * //   { status: 'active' },
 * //   { status: 'pending' }
 * // ]
 *
 * // Normalized array:
 * // [
 * //   { status: 'active', deletedAt: IsNull() },
 * //   { status: 'pending', deletedAt: IsNull() }
 * // ]
 */
export function NormalizeTypeormFilter(filterIndex = 0) {
  return (_target: unknown, _propertyKey: string, descriptor: PropertyDescriptor) => {
    const originalMethod = descriptor.value

    descriptor.value = function (...args: unknown[]) {
      const filter = args[filterIndex]

      if (Array.isArray(filter)) {
        args[filterIndex] = filter.length ? filter.map(normalizeFilter) : filter
      } else if (filter === undefined) {
        args[filterIndex] = normalizeFilter({})
      } else if (filter && typeof filter === 'object') {
        args[filterIndex] = normalizeFilter(filter as TypeOrmFilter)
      }

      return originalMethod.apply(this, args)
    }
  }
}

const normalizeFilter = (filter: TypeOrmFilter): TypeOrmFilter => ({
  ...filter,
  deletedAt: IsNull()
})

type TypeOrmFilter = Record<string, unknown>
