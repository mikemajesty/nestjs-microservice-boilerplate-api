import type { ObjectId } from 'mongodb'
import { Types } from 'mongoose'
import type { FindOperator } from 'typeorm'

import type { IEntity } from '@/utils/domain'
import { ApiBadRequestException } from '@/utils/exception'
import { MongoUtils } from '@/utils/mongoose'
import type { PickProperties } from '@/utils/types'

import type { AllowedFilter } from '../types'

export const convertFilterValue = (
  input: PickProperties<AllowedFilter<unknown>, 'format'> & {
    value: string | Date | boolean | number | ObjectId | FindOperator<IEntity>
  }
): string | Date | boolean | number | ObjectId => {
  const { value, format } = input
  const fail = (type: string): never => {
    throw new DatabaseConvertFilterException({ message: `invalid ${type} filter` })
  }

  if (format === 'String') {
    return `${value as string}`
  }

  if (format === 'Date' || format === 'DateIso') {
    if (!(value instanceof Date) && (typeof value !== 'string' || !value.trim())) return fail('date')

    const date = new Date(value instanceof Date ? value.getTime() : value)
    if (!Number.isFinite(date.getTime())) return fail('date')

    if (typeof value === 'string') {
      const day = value.trim().slice(0, 10)
      const parsedDay = new Date(day)

      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        Number.isNaN(parsedDay.getTime()) ||
        !parsedDay.toISOString().startsWith(day)
      ) {
        return fail('date')
      }
    }

    return format === 'DateIso' ? date.toISOString() : date
  }

  if (format === 'Boolean') {
    if (value === true || value === 'true') return true
    if (value === false || value === 'false') return false
    return fail('boolean')
  }

  if (format === 'Number') {
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return fail('number')

    const number = Number(value)
    return Number.isFinite(number) ? number : fail('number')
  }

  if (format === 'ObjectId') {
    const id = `${value as string}`
    return MongoUtils.isObjectId(id) ? new Types.ObjectId(id) : fail('objectId')
  }

  return value as string
}

export class DatabaseConvertFilterException extends ApiBadRequestException {
  static code = 'DATABASE_CONVERT_FILTER'
  constructor({ message }: { message: string }) {
    super({ message, metadata: { code: DatabaseConvertFilterException.code } })
  }
}
