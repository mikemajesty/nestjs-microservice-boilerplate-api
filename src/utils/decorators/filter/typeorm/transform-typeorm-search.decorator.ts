/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/transform-typeorm-search.md
 */
import type { FindOperator } from 'typeorm'
import { In, Raw } from 'typeorm'

import type { IEntity } from '@/utils/domain'
import { ApiBadRequestException } from '@/utils/exception'

import type { AllowedFilter } from '../../types'
import { SearchTypeEnum } from '../../types'
import { convertFilterValue } from '../filter-utils'

/**
 * Transforms and validates the search filters of a method's input
 * into a TypeORM-compatible where condition.
 *
 * This decorator restricts filtering to the fields declared in
 * `allowedFilterList`, preventing users from filtering by fields
 * that are not explicitly allowed.
 *
 * The filter field names received from the user/frontend must match
 * the `name` property of an AllowedFilter<T> entry.
 *
 * If a requested filter field is not declared in the allowed list,
 * an ApiBadRequestException is thrown with the
 * `DATABASE_FILTER_NOT_ALLOWED` error code.
 *
 * For allowed fields, the decorator transforms the filter field name
 * into its corresponding TypeORM entity field using the `map` property.
 * If `map` is not provided, the `name` property is used as the entity
 * field name.
 *
 * The decorator supports two filter types:
 *
 * - `SearchTypeEnum.equal`: Matches the field against the provided
 *   value. When an array of values is provided, the TypeORM `In`
 *   operator is used.
 * - `SearchTypeEnum.like`: Performs a case-insensitive partial match
 *   using PostgreSQL `ILIKE` and `unaccent`. When an array of values
 *   is provided, the conditions are combined using `OR`.
 *
 * The `format` property of an AllowedFilter<T> entry is passed to
 * `convertFilterValue` to convert values before applying the filter.
 *
 * For `like` filters, parameterized SQL is generated using TypeORM's
 * `Raw` operator. Each search value receives a unique parameter name
 * to avoid parameter collisions between filters and values.
 *
 * The transformed where condition replaces the original `input.search`
 * before the decorated method is executed.
 *
 * @param allowedFilterList - The list of fields that users are allowed
 * to filter by. Defaults to an empty array.
 *
 * @throws ApiBadRequestException When the user requests filtering
 * by a field that is not declared in the allowed list.
 *
 * @example
 * // The frontend can filter by "name", but the entity field is "fullName".
 * @TransformTypeormSearch<User>([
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
 * //     fullName: Raw(...),
 * //     age: 30
 * //   }
 * // }
 *
 * @example
 * // "email" is not declared in the allowed list.
 * // Requesting { search: { email: 'john@example.com' } } throws
 * // ApiBadRequestException with code DATABASE_FILTER_NOT_ALLOWED.
 */
export function TransformTypeormSearch<T>(allowedFilterList: AllowedFilter<T>[] = []) {
  return (target: unknown, propertyKey: string, descriptor: PropertyDescriptor) => {
    const originalMethod = descriptor.value

    descriptor.value = function (...args: { search: TransformTypeOrmSearchInput }[]) {
      const input = args[0]

      const where: TransformTypeOrmSearchInput = {}

      const filterNameList = allowedFilterList.map((f) => f.name as string)

      Object.keys(input.search || {}).forEach((key) => {
        const allowed = filterNameList.includes(key)
        if (!allowed)
          throw new ApiBadRequestException({
            message: `filter ${key} not allowed, allowed list: ${filterNameList.join(', ')}`,
            metadata: { code: 'DATABASE_FILTER_NOT_ALLOWED' }
          })
      })

      const IS_ARRAY_FILTER = 'object'
      const IS_SINGLE_FILTER = 'string'

      for (const [filterIndex, allowedFilter] of allowedFilterList.entries()) {
        if (!input.search) continue

        const filters = input.search[allowedFilter.name.toString()]

        if (!filters && filters !== 0) continue

        const field = `${allowedFilter?.map ?? allowedFilter.name.toString()}`

        if (allowedFilter.type === SearchTypeEnum.like && Array.isArray(filters) && !filters.length) continue

        if (allowedFilter.type === SearchTypeEnum.equal) {
          if (typeof filters === IS_ARRAY_FILTER) {
            const filterList = (filters as string[]).map((filter) => {
              return convertFilterValue({
                value: filter,
                format: allowedFilter.format
              })
            })

            where[`${field}`] = In(filterList)
          }

          if (typeof filters === IS_SINGLE_FILTER || typeof filters === 'number') {
            where[`${field}`] = convertFilterValue({
              value: filters as string,
              format: allowedFilter.format
            }) as string
          }
        }

        if (allowedFilter.type === SearchTypeEnum.like) {
          if (typeof filters === IS_ARRAY_FILTER) {
            const valueFilter: { [key: string]: unknown } = {}

            for (const [valueIndex, filter] of (filters as string[]).entries()) {
              valueFilter[`search_${filterIndex}_${valueIndex}`] = filter
            }

            const createManyLike = (alias: string) => {
              const condition = (filters as string[])
                .map((_, valueIndex) => {
                  return `unaccent(${alias}) ilike unaccent(:search_${filterIndex}_${valueIndex})`
                })
                .join(' or ')

              return condition ? `(${condition})` : condition
            }

            where[`${field}`] = Raw((alias: string) => createManyLike(alias), valueFilter)
          }

          if (typeof filters === IS_SINGLE_FILTER) {
            const parameterName = `search_${filterIndex}_0`
            where[`${field}`] = Raw((alias: string) => `unaccent(${alias}) ilike unaccent(:${parameterName})`, {
              [parameterName]: filters
            })
          }
        }
      }
      args[0].search = where
      const result = originalMethod.apply(this, args)
      return result
    }
  }
}

type TransformTypeOrmSearchInput = {
  [key: string]: FindOperator<IEntity> | string | string[] | number
}
