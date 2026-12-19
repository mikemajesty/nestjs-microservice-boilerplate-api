/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/middlewares/exception-handler.filter.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import type { ArgumentsHost, CallHandler, ExecutionContext } from '@nestjs/common'
import type { Reflector } from '@nestjs/core'
import { SpanStatusCode } from '@opentelemetry/api'
import { firstValueFrom, NEVER, of } from 'rxjs'

import { RequestTimeoutInterceptor } from '@/middlewares/interceptors/request-timeout.interceptor'
import { TracingInterceptor } from '@/middlewares/interceptors/tracing.interceptor'
import type { BaseException } from '@/utils/exception'
import { ApiNotFoundException, ApiTimeoutException } from '@/utils/exception'
import type { AppFastifyRequest } from '@/utils/request'
import { MockInfraUtils } from '@/utils/test'
import { TestUtils } from '@/utils/test/utils'
import type { DeepPartial } from '@/utils/types'

import { ExceptionHandlerFilter } from '../exception-handler.filter'

class CatController {
  getById() {}
}

const createRequest = () =>
  ({
    id: 'trace-id',
    method: 'GET',
    url: '/api/v1/cats/1',
    headers: {},
    raw: {}
  }) as DeepPartial<AppFastifyRequest> as AppFastifyRequest

const createExecutionContext = (request: AppFastifyRequest) =>
  ({
    getClass: () => CatController,
    getHandler: () => CatController.prototype.getById,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ statusCode: 200 })
    })
  }) as DeepPartial<ExecutionContext> as ExecutionContext

const createHost = (request: AppFastifyRequest) =>
  ({
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ code: TestUtils.mock(), send: TestUtils.mock(), raw: {} })
    })
  }) as DeepPartial<ArgumentsHost> as ArgumentsHost

const spanOf = (request: AppFastifyRequest) => {
  if (!request.tracing) return TestUtils.fail('expected the request to have tracing')
  return request.tracing.span
}

const runThroughInterceptors = (request: AppFastifyRequest, routeTimeoutMs: number, handler: CallHandler) => {
  const reflector = {
    getAllAndOverride: TestUtils.mockReturnValue<number>(routeTimeoutMs)
  } as DeepPartial<Reflector> as Reflector
  const context = createExecutionContext(request)
  const tracing = new TracingInterceptor()

  return firstValueFrom(
    new RequestTimeoutInterceptor(reflector).intercept(context, { handle: () => tracing.intercept(context, handler) })
  )
}

describe(ExceptionHandlerFilter.name, () => {
  const logger = MockInfraUtils.Logger()
  const filter = new ExceptionHandlerFilter(logger)

  afterEach(() => {
    TestUtils.restoreMocks()
  })

  describe('tracing', () => {
    test('when the handler exceeds the route timeout, should end the span with status 408', async () => {
      const request = createRequest()

      const error = await runThroughInterceptors(request, 20, { handle: () => NEVER }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ApiTimeoutException)

      const end = TestUtils.spyOn(spanOf(request), 'end')
      const setStatus = TestUtils.spyOn(spanOf(request), 'setStatus')
      const setAttribute = TestUtils.spyOn(spanOf(request), 'setAttribute')

      filter.catch(error as BaseException, createHost(request))

      expect(setAttribute).toHaveBeenCalledWith('http.status_code', ApiTimeoutException.STATUS)
      expect(setStatus).toHaveBeenCalledWith(expect.objectContaining({ code: SpanStatusCode.ERROR }))
      expect(end).toHaveBeenCalledTimes(1)
    })

    test('when the span was already ended on success, should not end it again', async () => {
      const request = createRequest()
      await runThroughInterceptors(request, 1000, { handle: () => of('ok') })
      const end = TestUtils.spyOn(spanOf(request), 'end')

      filter.catch(new ApiNotFoundException({ message: 'late error' }), createHost(request))

      expect(end).not.toHaveBeenCalled()
    })

    test('when the request has no tracing, should still send the error response', () => {
      const request = createRequest()
      const host = createHost(request)

      expect(() => filter.catch(new ApiNotFoundException({ message: 'cat not found' }), host)).not.toThrow()
    })
  })
})
