/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/middlewares/request-timeout.interceptor.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */

import type { CallHandler, ExecutionContext } from '@nestjs/common'
import type { Reflector } from '@nestjs/core'
import { EMPTY, firstValueFrom, Observable } from 'rxjs'

import { ApiBadGatewayException, ApiTimeoutException } from '@/utils/exception'
import { Deadline } from '@/utils/request/deadline'
import { TimeoutBudget } from '@/utils/request/timeout-budget'
import { TestUtils } from '@/utils/test/utils'
import type { DeepPartial } from '@/utils/types'

import { RequestTimeoutInterceptor } from '../request-timeout.interceptor'

const createExecutionContext = (deadlineHeader?: string) =>
  ({
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({ headers: { 'x-request-deadline': deadlineHeader } })
    })
  }) as DeepPartial<ExecutionContext> as ExecutionContext

describe(RequestTimeoutInterceptor.name, () => {
  const now = 1_000_000
  const reflector = {} as Reflector
  let activeDeadline: number | undefined
  const handler: CallHandler = {
    handle: () =>
      new Observable<void>((subscriber) => {
        activeDeadline = Deadline.getCurrent()?.expiresAt
        subscriber.next()
        subscriber.complete()
      })
  }
  let interceptor: RequestTimeoutInterceptor

  beforeEach(() => {
    reflector.getAllAndOverride = TestUtils.mockReturnValue<number | undefined>(undefined)
    TestUtils.spyOn(Date, 'now').mockReturnValue(now)
    interceptor = new RequestTimeoutInterceptor(reflector)
    activeDeadline = undefined
  })

  afterEach(() => {
    TestUtils.restoreMocks()
  })

  test('when the upstream deadline is shorter than the route timeout, should use the upstream deadline', async () => {
    reflector.getAllAndOverride = TestUtils.mockReturnValue<number | undefined>(5000)

    await firstValueFrom(interceptor.intercept(createExecutionContext(String(now + 1000)), handler))

    expect(activeDeadline).toBe(now + 1000)
  })

  test('when the upstream deadline is longer than the route timeout, should keep the route timeout', async () => {
    reflector.getAllAndOverride = TestUtils.mockReturnValue<number | undefined>(5000)

    await firstValueFrom(interceptor.intercept(createExecutionContext(String(now + 10_000)), handler))

    expect(activeDeadline).toBe(now + 5000)
  })

  test('when no route timeout is defined, should use the default request timeout', async () => {
    await firstValueFrom(interceptor.intercept(createExecutionContext(), handler))

    expect(activeDeadline).toBe(now + TimeoutBudget.HTTP_REQUEST_TIMEOUT_MS)
  })

  test('when the deadline header is malformed, should expect an error', () => {
    expect(() => interceptor.intercept(createExecutionContext('not-a-timestamp'), handler)).toThrow(
      ApiBadGatewayException
    )
  })

  test('when the deadline already expired, should expect an error before running the handler', () => {
    const handle = TestUtils.mockReturnValue<Observable<unknown>>(EMPTY)

    expect(() => interceptor.intercept(createExecutionContext(String(now)), { handle })).toThrow(ApiTimeoutException)
    expect(handle).not.toHaveBeenCalled()
  })
})
