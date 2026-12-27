/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/transform-mongoose-search.md
 */
import type { Document } from 'mongoose'

import type { IEntity } from '@/utils/domain'
import { ApiBadRequestException } from '@/utils/exception'
import type { FilterQuery } from '@/utils/mongoose'
import { MongoUtils } from '@/utils/mongoose'
import type { SearchHttpSchemaInput } from '@/utils/search'

import type { AllowedFilter } from '../../types'
import { SearchTypeEnum } from '../../types'
import { convertFilterValue } from '../filter-utils'

type SearchWhere = FilterQuery<IEntity & Document<string>>

const isPrimitive = (value: unknown): value is string | number | boolean =>
  ['string', 'number', 'boolean'].includes(typeof value)

export function TransformMongooseSearch<T>(allowedFilterList: AllowedFilter<T>[] = []) {
  const filterNames = allowedFilterList.map((f) => f.name as string)

  return function (target: unknown, propertyKey: string, descriptor: PropertyDescriptor) {
    const originalMethod = descriptor.value

    descriptor.value = function (...args: { search: SearchHttpSchemaInput }[]) {
      const { id, ...search } = (args[0]?.search ?? {}) as Record<string, unknown>
      const where: SearchWhere = { deletedAt: null }
      const conditions: SearchHttpSchemaInput[] = []

      if (id !== undefined && id !== '') {
        if (typeof id !== 'string') {
          throw new MongoConvertSearchException({ message: 'filter id must be a string' })
        }
        where._id = id.trim()
      }

      for (const key of Object.keys(search)) {
        if (!filterNames.includes(key)) {
          throw new MongoConvertSearchException({
            message: `filter ${key} not allowed, allowed list: ${filterNames.join(', ')}`
          })
        }
      }

      for (const { name, map, type, format } of allowedFilterList) {
        const filter = search[name as string]
        if (filter === undefined || filter === null || filter === '') continue

        const field = `${map ?? name.toString()}`
        const values: unknown[] = Array.isArray(filter) ? filter : [filter]

        if (!values.every(isPrimitive)) {
          throw new MongoConvertSearchException({ message: `filter ${String(name)} has an invalid value` })
        }

        if (type === SearchTypeEnum.equal) {
          const converted = values.map((value) => convertFilterValue({ value: value as string, format }))
          conditions.push({ [field]: Array.isArray(filter) ? { $in: converted } : converted[0] })
        }

        if (type === SearchTypeEnum.like) {
          const alternatives = MongoUtils.createRegexFilterText(values.map(String)).map((regex) => ({
            [field]: { $regex: regex, $options: 'i' }
          }))

          if (alternatives.length === 1) conditions.push(alternatives[0])
          if (alternatives.length > 1) conditions.push({ $or: alternatives })
        }
      }

      if (conditions.length) {
        where.$and = conditions as SearchWhere['$and']
      }

      args[0].search = where
      return originalMethod.apply(this, args)
    }
  }
}

export class MongoConvertSearchException extends ApiBadRequestException {
  static code = 'DATABASE_FILTER_NOT_ALLOWED'
  constructor({ message }: { message: string }) {
    super({ message, metadata: { code: MongoConvertSearchException.code } })
  }
}
