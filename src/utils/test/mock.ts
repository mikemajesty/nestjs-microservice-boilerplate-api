/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/mock.md
 */
import { PermissionEntitySchema } from '@/core/permission/entity/permission'
import { ICacheAdapter } from '@/infra/cache'
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { IDataBaseAdapter } from '@/infra/database'
import { IDistributedLockAdapter } from '@/infra/distributed-lock'
import { IEmailAdapter, SendEmailOutput } from '@/infra/email'
import { IHttpAdapter, IHttpBuilder } from '@/infra/http'
import { IIdempotencyAdapter, IIdempotencyTransactionalAdapter } from '@/infra/idempotency/adapter'
import { AppHttpLogger, ILoggerAdapter } from '@/infra/logger'
import { IRepository } from '@/infra/repository'
import { ISecretsAdapter } from '@/infra/secrets'
import { EnvEnum } from '@/infra/secrets/types'
import { faker } from '@faker-js/faker'
import { MockOptions, ZodMockSchema } from '@mikemajesty/zod-mock-schema'
import { SpanStatus } from '@opentelemetry/api'
import { IEntity } from '../domain'
import { ApiTracingInput, TracingType, UserRequest } from '../request'
import { TestUtils } from './utils'

export { MockOptions, ZodMockSchema }

export class MockUtils {
  static faker: typeof faker = faker

  static UUID = () => faker.string.uuid()

  static ObjectId = () => faker.string.hexadecimal({ length: 24, casing: 'lower', prefix: '' })

  static Date = () => faker.date.past()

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

  static PermissionName(): string {
    return PermissionEntitySchema.pick({ name: true }).parse({ name: 'name:permission' }).name
  }

  static User = (): UserRequest => {
    const user: UserRequest = { email: 'test', name: 'test', id: this.UUID(), sid: this.UUID() }
    return user
  }
}

export type MockInfraInput<T> = Partial<T>

export type MockInfraOutput<T> = jest.Mocked<T>

const AssumeComplete = <T>(value: Partial<T>): jest.Mocked<T> => value as jest.Mocked<T>

const PinoHttp = (): AppHttpLogger => {
  return jest.createMockFromModule<typeof import('pino-http')>('pino-http')
    .pinoHttp<AppHttpLogger> as unknown as AppHttpLogger
}

export class MockInfraUtils {
  static Logger = (input?: MockInfraInput<ILoggerAdapter>): MockInfraOutput<ILoggerAdapter> => {
    const mock: MockInfraInput<ILoggerAdapter> = {
      connect: TestUtils.mockReturnValue(),
      debug: TestUtils.mockReturnValue(),
      error: TestUtils.mockReturnValue(),
      fatal: TestUtils.mockReturnValue(),
      info: TestUtils.mockReturnValue(),
      log: TestUtils.mockReturnValue(),
      logger: PinoHttp(),
      setApplication: TestUtils.mockReturnValue(),
      warn: TestUtils.mockReturnValue(),
      ...input
    }
    return AssumeComplete<ILoggerAdapter>(mock)
  }

  static Repository = <R extends IRepository<IEntity>>(input: MockInfraInput<R> = {}): MockInfraOutput<R> => {
    const mock = {
      ...input
    }

    return AssumeComplete<R>(mock)
  }

  static Secret = (input?: MockInfraInput<ISecretsAdapter>): MockInfraOutput<ISecretsAdapter> => {
    const mock = {
      ...input,
      ENV: EnvEnum.TEST
    } as ISecretsAdapter

    return AssumeComplete<ISecretsAdapter>(mock)
  }

  static Idempotency = <I extends IIdempotencyAdapter | IIdempotencyTransactionalAdapter>(
    input: MockInfraInput<I> = {}
  ): MockInfraOutput<I> => {
    const mock = {
      ...input
    }

    return AssumeComplete<I>(mock)
  }

  static Http = (input?: MockInfraInput<IHttpBuilder>): MockInfraOutput<IHttpAdapter> => {
    const mock: IHttpAdapter = {
      request: TestUtils.mockReturnValue<IHttpBuilder>(input)
    }

    return AssumeComplete<IHttpAdapter>(mock)
  }

  static DistributedLock = (
    input?: MockInfraInput<IDistributedLockAdapter>
  ): MockInfraOutput<IDistributedLockAdapter> => {
    const mock = {
      ...input
    }

    return AssumeComplete<IDistributedLockAdapter>(mock)
  }

  static Email = (input?: MockInfraInput<IEmailAdapter>): MockInfraOutput<IEmailAdapter> => {
    const mock: IEmailAdapter = {
      send: TestUtils.mockResolvedValue<SendEmailOutput>(),
      ...input
    }

    return AssumeComplete<IEmailAdapter>(mock)
  }

  static Database = (input?: MockInfraInput<IDataBaseAdapter>): MockInfraOutput<IDataBaseAdapter> => {
    const mock: IDataBaseAdapter = {
      getConnection: TestUtils.mockImplementation(),
      getDatabase: TestUtils.mockImplementation(),
      ...input
    }

    return AssumeComplete<IDataBaseAdapter>(mock)
  }

  static Cache = (input?: MockInfraInput<ICacheAdapter>): MockInfraOutput<ICacheAdapter> => {
    const mock = {
      connect: TestUtils.mockResolvedValue(),
      client: TestUtils.mockReturnValue(),
      ...input
    }

    return AssumeComplete<ICacheAdapter>(mock)
  }

  static CacheAside = (input?: MockInfraInput<ICacheAsideAdapter>): MockInfraOutput<ICacheAsideAdapter> => {
    const mock = {
      ...input
    }
    return AssumeComplete<ICacheAsideAdapter>(mock)
  }
}

export type MockUtilsLoggerInput = {
  enableAllLogger?: boolean
  enableErrorLogger?: boolean
}
