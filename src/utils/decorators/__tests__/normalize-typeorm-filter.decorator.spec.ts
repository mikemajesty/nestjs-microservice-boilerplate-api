/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { IsNull } from 'typeorm'

import { NormalizeTypeormFilter } from '../filter/typeorm/normalize-typeorm-filter.decorator'

const normalize = (filter?: unknown) => {
  let received: unknown

  class TestRepository {
    @NormalizeTypeormFilter()
    find(where?: unknown) {
      received = where
    }
  }

  new TestRepository().find(filter)

  return received
}

describe(NormalizeTypeormFilter.name, () => {
  test('when the filter is a single object, should add the soft-delete condition without mutating the input', () => {
    const filter = { name: 'active' }

    expect(normalize(filter)).toEqual({ name: 'active', deletedAt: IsNull() })
    expect(filter).toEqual({ name: 'active' })
  })

  test('when the filter has deletedAt, should overwrite it', () => {
    expect(normalize({ deletedAt: new Date() })).toEqual({ deletedAt: IsNull() })
  })

  test('when there is no filter, should apply only the soft-delete condition', () => {
    expect(normalize()).toEqual({ deletedAt: IsNull() })
  })

  test('when the filter is not an object, should not change the argument', () => {
    expect(normalize('123')).toBe('123')
  })

  test('when the filter is an empty list, should keep it empty', () => {
    expect(normalize([])).toEqual([])
  })

  test('when the filter is a list of OR conditions, should add the soft-delete condition to each one without mutating the input', () => {
    let received: Record<string, unknown>[] = []
    const filters = [{ name: 'active' }, { email: 'active@example.com' }]

    class TestRepository {
      @NormalizeTypeormFilter()
      find(where: Record<string, unknown>[]) {
        received = where
      }
    }

    new TestRepository().find(filters)

    expect(received).toHaveLength(2)
    expect(received[0]).toMatchObject({ name: 'active', deletedAt: IsNull() })
    expect(received[1]).toMatchObject({ email: 'active@example.com', deletedAt: IsNull() })
    expect(filters).toEqual([{ name: 'active' }, { email: 'active@example.com' }])
  })

  test('when an argument index is configured, should normalize the filter at that index', () => {
    let received: Record<string, unknown> | undefined

    class TestRepository {
      @NormalizeTypeormFilter(1)
      find(_fields: string[], where?: Record<string, unknown>) {
        received = where
      }
    }

    new TestRepository().find(['name'], { name: 'active' })

    expect(received).toMatchObject({ name: 'active', deletedAt: IsNull() })
  })
})
