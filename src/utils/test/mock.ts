/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/mock.md
 */
import { faker } from '@faker-js/faker'
import type { Provider } from '@nestjs/common'
import type { DeepMockProxy } from 'jest-mock-extended'
import { mockDeep } from 'jest-mock-extended'
import type * as PinoHttp from 'pino-http'

import { RoleEnum } from '@/core/role/entity/role'
import type { AppHttpLogger, ILoggerAdapter } from '@/infra/logger'
import type { ISecretsAdapter } from '@/infra/secrets'
import { EnvEnum } from '@/infra/secrets/types'

import type { BaseException } from '../exception'
import type { ApiTracingInput, TracingType, UserRequest } from '../request'
import type { AnyType } from '../types'
import { TestEnd2EndUtils } from './e2e'
import type { MethodKeys, MockAnyFunction } from './utils'

export class MockUtils {
  static faker: typeof faker = faker

  static fn<T = void>(): jest.Mock<NoInfer<T>> {
    return jest.fn() as jest.Mock<NoInfer<T>>
  }

  static UUID = () => faker.string.uuid()

  static ObjectId = () => faker.string.hexadecimal({ length: 24, casing: 'lower', prefix: '' })

  static Date = () => faker.date.anytime()

  static ISODate = () => this.Date().toISOString()

  static Text = (length: number = 10) => faker.string.alpha({ length })

  static Number = (min: number = 0, max: number = 100) => faker.number.int({ min, max })

  static Boolean = () => faker.datatype.boolean()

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

  /**
   * Creates a deep mock of `T`. Properties given in `input` keep the provided
   * values; everything else is mocked on access.
   *
   * @example
   * const repository = MockUtils.Mock<IUserRepository>()
   */
  static Mock<T>(input?: Partial<T>): DeepMockProxy<T> {
    return mockDeep<T>(input as Partial<T>)
  }

  /**
   * Creates a deep-mocked constructor argument, exposed as the constructor's
   * argument type with top-level `readonly` removed so real dependencies and
   * mocks can both be assigned.
   *
   * Project convention: constructors receive a single typed object.
   * Any additional constructor parameter is ignored.
   *
   * The class is only used for type inference; it is never instantiated.
   *
   * @example
   * const args = MockUtils.MockArgs(CreateUserUsecase)
   * const usecase = new CreateUserUsecase(args)
   */
  static MockArgs<C extends Constructor>(_ctor: C): TestMutable<ConstructorArgs<C>> {
    return this.Mock<TestMutable<ConstructorArgs<C>>>()
  }

  static Array = <T>(length: number, factory: () => T): T[] => Array.from({ length }, factory)

  static Tracing = (): ApiTracingInput => {
    const tracing = this.Mock<TracingType>()
    return {
      tracing,
      user: this.User()
    }
  }

  static User = (moock?: Partial<UserRequest>): UserRequest => {
    const user: UserRequest = {
      email: faker.internet.email(),
      name: faker.person.fullName(),
      id: this.UUID(),
      sid: TestEnd2EndUtils.SESSION_ID,
      roles: Object.values(RoleEnum),
      ...moock
    }
    return user
  }

  static Infra = {
    Logger: (input?: Partial<ILoggerAdapter>): DeepMockProxy<ILoggerAdapter> => {
      return MockUtils.Mock<ILoggerAdapter>({
        logger: MockPinoHttp(),
        ...input
      })
    },

    Secret: (input?: Partial<ISecretsAdapter>): DeepMockProxy<ISecretsAdapter> => {
      return MockUtils.Mock<ISecretsAdapter>({
        ENV: EnvEnum.TEST,
        ...input
      })
    }
  }
}

export const MockPinoHttp = (): AppHttpLogger => {
  const pino: unknown = jest.createMockFromModule<typeof PinoHttp>('pino-http').pinoHttp<AppHttpLogger>
  return pino as AppHttpLogger
}

type Constructor = abstract new (...args: AnyType[]) => unknown

type ConstructorArgs<C extends Constructor> = C extends abstract new (args: infer A, ...rest: unknown[]) => unknown
  ? A
  : never

export type TestMutable<T> = {
  -readonly [K in keyof T]: T[K]
}

type PartialReturn<T> = T extends Promise<infer R> ? Promise<Partial<R>> : Partial<T>
