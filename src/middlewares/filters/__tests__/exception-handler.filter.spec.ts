/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/middlewares/exception-handler.filter.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { type ArgumentsHost, type CallHandler, type ExecutionContext,HttpException } from '@nestjs/common'
import type { Reflector } from '@nestjs/core'
import { SpanStatusCode } from '@opentelemetry/api'
import { AxiosError } from 'axios'
import type { FastifyReply } from 'fastify'
import { firstValueFrom, NEVER, of } from 'rxjs'

import { RequestTimeoutInterceptor } from '@/middlewares/interceptors/request-timeout.interceptor'
import { TracingInterceptor } from '@/middlewares/interceptors/tracing.interceptor'
import type { BaseException } from '@/utils/exception'
import { ApiNotFoundException, ApiTimeoutException } from '@/utils/exception'
import type { AppFastifyRequest } from '@/utils/request'
import { Schema } from '@/utils/schema'
import type { TestMutable } from '@/utils/test';
import { MockInfraUtils, MockUtils } from '@/utils/test'
import { TestUtils } from '@/utils/test/utils'
import type { DeepPartial } from '@/utils/types'

import { ExceptionHandlerFilter } from '../exception-handler.filter'

class CatController {
  getById() {}
}

const createRequest = (): AppFastifyRequest => {
  const request = MockUtils.Mock<TestMutable<AppFastifyRequest>>()
  request.id = 'trace-id'
  request.method = `GET`
  request.url = '/api/v1/cats/1'
  request.headers = {}

  return request
}

const createExecutionContext = (request: AppFastifyRequest) => {
  const context = MockUtils.Mock<ExecutionContext>()

  context.switchToHttp.mockReturnValue({
    getRequest: <T = AppFastifyRequest>() => request as T,
    getResponse: <T = FastifyReply>() => ({ statusCode: 200 }) as T,
    getNext: <T = Function>() => MockUtils.Mock() as T
  })

  context.getClass.mockReturnValue(CatController)
  context.getHandler.mockReturnValue(CatController.prototype.getById)
  return context
}

const createHost = (request: AppFastifyRequest) => {
  const host = MockUtils.Mock<ArgumentsHost>()

  host.switchToHttp.mockReturnValue({
    getRequest: <T = AppFastifyRequest>() => request as T,
    getResponse: <T = FastifyReply>() =>
      ({
        code: MockUtils.fn(),
        send: MockUtils.fn(),
        raw: {}
      }) as T,
    getNext: <T = Function>() => MockUtils.Mock() as T
  })

  return host
}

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

const runFilter = (exception: unknown) => {
  const send = MockUtils.fn()
  const code = MockUtils.fn()
  const loggerService = MockInfraUtils.Logger()

  const host = MockUtils.Mock<ArgumentsHost>()

  host.switchToHttp.mockReturnValue({
    getRequest: <T = AppFastifyRequest>() => createRequest() as T,
    getResponse: <T = FastifyReply>() => ({ code, send, raw: {} }) as T,
    getNext: <T = Function>() => MockUtils.Mock() as T
  })

  new ExceptionHandlerFilter(loggerService).catch(exception as BaseException, host)

  return {
    code,
    send,
    loggerService,
    body: send.mock.calls[0][0]
  }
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

  describe('error response', () => {
    const run = (exception: unknown) => {
      const send = MockUtils.fn()
      const code = MockUtils.fn()
      const loggerService = MockInfraUtils.Logger()
      const host = MockUtils.Mock<ArgumentsHost>()

      host.switchToHttp.mockReturnValue({
        getRequest: <T = AppFastifyRequest>() => createRequest() as T,
        getResponse: <T = FastifyReply>() => ({ code, send, raw: {} }) as T,
        getNext: <T = Function>() => MockUtils.Mock() as T
      })

      new ExceptionHandlerFilter(loggerService).catch(exception as BaseException, host)

      return { code, send, loggerService, body: send.mock.calls[0][0] }
    }

    test('when an api exception is caught, should send its status and path and log it', () => {
      const exception = new ApiNotFoundException({ message: 'cat not found' })

      const { code, body, loggerService } = run(exception)

      expect(code).toHaveBeenCalledWith(ApiNotFoundException.STATUS)
      expect(body.error).toEqual(
        expect.objectContaining({ status: ApiNotFoundException.STATUS, path: '/api/v1/cats/1' })
      )
      expect(loggerService.error).toHaveBeenCalledWith(exception)
    })

    test('when a zod error has a nested field, should answer 400 with the field path', () => {
      const { error } = Schema.object({ cat: Schema.object({ name: Schema.string() }) }).safeParse({ cat: {} })

      const { body } = run(error)

      expect(body.error.status).toBe(400)
      expect(body.error.message[0]).toContain('cat.name:')
    })

    test('when a zod error is inside an array, should report the position and property', () => {
      const { error } = Schema.object({ cats: Schema.array(Schema.object({ name: Schema.string() })) }).safeParse({
        cats: [{ name: 'a' }, {}]
      })

      const { body } = run(error)

      expect(body.error.message[0]).toContain('array position: 1, property: cats.name')
    })

    test('when a plain error is thrown, should answer 500 without exposing its message', () => {
      const { body } = run(TestUtils.thirdPartyError('secret connection string'))

      expect(body.error.status).toBe(500)
      expect(JSON.stringify(body)).not.toContain('secret connection string')
    })

    test('when an error has a status without a default message, should still send a response', () => {
      const exception = new HttpException('teapot', 418)

      const { body } = run(exception)

      expect(body.error.status).toBe(418)
      expect(body.error.message).toEqual(['teapot'])
    })
  })

  describe('axios error', () => {
    const createAxiosError = (data?: unknown): AxiosError => {
      const exception = new AxiosError('External API failed')

      Object.assign(exception, {
        status: 599,
        response: data === undefined ? undefined : { data }
      })

      return exception
    }

    test('when the response data is a string, should return it as the error message', () => {
      const { body } = runFilter(createAxiosError('External service unavailable'))

      expect(body.error.message).toEqual(['External service unavailable'])
    })

    test('when the response data has a message string, should return it', () => {
      const { body } = runFilter(createAxiosError({ message: 'Invalid external request' }))

      expect(body.error.message).toEqual(['Invalid external request'])
    })

    test('when the response data has an array of messages, should preserve them', () => {
      const messages = ['Invalid name', 'Invalid age']

      const { body } = runFilter(createAxiosError({ message: messages }))

      expect(body.error.message).toEqual(messages)
    })

    test('when the response has no data, should return the exception message', () => {
      const { body } = runFilter(createAxiosError())

      expect(body.error.message).toEqual(['External API failed'])
    })
  })
})
