/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { MongoUtils } from '@/utils/mongoose'

import {
  MongoConvertSearchException,
  TransformMongooseSearch
} from '../filter/mongoose/transform-mongoose-search.decorator'
import type { AllowedFilter } from '../types'
import { SearchTypeEnum } from '../types'

type User = { name: string; fullName: string; age: number }

const allowedFilters: AllowedFilter<User>[] = [
  { name: 'name', map: 'fullName', type: SearchTypeEnum.like, format: 'String' },
  { name: 'age', type: SearchTypeEnum.equal, format: 'Number' }
]

const regex = (value: string) => ({ $regex: MongoUtils.createRegexFilterText([value])[0], $options: 'i' })

const transform = (search?: Record<string, unknown>) => {
  let received: unknown

  class TestRepository {
    @TransformMongooseSearch<User>(allowedFilters)
    find(input: { search?: unknown }) {
      received = input.search
    }
  }

  new TestRepository().find({ search })

  return received
}

describe(TransformMongooseSearch.name, () => {
  test('when there are multiple filters, should combine them with $and', () => {
    expect(transform({ age: '30', name: 'john' })).toEqual({
      deletedAt: null,
      $and: [{ fullName: regex('john') }, { age: 30 }]
    })
  })

  test('when a like filter has an empty list, should ignore it', () => {
    expect(transform({ name: [] })).toEqual({ deletedAt: null })
  })

  test('when a like filter receives a number, should search it as text', () => {
    expect(transform({ name: 10 })).toEqual({ deletedAt: null, $and: [{ fullName: regex('10') }] })
  })

  test('when a like filter has regex metacharacters, should match them literally', () => {
    const where = transform({ name: 'a.b' }) as { $and: { fullName: { $regex: string } }[] }
    const pattern = new RegExp(where.$and[0].fullName.$regex, 'i')

    expect(pattern.test('a.b')).toBe(true)
    expect(pattern.test('axb')).toBe(false)
  })

  test('when there is no search, should only add the soft-delete condition', () => {
    expect(transform()).toEqual({ deletedAt: null })
  })

  test('when the search has an id, should trim it and map it to _id', () => {
    expect(transform({ id: '  123  ' })).toEqual({ _id: '123', deletedAt: null })
  })

  test('when the id is not a string, should throw', () => {
    expect(() => transform({ id: ['1', '2'] })).toThrow(MongoConvertSearchException)
  })

  test('when the field is not allowed, should throw', () => {
    expect(() => transform({ email: 'john@example.com' })).toThrow(MongoConvertSearchException)
  })

  test('when an equal filter has a single value, should convert it to the configured format', () => {
    expect(transform({ age: '30' })).toEqual({ deletedAt: null, $and: [{ age: 30 }] })
  })

  test('when an equal filter has a list, should use $in', () => {
    expect(transform({ age: ['30', '40'] })).toEqual({ deletedAt: null, $and: [{ age: { $in: [30, 40] } }] })
  })

  test('when a like filter has a single value, should use a case-insensitive regex on the mapped field', () => {
    expect(transform({ name: 'john' })).toEqual({ deletedAt: null, $and: [{ fullName: regex('john') }] })
  })

  test('when a like filter has a list, should combine the values with $or', () => {
    expect(transform({ name: ['john', 'mary'] })).toEqual({
      deletedAt: null,
      $and: [{ $or: [{ fullName: regex('john') }, { fullName: regex('mary') }] }]
    })
  })

  test('when filter values are empty, should ignore them', () => {
    expect(transform({ id: '', name: '', age: null })).toEqual({ deletedAt: null })
  })

  test('when an equal filter has an empty list, should match nothing', () => {
    expect(transform({ age: [] })).toEqual({ deletedAt: null, $and: [{ age: { $in: [] } }] })
  })

  test('when a filter value is an object, should throw', () => {
    expect(() => transform({ name: { $ne: null } })).toThrow(MongoConvertSearchException)
  })

  test('when transforming the search, should not mutate the original object', () => {
    const search = { id: '123', name: 'john' }

    transform(search)

    expect(search).toEqual({ id: '123', name: 'john' })
  })
})
