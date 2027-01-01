/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { ApiBadRequestException } from '@/utils/exception'
import { SortEnum, SortHttpSchema } from '@/utils/sort'

import { TransformSort } from '../sort/transform-sort.decorator'

type User = { name: string; createdAt: Date }

const transform = (sort?: Record<string, unknown>) => {
  let received: Record<string, unknown> = {}

  class TestRepository {
    @TransformSort<User>({ name: 'name', map: 'fullName' }, { name: 'createdAt' })
    find(input: { sort?: unknown }) {
      received = input.sort as Record<string, unknown>
    }
  }

  new TestRepository().find({ sort } as never)

  return received
}

describe(TransformSort.name, () => {
  test('when there is no sort, should return an empty sort', () => {
    expect(transform()).toEqual({})
  })

  test('when the field has a map, should use the mapped name', () => {
    expect(transform({ name: SortEnum.asc })).toEqual({ fullName: SortEnum.asc })
  })

  test('when the field has no map, should keep its name', () => {
    expect(transform({ createdAt: SortEnum.desc })).toEqual({ createdAt: SortEnum.desc })
  })

  test('when there are multiple fields, should preserve the order sent by the user', () => {
    const sort = transform({ createdAt: SortEnum.desc, name: SortEnum.asc })

    expect(Object.keys(sort)).toEqual(['createdAt', 'fullName'])
  })

  test('when a field has no direction, should ignore it', () => {
    expect(transform({ name: undefined })).toEqual({})
  })

  test('when the field is not allowed, should throw', () => {
    expect(() => transform({ email: SortEnum.asc })).toThrow(ApiBadRequestException)
  })

  test('when there are multiple fields, should preserve their order', () => {
    const sort = SortHttpSchema.parse('name:asc,createdAt:desc')

    expect(Object.keys(sort)).toEqual(['name', 'createdAt'])
  })

  test('when one of the fields is invalid, should throw', () => {
    expect(() => SortHttpSchema.parse('name:asc,createdAt')).toThrow()
  })
})
