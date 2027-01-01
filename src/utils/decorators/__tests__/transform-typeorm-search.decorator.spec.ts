/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { FindOperator, In } from 'typeorm'

import { ApiBadRequestException } from '@/utils/exception'

import { TransformTypeormSearch } from '../filter/typeorm/transform-typeorm-search.decorator'
import type { AllowedFilter } from '../types'
import { SearchTypeEnum } from '../types'

type User = { name: string; fullName: string; age: number }

const allowedFilters: AllowedFilter<User>[] = [
  { name: 'name', map: 'fullName', type: SearchTypeEnum.like, format: 'String' },
  { name: 'age', type: SearchTypeEnum.equal, format: 'Number' }
]

const transform = (search?: Record<string, unknown>) => {
  let received: Record<string, unknown> = {}

  class TestRepository {
    @TransformTypeormSearch<User>(allowedFilters)
    find(input: { search?: unknown }) {
      received = input.search as Record<string, unknown>
    }
  }

  new TestRepository().find({ search })

  return received
}

const toRaw = (value: unknown) => {
  const operator = value as FindOperator<string>

  return { sql: operator.getSql?.('alias'), parameters: operator.objectLiteralParameters }
}

describe(TransformTypeormSearch.name, () => {
  test('when there are multiple filters, should add one condition per field', () => {
    const where = transform({ name: 'john', age: '30' })

    expect(Object.keys(where)).toEqual(['fullName', 'age'])
    expect(where.age).toBe(30)
  })

  test('when a like filter has an empty list, should ignore it', () => {
    expect(transform({ name: [] })).toEqual({})
  })

  test('when an equal filter is zero, should keep it', () => {
    expect(transform({ age: 0 })).toEqual({ age: 0 })
  })

  test('when there is no search, should return an empty condition', () => {
    expect(transform()).toEqual({})
  })

  test('when the field is not allowed, should throw', () => {
    expect(() => transform({ email: 'john@example.com' })).toThrow(ApiBadRequestException)
  })

  test('when an equal filter has a single value, should convert it to the configured format', () => {
    expect(transform({ age: '30' })).toEqual({ age: 30 })
  })

  test('when an equal filter has a list, should use In', () => {
    expect(transform({ age: ['30', '40'] })).toEqual({ age: In([30, 40]) })
  })

  test('when a like filter has a single value, should use a parameterized ilike on the mapped field', () => {
    const where = transform({ name: 'john' })

    expect(toRaw(where.fullName)).toEqual({
      sql: 'unaccent(alias) ilike unaccent(:search_0_0)',
      parameters: { search_0_0: 'john' }
    })
  })

  test('when a like filter has a list, should combine the values with or', () => {
    const where = transform({ name: ['john', 'mary'] })

    expect(toRaw(where.fullName)).toEqual({
      sql: '(unaccent(alias) ilike unaccent(:search_0_0) or unaccent(alias) ilike unaccent(:search_0_1))',
      parameters: { search_0_0: 'john', search_0_1: 'mary' }
    })
  })

  test('when filter values are empty, should ignore them', () => {
    expect(transform({ name: '', age: null })).toEqual({})
  })

  test('when transforming the search, should not mutate the original object', () => {
    const search = { name: 'john', age: '30' }

    transform(search)

    expect(search).toEqual({ name: 'john', age: '30' })
  })
})
