/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/utils.md
 */
import { AssertionError } from 'node:assert'

import { ApiBadRequestException, BaseException } from '@/utils/exception'
import type { ZodExceptionIssue } from '@/utils/schema'
import { ZodException } from '@/utils/schema'
import { Provider } from '@nestjs/common'
import { AnyType } from '../types'

const isZodExceptionIssue = (value: unknown): value is ZodExceptionIssue => {
  return (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    typeof value.message === 'string' &&
    'path' in value &&
    Array.isArray(value.path)
  )
}

const isZodExceptionIssues = (value: unknown): value is ZodExceptionIssue[] => {
  return Array.isArray(value) && value.length > 0 && value.every(isZodExceptionIssue)
}

const getZodIssues = (error: unknown): ZodExceptionIssue[] | undefined => {
  if (error instanceof ZodException) return error.issues
  if (!(error instanceof ApiBadRequestException)) return undefined

  const details = error.parameters?.details
  return isZodExceptionIssues(details) ? details : undefined
}

type ZodExceptionAssertionIssue = {
  message: string
  path: ZodExceptionIssue['path'][number] | undefined
}

export class TestUtils {
  static getMockCalls<T>(mock: T) {
    return <K extends MethodKeys<T>>(method: K) =>
      new MockCalls<Extract<T[K], MockAnyFunction>>(
        (mock[method] as jest.MockedFunction<Extract<T[K], MockAnyFunction>>).mock.calls as Parameters<
          Extract<T[K], MockAnyFunction>
        >[]
      )
  }

  static mock<T = unknown>(): jest.Mock<NoInfer<T>> | jest.Mock<NoInfer<T>> {
    return jest.fn()
  }

  static mockProvider<T>(
    provide: abstract new (...args: never[]) => T,
    mock: jest.Mocked<Partial<T>> = {} as jest.Mocked<Partial<T>>
  ): Provider {
    return {
      provide,
      useValue: mock as jest.Mocked<Partial<T>> as T
    }
  }

  static mockResolvedValue<T = void>(mock?: Partial<NoInfer<Partial<T>>> | null): jest.Mock<Promise<NoInfer<T>>> {
    return jest.fn().mockResolvedValue(mock as NoInfer<Partial<T>>)
  }

  static mockResolvedValueOnce<T = void>(mock?: Partial<NoInfer<Partial<T>>> | null): jest.Mock<Promise<NoInfer<T>>> {
    return jest.fn().mockResolvedValueOnce(mock as NoInfer<Partial<T>>)
  }

  static mockRejectedValue<T = never>(mock: BaseException | Error): jest.Mock<NoInfer<T>> {
    return jest.fn().mockRejectedValue(mock)
  }

  static mockRejectedValueOnce<T = never>(mock: BaseException | Error): jest.Mock<Promise<NoInfer<T>>> {
    return jest.fn().mockRejectedValueOnce(mock)
  }

  static mockReturnValue<T = void>(mock?: Partial<NoInfer<Partial<T>>> | null): jest.Mock<NoInfer<T>> {
    return jest.fn().mockReturnValue(mock as NoInfer<Partial<T>> | null)
  }

  static mockImplementation<R = void, A extends unknown[] = []>(mock?: (...args: A) => R): jest.Mock<R, A> {
    return jest.fn(mock)
  }

  static mockResolvedImplementation<R = void, A extends unknown[] = []>(
    mock?: (...args: A) => R | Promise<R>
  ): jest.Mock<Promise<R>, A> {
    return jest.fn(async (...args: A) => (await mock?.(...args)) as R)
  }

  static spyOn<T extends object, K extends keyof T>(object: T, method: K): jest.SpyInstance {
    return jest.spyOn(object, method as never)
  }

  static clearMocks(): void {
    jest.clearAllMocks()
  }

  static assertionError(message: string): AssertionError {
    return new AssertionError({ message })
  }

  /**
   * An error the application did not create, like one thrown by a driver or library: a plain `Error`,
   * not a `BaseException`. Use it to test code that must map foreign errors into application exceptions.
   */
  static thirdPartyError(message: string): Error {
    return new Error(message)
  }

  static fail(message: string): never {
    throw TestUtils.assertionError(message)
  }

  static restoreMocks(): void {
    jest.restoreAllMocks()
  }

  static expectZodError = async (
    callback: () => unknown,
    expected: (issues: ZodExceptionAssertionIssue[]) => void
  ): Promise<void> => {
    try {
      await callback()
    } catch (error) {
      const zodIssues = getZodIssues(error)
      if (!zodIssues) throw error

      expected(zodIssues.map(({ message, path }) => ({ message, path: path[0] })))
      return
    }

    TestUtils.fail('Expected callback to throw a ZodException')
  }

  static nameOf<T>(name: keyof T) {
    return name
  }
}

type MaybePromise<T> = T | Promise<T>

type MockCall<T extends (...args: AnyType[]) => AnyType> = Parameters<T>

type MockAnyFunction = (...args: AnyType[]) => AnyType

type MethodKeys<T> = {
  [K in keyof T]-?: NonNullable<T[K]> extends MockAnyFunction ? K : never
}[keyof T]

export class MockCallAssertions<T extends (...args: AnyType[]) => AnyType> {
  constructor(private readonly calls: MockCall<T>[]) {}

  order(index: number): this {
    this.currentCall = this.calls[index]
    return this
  }

  private currentCall?: MockCall<T>

  params<K extends keyof MockCall<T>>(index: K): MockCall<T>[K] {
    return this.currentCall?.[index] as MockCall<T>[K]
  }
}

class MockCalls<T extends MockAnyFunction> {
  constructor(private readonly calls: Parameters<T>[]) {}

  order(index = 1) {
    const call = this.calls[index - 1]

    if (!call) throw new Error(`Call #${index} not found`)

    return {
      params: <K extends keyof Parameters<T>>(param: K): Parameters<T>[K] => call[param]
    }
  }

  first() {
    return this.order(1)
  }

  last() {
    return this.order(this.calls.length)
  }

  count() {
    return this.calls.length
  }

  all() {
    return this.calls
  }
}
