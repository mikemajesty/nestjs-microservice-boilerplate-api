/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/mock.md
 */
import { faker } from '@faker-js/faker'
import type { SpanStatus } from '@opentelemetry/api'
import type { DeepMockProxy } from 'jest-mock-extended'
import { mockDeep } from 'jest-mock-extended'
import type * as PinoHttp from 'pino-http'

import type { ICacheAdapter } from '@/infra/cache'
import type { ICacheAsideAdapter } from '@/infra/cache/aside'
import type { IDatabaseAdapter } from '@/infra/database'
import type { IDistributedLockAdapter } from '@/infra/distributed-lock'
import type { IEmailAdapter } from '@/infra/email'
import type { IHttpAdapter, IHttpBuilder } from '@/infra/http'
import type { IIdempotencyAdapter, IIdempotencyTransactionalAdapter } from '@/infra/idempotency/adapter'
import type { AppHttpLogger, ILoggerAdapter } from '@/infra/logger'
import type { IRepository } from '@/infra/repository'
import type { ISecretsAdapter } from '@/infra/secrets'
import { EnvEnum } from '@/infra/secrets/types'

import type { IEntity } from '../domain'
import type { ApiTracingInput, TracingType, UserRequest } from '../request'

export class MockUtils {
  static faker: typeof faker = faker

  static UUID = () => faker.string.uuid()

  static ObjectId = () => faker.string.hexadecimal({ length: 24, casing: 'lower', prefix: '' })

  static Date = () => faker.date.future()

  static ISODate = () => faker.date.past().toISOString()

  static Text = (length: number = 10) => faker.lorem.words(length)

  static Number = (min: number = 0, max: number = 100) => faker.number.int({ min, max })

  static Boolean = () => faker.datatype.boolean()

  static Mock<T>(input?: Partial<T>): DeepMockProxy<T> {
    return mockDeep<T>(input as Partial<T>)
  }

  static MockArgs<C extends Constructor>(_ctor: C): DeepMockProxy<ConstructorArgs<C>> {
    return this.Mock<ConstructorArgs<C>>()
  }

  static Array = <T>(length: number, factory: () => T): T[] => Array.from({ length }, factory)

  static Tracing = (): ApiTracingInput => {
    return {
      tracing: {
        logEvent(key: string, value: unknown) {
          return key + value
        },
        setStatus(event: SpanStatus) {
          return event
        },
        addAttribute(key, value) {
          return key + value
        },
        finish() {
          return true
        }
      } as Partial<TracingType> as TracingType,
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

  static Repository = <R extends IRepository<IEntity>>(input?: Partial<R>): DeepMockProxy<R> => {
    return MockUtils.Mock<R>(input)
  }

  static Secret = (input?: Partial<ISecretsAdapter>): DeepMockProxy<ISecretsAdapter> => {
    return MockUtils.Mock<ISecretsAdapter>({
      ENV: EnvEnum.TEST,
      ...input
    })
  }

  static Idempotency = <I extends IIdempotencyAdapter | IIdempotencyTransactionalAdapter>(
    input?: Partial<I>
  ): DeepMockProxy<I> => {
    return MockUtils.Mock<I>(input)
  }

  static Http = (input?: Partial<IHttpAdapter>): DeepMockProxy<IHttpAdapter> => {
    return MockUtils.Mock<IHttpAdapter>({
      request: () => MockUtils.Mock<IHttpBuilder<unknown>>(),
      ...input
    })
  }

  static DistributedLock = (input?: Partial<IDistributedLockAdapter>): DeepMockProxy<IDistributedLockAdapter> => {
    return MockUtils.Mock<IDistributedLockAdapter>(input)
  }

  static Email = (input?: Partial<IEmailAdapter>): DeepMockProxy<IEmailAdapter> => {
    return MockUtils.Mock<IEmailAdapter>(input)
  }

  static Database = (input?: Partial<IDatabaseAdapter>): DeepMockProxy<IDatabaseAdapter> => {
    return MockUtils.Mock<IDatabaseAdapter>(input)
  }

  static Cache = (input?: Partial<ICacheAdapter>): DeepMockProxy<ICacheAdapter> => {
    return MockUtils.Mock<ICacheAdapter>(input)
  }

  static CacheAside = (input?: Partial<ICacheAsideAdapter>): DeepMockProxy<ICacheAsideAdapter> => {
    return MockUtils.Mock<ICacheAsideAdapter>(input)
  }
}

type Constructor = abstract new (...args: unknown[]) => unknown

type ConstructorArgs<C extends Constructor> = C extends abstract new (args: infer A, ...rest: unknown[]) => unknown
  ? A
  : never
