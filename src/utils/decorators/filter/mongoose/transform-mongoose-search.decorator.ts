/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/transform-mongoose-search.md
 */
import type { IEntity } from '@/utils/domain'
import { ApiBadRequestException } from '@/utils/exception'
import type { FilterQuery } from '@/utils/mongoose'
import { MongoUtils } from '@/utils/mongoose'

import type { AllowedFilter } from '../../types'
import { SearchTypeEnum } from '../../types'
import { convertFilterValue } from '../filter-utils'

/**
 * Transforms and validates the search filters of a method's input
 * into a MongoDB FilterQuery.
 *
 * This decorator restricts filtering to the fields declared in
 * `allowedFilterList`, preventing users from filtering by fields
 * that are not explicitly allowed.
 *
 * The filter field names received from the user/frontend must match
 * the `name` property of an AllowedFilter<T> entry.
 *
 * If a requested filter field is not declared in the allowed list,
 * a MongoConvertSearchException is thrown.
 *
 * For allowed fields, the decorator transforms the filter field name
 * into its corresponding MongoDB field name using the `map` property.
 * If `map` is not provided, the `name` property is used as the
 * MongoDB field name.
 *
 * The decorator supports two filter types:
 *
 * - `SearchTypeEnum.equal`: Matches documents where the field equals
 *   the provided value. When an array of values is provided, the
 *   MongoDB `$in` operator is used.
 * - `SearchTypeEnum.like`: Performs a case-insensitive partial match
 *   using a MongoDB regular expression. When an array of values is
 *   provided, documents matching any of the values are included.
 *
 * All generated filters are combined using the MongoDB `$and` operator.
 * The decorator also adds `deletedAt: null` to exclude soft-deleted
 * documents.
 *
 * If the search contains an `id` field, it is trimmed and applied
 * directly to MongoDB's `_id` field. The `id` field is then removed
 * from the original search object.
 *
 * The `format` property of an AllowedFilter<T> entry is passed to
 * `convertFilterValue` to convert the input value to the expected
 * format before applying the filter.
 *
 * The transformed MongoDB query replaces the original `input.search`
 * before the decorated method is executed.
 *
 * @param allowedFilterList - The list of fields that users are allowed
 * to filter by. Defaults to an empty array.
 *
 * @throws MongoConvertSearchException When the user requests filtering
 * by a field that is not declared in the allowed list.
 *
 * @example
 * // The frontend can filter by "name", but the database field is "fullName".
 * @TransformMongooseSearch<User>([
 *   {
 *     name: 'name',
 *     map: 'fullName',
 *     type: SearchTypeEnum.like,
 *     format: 'String'
 *   },
 *   {
 *     name: 'age',
 *     type: SearchTypeEnum.equal,
 *     format: 'Number'
 *   }
 * ])
 *
 * // Input:
 * // {
 * //   search: {
 * //     name: 'john',
 * //     age: 30
 * //   }
 * // }
 *
 * // Transformed input:
 * // {
 * //   search: {
 * //     $and: [
 * //       { fullName: { $regex: 'john', $options: 'i' } },
 * //       { age: 30 }
 * //     ],
 * //     deletedAt: null
 * //   }
 * // }
 *
 * @example
 * // "email" is not declared in the allowed list.
 * // Requesting { search: { email: 'john@example.com' } } throws
 * // MongoConvertSearchException.
 */
export function TransformMongooseSearch<T>(allowedFilterList: AllowedFilter<T>[] = []) {
  return function (target: unknown, propertyKey: string, descriptor: PropertyDescriptor) {
    const originalMethod = descriptor.value
    descriptor.value = function (...args: { search: { [key: string]: string | number | (string | number)[] } }[]) {
      const input = args[0]

      const where: FilterQuery<IEntity> = {
        $and: [],
        deletedAt: null
      }

      if (input?.search?.id) {
        where._id = (input.search.id as string).trim()
        delete input.search.id
      }

      const filterNameList = allowedFilterList.map((f) => f.name as string)

      Object.keys(input.search || {}).forEach((key) => {
        const allowed = filterNameList.includes(key)
        if (!allowed)
          throw new MongoConvertSearchException({
            message: `filter ${key} not allowed, allowed list: ${filterNameList.join(', ')}`
          })
      })

      const IS_ARRAY_FILTER = 'object'
      const IS_SINGLE_FILTER = 'string'

      for (const allowedFilter of allowedFilterList) {
        if (!input?.search) continue
        const filters = input.search[allowedFilter.name as string]

        if (!filters && filters !== 0) continue

        const field = `${allowedFilter.map ?? allowedFilter.name.toString()}`

        if (allowedFilter.type === SearchTypeEnum.equal) {
          if (Array.isArray(filters)) {
            where?.$and?.push({
              [field]: {
                $in: filters.map((filter) =>
                  convertFilterValue({
                    value: filter,
                    format: allowedFilter.format
                  })
                )
              }
            })
          }

          if (typeof filters === IS_SINGLE_FILTER || typeof filters === 'number') {
            where?.$and?.push({
              [field]: convertFilterValue({
                value: filters as string,
                format: allowedFilter.format
              })
            })
          }
        }

        if (allowedFilter.type === SearchTypeEnum.like) {
          const regexFilter = MongoUtils.createRegexFilterText(filters as string | string[])
          if (typeof regexFilter === IS_ARRAY_FILTER) {
            const alternatives = (regexFilter as string[]).map((filter: string) => {
              return {
                [field]: {
                  $regex: filter,
                  $options: 'i'
                }
              }
            })
            if (alternatives.length) {
              where?.$and?.push({ $or: alternatives })
            }
          }

          if (typeof regexFilter === IS_SINGLE_FILTER) {
            where?.$and?.push({
              [field]: {
                $regex: regexFilter,
                $options: 'i'
              }
            })
          }
        }
      }

      if (!where?.$and?.length) {
        delete where.$and
      }

      args[0].search = where
      const result = originalMethod.apply(this, args)
      return result
    }
  }
}

export class MongoConvertSearchException extends ApiBadRequestException {
  static code = 'DATABASE_FILTER_NOT_ALLOWED'
  constructor({ message }: { message: string }) {
    super({ message, metadata: { code: MongoConvertSearchException.code } })
  }
}
