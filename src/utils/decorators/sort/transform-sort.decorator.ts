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
 * This decorator restricts sorting to the fields declared in `allowedSortList`,
 * preventing users from sorting by fields that are not explicitly allowed.
 *
 * The sort field names received from the user/frontend must match the `name`
 * property of an `AllowedSort<T>` entry.
 *
 * If a requested sort field is not declared in the allowed list, an
 * `ApiBadRequestException` is thrown with the `DATABASE_SORT_NOT_ALLOWED` code.
 *
 * For allowed fields, the decorator transforms the sort field name into its
 * corresponding database field name using the `map` property.
 * If `map` is not provided, the `name` property is used as the database field.
 *
 * The transformed sort object replaces the original `input.sort` before
 * the decorated method is executed.
 *
 * @param allowedSortList - The list of fields that users are allowed to sort by.
 *
 * @throws ApiBadRequestException When the user requests sorting by a field
 * that is not declared in the allowed list.
 *
 * @example
 * // The frontend can sort by "name", but the database field is "fullName".
 * @TransformSort<User>(
 *   { name: 'name', map: 'fullName' },
 *   { name: 'createdAt' }
 * )
 *
 * // Input:
 * // { sort: { name: SortEnum.ASC, createdAt: SortEnum.DESC } }
 *
 * // Transformed input:
 * // { sort: { fullName: SortEnum.ASC, createdAt: SortEnum.DESC } }
 *
 * @example
 * // "email" is not declared in the allowed list.
 * // Requesting { sort: { email: SortEnum.ASC } } throws
 * // ApiBadRequestException with code DATABASE_SORT_NOT_ALLOWED.
 */
export function TransformSort<T>(...allowedSortList: AllowedSort<T>[]) {
  return (target: unknown, propertyKey: string, descriptor: PropertyDescriptor) => {
    const originalMethod = descriptor.value
    descriptor.value = function (...args: InferSchema<typeof ListSchema>[]) {
      const input = args[0]

      const sort: { [key: string]: SortEnum } = {}

      const sortList = (allowedSortList || []) as AllowedSort<T>[]

      Object.keys(input.sort || {}).forEach((key) => {
        const allowed = sortList.find((s) => s.name === key)

        if (!allowed)
          throw new ApiBadRequestException({
            message: `sort ${key} not allowed, allowed list: ${sortList.map((s) => s.name.toString()).join(', ')}`,
            metadata: { code: 'DATABASE_SORT_NOT_ALLOWED', sortList }
          })
      })

      for (const allowedFilter of sortList) {
        if (!input.sort) continue
        const filter = input.sort[`${allowedFilter.name.toString()}`]
        if (filter) {
          sort[`${allowedFilter?.map ?? allowedFilter.name.toString()}`] = filter
        }
      }

      args[0].sort = sort
      const result = originalMethod.apply(this, args)
      return result
    }
  }
}

/**
 * Defines a sortable field exposed to the user.
 *
 * The `name` represents the field name that the user or frontend is allowed
 * to use for sorting. It does not necessarily correspond to the actual
 * database field name.
 *
 * When the exposed field name differs from the database field name, use
 * `map` to specify the actual database field to sort by.
 *
 * If `map` is not provided, `name` is used as the database field name.
 *
 * @example
 * // Sort directly by the database field
 * { name: 'createdAt' }
 *
 * @example
 * // Expose "name" to the frontend, but sort by "fullName" in the database
 * { name: 'name', map: 'fullName' }
 */
export type AllowedSort<T> = {
  /**
   * The field name exposed to the user/frontend for sorting.
   * Must be a key of T.
   */
  name: keyof T

  /**
   * The actual database field name used for sorting when it differs
   * from the exposed field name.
   *
   * Defaults to `name` when omitted.
   */
  map?: string
}
