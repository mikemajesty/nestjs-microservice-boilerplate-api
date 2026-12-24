/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/repository.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import { ApiBadRequestException } from '@/utils/exception'
import { TestUtils } from '@/utils/test'

import { ApiDatabaseException, WithDatabaseErrorContext } from '../utils'

describe(WithDatabaseErrorContext.name, () => {
  test('when the method throws an unknown error, should convert it to a database exception with context and cause', async () => {
    const cause = TestUtils.thirdPartyError('connection failed')

    @WithDatabaseErrorContext
    class TestRepository {
      async find(): Promise<never> {
        throw cause
      }
    }

    await TestUtils.rejectsToMatchObject<ApiDatabaseException>(new TestRepository().find(), {
      name: ApiDatabaseException.name,
      message: cause.message,
      operation: 'TestRepository.find',
      cause
    })
  })

  test('when the method throws an application exception, should keep it and add the method context', async () => {
    const exception = new ApiBadRequestException({ message: 'invalid query' })

    @WithDatabaseErrorContext
    class TestRepository {
      async find(): Promise<never> {
        throw exception
      }
    }

    await expect(new TestRepository().find()).rejects.toBe(exception)
    expect(exception.operation).toBe('TestRepository.find')
  })
})
