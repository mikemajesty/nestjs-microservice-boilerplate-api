/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/mock.md
 */
import { faker } from '@faker-js/faker'
import type { SpanStatus } from '@opentelemetry/api'
import type * as PinoHttp from 'pino-http'

import type { ICacheAdapter } from '@/infra/cache'
import type { ICacheAsideAdapter } from '@/infra/cache/aside'
import type { IDatabaseAdapter } from '@/infra/database'
import type { IDistributedLockAdapter } from '@/infra/distributed-lock'
import type { EmailSendOutput, IEmailAdapter } from '@/infra/email'
import type { IHttpAdapter, IHttpBuilder } from '@/infra/http'
import type { IIdempotencyAdapter, IIdempotencyTransactionalAdapter } from '@/infra/idempotency/adapter'
import type { AppHttpLogger, ILoggerAdapter } from '@/infra/logger'
import type { IRepository } from '@/infra/repository'
import type { ISecretsAdapter } from '@/infra/secrets'
import { EnvEnum } from '@/infra/secrets/types'

import type { IEntity } from '../domain'
import type { ApiTracingInput, TracingType, UserRequest } from '../request'
import { TestUtils } from './utils'

export class MockUtils {
  static faker: typeof faker = faker

  static UUID = () => faker.string.uuid()

  static ObjectId = () => faker.string.hexadecimal({ length: 24, casing: 'lower', prefix: '' })

  static Date = () => faker.date.future()

  static ISODate = () => faker.date.past().toISOString()

  static Text = (length: number = 10) => faker.lorem.words(length)

  static Number = (min: number = 0, max: number = 100) => faker.number.int({ min, max })

  static Boolean = () => faker.datatype.boolean()

  static Array<T>(item: T, length: number = 3): T[] {
    return Array.from({ length }, () => item)
  }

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

export type MockPartialInput<T> = Partial<T>

const AssumeComplete = <T>(value: Partial<T>): jest.Mocked<T> => value as jest.Mocked<T>

export const MockPinoHttp = (): AppHttpLogger => {
  return jest.createMockFromModule<typeof PinoHttp>('pino-http').pinoHttp<AppHttpLogger> as unknown as AppHttpLogger
}

export class MockInfraUtils {
  static Logger = (input?: MockPartialInput<ILoggerAdapter>): jest.Mocked<ILoggerAdapter> => {
    const mock: MockPartialInput<ILoggerAdapter> = {
      connect: TestUtils.mockReturnValue(),
      debug: TestUtils.mockReturnValue(),
      error: TestUtils.mockReturnValue(),
      fatal: TestUtils.mockReturnValue(),
      info: TestUtils.mockReturnValue(),
      log: TestUtils.mockReturnValue(),
      logger: MockPinoHttp(),
      setApplication: TestUtils.mockReturnValue(),
      warn: TestUtils.mockReturnValue(),
      ...input
    }

    return AssumeComplete<ILoggerAdapter>(mock)
  }

  static Repository = <R extends IRepository<IEntity>>(input: MockPartialInput<R> = {}): jest.Mocked<R> => {
    const mock = {
      ...input
    }

    return AssumeComplete<R>(mock)
  }

  static Secret = (input?: MockPartialInput<ISecretsAdapter>): jest.Mocked<ISecretsAdapter> => {
    const mock = {
      ...input,
      ENV: EnvEnum.TEST
    } as ISecretsAdapter

    return AssumeComplete<ISecretsAdapter>(mock)
  }

  static Idempotency = <I extends IIdempotencyAdapter | IIdempotencyTransactionalAdapter>(
    input: MockPartialInput<I> = {}
  ): jest.Mocked<I> => {
    const mock = {
      ...input
    }

    return AssumeComplete<I>(mock)
  }

  static Http = (input?: MockPartialInput<IHttpBuilder>): jest.Mocked<IHttpAdapter> => {
    const mock: IHttpAdapter = {
      request: TestUtils.mockReturnValue<IHttpBuilder>(input)
    }

    return AssumeComplete<IHttpAdapter>(mock)
  }

  static DistributedLock = (
    input?: MockPartialInput<IDistributedLockAdapter>
  ): jest.Mocked<IDistributedLockAdapter> => {
    const mock = {
      ...input
    }

    return AssumeComplete<IDistributedLockAdapter>(mock)
  }

  static Email = (input?: MockPartialInput<IEmailAdapter>): jest.Mocked<IEmailAdapter> => {
    const mock: IEmailAdapter = {
      send: TestUtils.mockResolvedValue<EmailSendOutput>(),
      ...input
    }

    return AssumeComplete<IEmailAdapter>(mock)
  }

  static Database = (input?: MockPartialInput<IDatabaseAdapter>): jest.Mocked<IDatabaseAdapter> => {
    const mock: IDatabaseAdapter = {
      getConnection: TestUtils.mockImplementation(),
      getDatabase: TestUtils.mockImplementation(),
      ...input
    }

    return AssumeComplete<IDatabaseAdapter>(mock)
  }

  static Cache = (input?: MockPartialInput<ICacheAdapter>): jest.Mocked<ICacheAdapter> => {
    const mock = {
      connect: TestUtils.mockResolvedValue(),
      client: TestUtils.mockReturnValue(),
      ...input
    }

    return AssumeComplete<ICacheAdapter>(mock)
  }

  static CacheAside = (input?: MockPartialInput<ICacheAsideAdapter>): jest.Mocked<ICacheAsideAdapter> => {
    const mock = {
      ...input
    }
    return AssumeComplete<ICacheAsideAdapter>(mock)
  }
}
