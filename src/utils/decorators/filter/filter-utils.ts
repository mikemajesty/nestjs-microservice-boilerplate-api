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
  if (input.format === 'String') {
    return `${input.value as string}`
  }

  if (input.format === 'Date' || input.format === 'DateIso') {
    if (!(input.value instanceof Date) && (typeof input.value !== 'string' || !input.value.trim())) {
      throw new DatabaseConvertFilterException({
        message: 'invalid date filter'
      })
    }

    const date = new Date(input.value instanceof Date ? input.value.getTime() : input.value)
    if (!Number.isFinite(date.getTime())) {
      throw new DatabaseConvertFilterException({
        message: 'invalid date filter'
      })
    }

    return input.format === 'DateIso' ? date.toISOString() : date
  }

  if (input.format === 'Boolean') {
    if (input.value === 'true') {
      return true
    }

    if (input.value === 'false') {
      return false
    }
    throw new DatabaseConvertFilterException({
      message: 'invalid boolean filter'
    })
  }

  if (input.format === 'Number') {
    if (
      (typeof input.value !== 'number' && typeof input.value !== 'string') ||
      (typeof input.value === 'string' && !input.value.trim())
    ) {
      throw new DatabaseConvertFilterException({
        message: 'invalid number filter'
      })
    }

    const number = Number(input.value)
    if (!Number.isFinite(number)) {
      throw new DatabaseConvertFilterException({
        message: 'invalid number filter'
      })
    }
    return number
  }

  if (input.format === 'ObjectId') {
    const isObjectId = MongoUtils.isObjectId(`${input.value as string}`)

    if (!isObjectId) {
      throw new DatabaseConvertFilterException({
        message: 'invalid objectId filter'
      })
    }
    return new Types.ObjectId(`${input.value as string}`)
  }

  return input.value as string
}

export class DatabaseConvertFilterException extends ApiBadRequestException {
  static code = 'DATABASE_CONVERT_FILTER'
  constructor({ message }: { message: string }) {
    super({ message, metadata: { code: DatabaseConvertFilterException.code } })
  }
}
