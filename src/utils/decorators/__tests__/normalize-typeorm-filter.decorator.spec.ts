/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { IsNull } from 'typeorm'

import { NormalizeTypeOrmFilter } from '../filter/typeorm/normalize-typeorm-filter.decorator'

describe(NormalizeTypeOrmFilter.name, () => {
  test('when the filter is a list of OR conditions, should add the soft-delete condition to each one without mutating the input', () => {
    let received: Record<string, unknown>[] = []
    const filters = [{ name: 'active' }, { email: 'active@example.com' }]

    class TestRepository {
      @NormalizeTypeOrmFilter()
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
      @NormalizeTypeOrmFilter(1)
      find(_fields: string[], where?: Record<string, unknown>) {
        received = where
      }
    }

    new TestRepository().find(['name'], { name: 'active' })

    expect(received).toMatchObject({ name: 'active', deletedAt: IsNull() })
  })
})
