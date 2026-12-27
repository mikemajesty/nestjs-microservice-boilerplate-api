/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/transform-sort.md
 */
import { ApiBadRequestException } from '@/utils/exception'
import { PaginationSchema } from '@/utils/pagination'
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'
import { SearchSchema } from '@/utils/search'
import type { SortEnum } from '@/utils/sort'
import { SortSchema } from '@/utils/sort'

export const ListSchema = Schema.intersection(PaginationSchema, SortSchema.and(SearchSchema))

/**
 * Transforms and validates the sort fields of a method's input.
 *
 * Only the fields declared in `allowedSortList` can be used. Each `name`
 * is converted to its `map` value (or kept when `map` is not provided).
 *
 * The order of the fields sent by the user is preserved, because it defines
 * the sort priority. Fields without a direction are ignored.
 *
 * @param allowedSortList - The list of fields that users are allowed to sort by.
 *
 * @throws ApiBadRequestException with code `DATABASE_SORT_NOT_ALLOWED` when
 * the user requests sorting by a field that is not allowed.
 *
 * @example
 * // @TransformSort<User>({ name: 'name', map: 'fullName' }, { name: 'createdAt' })
 * // Input:       { sort: { createdAt: SortEnum.DESC, name: SortEnum.ASC } }
 * // Transformed: { sort: { createdAt: SortEnum.DESC, fullName: SortEnum.ASC } }
 */
export function TransformSort<T>(...allowedSortList: AllowedSort<T>[]) {
  return (target: unknown, propertyKey: string, descriptor: PropertyDescriptor) => {
    const originalMethod = descriptor.value

    descriptor.value = function (...args: InferSchema<typeof ListSchema>[]) {
      const input = args[0]
      const sort: { [key: string]: SortEnum } = {}

      for (const [key, direction] of Object.entries(input.sort || {})) {
        const allowed = allowedSortList.find((s) => s.name === key)

        if (!allowed) {
          const names = allowedSortList.map((s) => String(s.name)).join(', ')

          throw new ApiBadRequestException({
            message: `sort ${key} not allowed, allowed list: ${names}`,
            metadata: { code: 'DATABASE_SORT_NOT_ALLOWED' }
          })
        }

        if (direction) {
          sort[allowed.map ?? String(allowed.name)] = direction as SortEnum
        }
      }

      input.sort = sort

      return originalMethod.apply(this, args)
    }
  }
}

/** A sortable field exposed to the user. */
export type AllowedSort<T> = {
  /** The field name exposed to the user. Must be a key of T. */
  name: keyof T

  /** The database field name, when it differs from `name`. */
  map?: string
}
