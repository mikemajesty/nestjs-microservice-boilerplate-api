/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/logger.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import { RequestContextStore } from '@/utils/request/context'
import { MockPinoHttp, MockUtils } from '@/utils/test'
import { TestUtils } from '@/utils/test/utils'

import type { ILoggerAdapter } from '../adapter'
import { LoggerService } from '../service'

describe(LoggerService.name, () => {
  test('when requests log concurrently, should keep each correlation ID isolated', async () => {
    const logger: ILoggerAdapter = new LoggerService()
    logger.logger = MockPinoHttp()

    logger.info = MockUtils.mockReturnValue()
    await Promise.all(
      ['correlation-a', 'correlation-b'].map((correlationId) =>
        RequestContextStore.runWithCorrelationId(correlationId, async () => {
          await new Promise((resolve) => setTimeout(resolve, correlationId === 'correlation-a' ? 10 : 0))
          logger.info({ message: correlationId })
        })
      )
    )

    expect(logger.info).toHaveBeenCalledTimes(2)

    const infoParams = TestUtils.getMockCalls(logger, `info`).all().flat()
    expect(infoParams.map((i) => i)).toEqual([{ message: 'correlation-b' }, { message: 'correlation-a' }])
  })
})
