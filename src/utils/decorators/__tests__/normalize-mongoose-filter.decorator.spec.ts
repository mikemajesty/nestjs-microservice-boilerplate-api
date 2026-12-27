/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { Types } from 'mongoose'

import { ApiBadRequestException } from '@/utils/exception'

import { NormalizeMongooseFilter } from '../filter/mongoose/normalize-mongoose-filter.decorator'

const normalize = (filter?: unknown) => {
  let received: unknown

  class TestRepository {
    @NormalizeMongooseFilter()
    find(where?: unknown) {
      received = where
    }
  }

  new TestRepository().find(filter)

  return received
}

describe(NormalizeMongooseFilter.name, () => {
  test('when there is no filter, should not change the argument', () => {
    expect(normalize()).toBeUndefined()
  })

  test('when the filter has an id, should map it to _id', () => {
    expect(normalize({ id: '123' })).toStrictEqual({ _id: '123', deletedAt: null })
  })

  test('when the id is undefined, should throw', () => {
    expect(() => normalize({ id: undefined })).toThrow(ApiBadRequestException)
  })

  test('when the filter has nested objects, should flatten them into dot notation', () => {
    expect(normalize({ profile: { name: 'John', address: { city: 'London' } } })).toStrictEqual({
      'profile.name': 'John',
      'profile.address.city': 'London',
      deletedAt: null
    })
  })

  test('when the filter has special values, should preserve them', () => {
    const createdAt = new Date()
    const userId = new Types.ObjectId()

    expect(normalize({ createdAt, userId, name: /john/i, tags: ['a'], metadata: {} })).toStrictEqual({
      createdAt,
      userId,
      name: /john/i,
      tags: ['a'],
      metadata: {},
      deletedAt: null
    })
  })

  test('when a field uses query operators, should preserve them', () => {
    expect(normalize({ age: { $gt: 18 } })).toStrictEqual({ age: { $gt: 18 }, deletedAt: null })
  })

  test('when the filter has logical operators, should normalize each condition', () => {
    const filter = { $or: [{ id: '1' }, { profile: { name: 'John' } }] }

    expect(normalize(filter)).toStrictEqual({
      $or: [{ _id: '1' }, { 'profile.name': 'John' }],
      deletedAt: null
    })
  })

  test('when the filter has a root operator with an object value, should preserve it', () => {
    const $jsonSchema = { required: ['name'], properties: { name: { bsonType: 'string' } } }

    expect(normalize({ $jsonSchema })).toStrictEqual({ $jsonSchema, deletedAt: null })
  })

  test('when a nested object has an id, should keep it', () => {
    expect(normalize({ customer: { id: '2' } })).toStrictEqual({ 'customer.id': '2', deletedAt: null })
  })

  test('when the filter has deletedAt, should overwrite it with null', () => {
    expect(normalize({ deletedAt: new Date() })).toStrictEqual({ deletedAt: null })
  })

  test('when normalizing the filter, should not mutate the original object', () => {
    const filter = { id: '123', profile: { name: 'John' } }

    normalize(filter)

    expect(filter).toStrictEqual({ id: '123', profile: { name: 'John' } })
  })

  test.each(['$and', '$or', '$nor'])('when the filter uses %s, should normalize its conditions', (operator) => {
    expect(normalize({ [operator]: [{ id: '1' }] })).toStrictEqual({
      [operator]: [{ _id: '1' }],
      deletedAt: null
    })
  })

  test('when logical operators are nested, should normalize every level', () => {
    const filter = { $and: [{ $or: [{ id: '1' }, { profile: { name: 'John' } }] }] }

    expect(normalize(filter)).toStrictEqual({
      $and: [{ $or: [{ _id: '1' }, { 'profile.name': 'John' }] }],
      deletedAt: null
    })
  })
})
