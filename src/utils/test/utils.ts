/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/utils.md
 */
import { AssertionError } from 'node:assert'

import type { Provider } from '@nestjs/common'

import type { BaseException } from '@/utils/exception'
import { ApiBadRequestException } from '@/utils/exception'
import { Schema, type ZodExceptionIssue } from '@/utils/schema'

import { ObjectUtils } from '../object'
import type { AnyType, DeepPartial } from '../types'

export class TestUtils {
  static expectToHaveBeenCalledWith<F extends MockAnyFunction>(mock: F, ...expected: PartialArgs<Parameters<F>>): void {
    expect(mock).toHaveBeenCalledWith(...expected.map(deepContaining))
  }

  static toMatchObject = <T>(actual: NoInfer<T>, expected: Partial<NoInfer<T>>): void => {
    expect(actual).toMatchObject(expected)
  }

  static rejectsToMatchObject = <T>(actual: Promise<NoInfer<T>>, expected: Partial<NoInfer<T>>): Promise<void> => {
    return expect(actual).rejects.toMatchObject(expected)
  }

  static objectContaining = <T extends object>(expected: Partial<NoInfer<T>>): T =>
    expect.objectContaining(expected) as T

  static getMockCalls<T, K extends MethodKeys<T>>(mock: T, method: K) {
    return new MockCalls<Extract<T[K], MockAnyFunction>>(
      (mock[method] as jest.MockedFunction<Extract<T[K], MockAnyFunction>>).mock.calls as Parameters<
        Extract<T[K], MockAnyFunction>
      >[]
    )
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

  static mockResolvedValue<T = void>(mock?: Partial<Awaited<T>> | null): jest.Mock<Promise<NoInfer<Awaited<T>>>> {
    return jest.fn().mockResolvedValue(mock)
  }

  static mockResolvedValueOnce<T = void>(mock?: Partial<Awaited<T>> | null): jest.Mock<Promise<NoInfer<Awaited<T>>>> {
    return jest.fn().mockResolvedValueOnce(mock)
  }

  static mockRejectedValue<T = never>(mock: BaseException | Error): jest.Mock<Promise<NoInfer<T>>> {
    return jest.fn().mockRejectedValue(mock)
  }

  static mockRejectedValueOnce<T = never>(mock: BaseException | Error): jest.Mock<Promise<NoInfer<T>>> {
    return jest.fn().mockRejectedValueOnce(mock)
  }

  static mockReturnValue<T = void>(mock?: Partial<T> | null): jest.Mock<NoInfer<T>> {
    return jest.fn().mockReturnValue(mock)
  }

  static mockImplementation<R = void, A extends unknown[] = []>(mock?: (...args: A) => R): jest.Mock<R, A> {
    return jest.fn(mock)
  }

  static mockResolvedImplementation<R = void, A extends unknown[] = []>(
    mock?: (...args: A) => R | Promise<R>
  ): jest.Mock<Promise<R>, A> {
    return jest.fn(async (...args: A) => (await mock?.(...args)) as R)
  }

  static spyOn<T extends object, K extends MethodKeys<T>>(
    object: T,
    method: K
  ): jest.SpyInstance<
    PartialReturn<ReturnType<Extract<Required<T>[K], MockAnyFunction>>>,
    Parameters<Extract<Required<T>[K], MockAnyFunction>>
  > {
    return jest.spyOn(object, method as never) as never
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
  if (error instanceof Schema.ZodError) return error.issues
  if (!(error instanceof ApiBadRequestException)) return undefined

  const details = error.metadata?.details
  return isZodExceptionIssues(details) ? details : undefined
}

type ZodExceptionAssertionIssue = {
  message: string
  path: ZodExceptionIssue['path'][number] | undefined
}

type PartialArgs<A extends unknown[]> = { [K in keyof A]: DeepPartial<A[K]> }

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
    if (!this.calls.length) throw new Error('Mock was never called')
    return this.order(this.calls.length)
  }

  count() {
    return this.calls.length
  }

  all() {
    return this.calls
  }
}

const deepContaining = (value: unknown): unknown => {
  if (!ObjectUtils.isPlainObject(value)) return value

  return expect.objectContaining(
    Object.fromEntries(Object.entries(value as object).map(([key, item]) => [key, deepContaining(item)]))
  )
}

type MockCall<T extends (...args: AnyType[]) => AnyType> = Parameters<T>

type MockAnyFunction = (...args: AnyType[]) => AnyType

type MethodKeys<T> = {
  [K in keyof T]-?: NonNullable<T[K]> extends MockAnyFunction ? K : never
}[keyof T]

type PartialReturn<T> = T extends Promise<infer R> ? Promise<Partial<R>> : Partial<T>
