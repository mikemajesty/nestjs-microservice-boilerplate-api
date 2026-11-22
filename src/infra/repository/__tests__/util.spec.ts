/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/repository.md
 */

import { ApiBadRequestException } from '@/utils/exception'
import { TestUtils } from '@/utils/test'

import { ApiDatabaseException, WithDatabaseErrorContext } from '../utils'

describe(WithDatabaseErrorContext.name, () => {
  it('should map unknown errors to database exceptions with method context and original cause', async () => {
    const cause = TestUtils.thirdPartyError('connection failed')

    class TestRepository {
      @WithDatabaseErrorContext
      async find(): Promise<never> {
        throw cause
      }
    }

    await expect(new TestRepository().find()).rejects.toMatchObject({
      name: ApiDatabaseException.name,
      message: cause.message,
      context: 'TestRepository.find',
      cause
    })
  })

  it('should preserve application exceptions and add method context', async () => {
    const exception = new ApiBadRequestException({ message: 'invalid query' })

    class TestRepository {
      @WithDatabaseErrorContext
      async find(): Promise<never> {
        throw exception
      }
    }

    await expect(new TestRepository().find()).rejects.toBe(exception)
    expect(exception.context).toBe('TestRepository.find')
  })
})
