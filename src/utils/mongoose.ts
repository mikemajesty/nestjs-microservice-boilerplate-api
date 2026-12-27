import { MongoServerError } from 'mongodb'
import type { Connection } from 'mongoose'
import { Types } from 'mongoose'

import { ApiBadRequestException } from './exception'
import { ObjectUtils } from './object'

const DIACRITIC_GROUPS = ['aáàäâã', 'eéëèê', 'iíïìî', 'oóöòô', 'uúùüû', 'cç']

export class MongoUtils {
  static createObjectId = (id?: string): Types.ObjectId => new Types.ObjectId(id)

  static isObjectId = (id?: string): boolean => /^[a-f\d]{24}$/i.test(id ?? '')

  static calculateSkip = (page: number, limit: number): number => Math.max(0, ((page || 1) - 1) * Number(limit || 10))

  static createRegexFilterText(text: string): string
  static createRegexFilterText(text: string[]): string[]
  static createRegexFilterText(text: string | string[]): string | string[] {
    return Array.isArray(text) ? text.map(toSearchPattern) : toSearchPattern(text)
  }

  static toObjectId = (id: string | Types.ObjectId): Types.ObjectId =>
    typeof id === 'string' ? new Types.ObjectId(id) : id

  static toObjectIdArray = (ids: (string | Types.ObjectId)[]): Types.ObjectId[] => ids.map(MongoUtils.toObjectId)

  static formatFilter = <R = unknown>(criteria: unknown): R => {
    if (!ObjectUtils.isPlainObject(criteria)) {
      throw new ApiBadRequestException({
        message: 'Criteria must be a plain object',
        metadata: { code: 'MONGO_CRITERIA_NOT_PLAIN_OBJECT' }
      })
    }

    const source = criteria as Record<string, unknown>
    if (!('id' in source) && !('_id' in source)) return source as R

    const { id, _id, ...rest } = source
    const identifier = _id !== undefined ? _id : id

    if (identifier === undefined) {
      throw new ApiBadRequestException({
        message: 'Criteria id must not be undefined',
        metadata: { code: 'MONGO_CRITERIA_UNDEFINED_ID' }
      })
    }

    return { ...rest, _id: identifier } as R
  }

  static isWriteConflictError(error: unknown): boolean {
    // E11000 is expected when a concurrent upsert loses the unique identity race;
    // retry so the next attempt can read and classify the winning record.
    return (
      error instanceof MongoServerError &&
      (error.hasErrorLabel('TransientTransactionError') ||
        error.code === 11000 ||
        error.code === 112 ||
        error.codeName === 'WriteConflict')
    )
  }
}

const toSearchPattern = (text: string): string =>
  text
    .normalize('NFC')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/[a-zà-ÿ]/gi, (char) => {
      const base = char.normalize('NFD').charAt(0).toLowerCase()
      const group = DIACRITIC_GROUPS.find((g) => g.startsWith(base))
      return group ? `[${group}]` : char
    })

export type MongoRepositoryModelSessionType<T> = T & { connection?: Connection }

export type FieldQuery<T> = T | MongoOperators<T>

export type FilterQuery<T> = {
  [K in keyof T]?: T[K] extends object ? FilterQuery<T[K]> | FieldQuery<T[K]> : FieldQuery<T[K]>
} & {
  $and?: FilterQuery<T>[]
  $or?: FilterQuery<T>[]
  $nor?: FilterQuery<T>[]
  [path: `${string}.${string}`]: unknown
}

type MongoOperators<T> = {
  $eq?: T
  $ne?: T
  $in?: T[]
  $nin?: T[]
  $gt?: T
  $gte?: T
  $lt?: T
  $lte?: T
  $exists?: boolean
  $regex?: string | RegExp
  $options?: string
}
