/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/transform-sort.md
 */
import { ApiBadRequestException } from '@/utils/exception'
import { PaginationSchema } from '@/utils/pagination'
import type { InferSchema} from '@/utils/schema';
import { Schema } from '@/utils/schema'
import { SearchSchema } from '@/utils/search'
import type { SortEnum} from '@/utils/sort';
import { SortSchema } from '@/utils/sort'

export const ListSchema = Schema.intersection(PaginationSchema, SortSchema.and(SearchSchema))

type AllowedSort<T> = { name: keyof T; map?: string }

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
            message: `sort ${key} not allowed, allowed list: ${sortList.join(', ')}`,
            metadata: { code: 'DATABASE_SORT_NOT_ALLOWED' }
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
