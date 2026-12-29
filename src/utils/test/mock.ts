/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/mock.md
 */
import { faker } from '@faker-js/faker'
import type { DeepMockProxy } from 'jest-mock-extended'
import { mockDeep } from 'jest-mock-extended'
import type * as PinoHttp from 'pino-http'

import type { AppHttpLogger, ILoggerAdapter } from '@/infra/logger'
import type { ISecretsAdapter } from '@/infra/secrets'
import { EnvEnum } from '@/infra/secrets/types'

import type { ApiTracingInput, TracingType, UserRequest } from '../request'
import type { AnyType } from '../types'

export class MockUtils {
  static faker: typeof faker = faker

  static fn<T = void>(): jest.Mock<NoInfer<T>> {
    return jest.fn()
  }

  static UUID = () => faker.string.uuid()

  static ObjectId = () => faker.string.hexadecimal({ length: 24, casing: 'lower', prefix: '' })

  static Date = () => faker.date.anytime()

  static ISODate = () => this.Date().toISOString()

  static Text = (length: number = 10) => faker.string.alpha({ length })

  static Number = (min: number = 0, max: number = 100) => faker.number.int({ min, max })

  static Boolean = () => faker.datatype.boolean()

  static Mock<T>(input?: Partial<T>): DeepMockProxy<T> {
    return mockDeep<T>(input as Partial<T>)
  }

  static MockArgs<C extends Constructor>(_ctor: C): DeepMockProxy<TestMutable<ConstructorArgs<C>>> {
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

  static User = (): UserRequest => {
    const user: UserRequest = { email: 'test', name: 'test', id: this.UUID(), sid: this.UUID() }
    return user
  }
}

export const MockPinoHttp = (): AppHttpLogger => {
  const pino: unknown = jest.createMockFromModule<typeof PinoHttp>('pino-http').pinoHttp<AppHttpLogger>
  return pino as AppHttpLogger
}

export class MockInfraUtils {
  static Logger = (input?: Partial<ILoggerAdapter>): DeepMockProxy<ILoggerAdapter> => {
    return MockUtils.Mock<ILoggerAdapter>({
      logger: MockPinoHttp(),
      ...input
    })
  }

  static Secret = (input?: Partial<ISecretsAdapter>): DeepMockProxy<ISecretsAdapter> => {
    return MockUtils.Mock<ISecretsAdapter>({
      ENV: EnvEnum.TEST,
      ...input
    })
  }
}

type Constructor = abstract new (...args: AnyType[]) => unknown

type ConstructorArgs<C extends Constructor> = C extends abstract new (args: infer A, ...rest: unknown[]) => unknown
  ? A
  : never

export type TestMutable<T> = {
  -readonly [K in keyof T]: T[K]
}
