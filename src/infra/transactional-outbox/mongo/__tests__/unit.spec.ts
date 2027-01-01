/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import type { DynamicModule } from '@nestjs/common'
import type { ClientSession } from 'mongodb'

import { MongoConnectionName } from '@/infra/database'
import type { TransactionalOutboxMongoModelRepository } from '@/infra/database/mongo/schemas/transactional-outbox'
import type { ILoggerAdapter } from '@/infra/logger'
import type { IInProcessEventEmitterAdapter } from '@/libs/event-emitter'
import type { ParametersType } from '@/utils/exception'
import { ApiBadRequestException, ApiConflictException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'

import {
  ITransactionalOutboxEnqueuerAdapter,
  ITransactionalOutboxRepository,
  ITransactionalOutboxSweeperAdapter
} from '../../adapter'
import { TransactionalOutboxEntity, TransactionOutboxStatusEnum } from '../../entity'
import { TransactionalOutboxSweeperService } from '../../service'
import type {
  OutboxEnqueueInput,
  OutboxMarkFailedInput,
  OutboxMarkPermanentFailureInput,
  TransactionalOutboxRepositoryArgs,
  TransactionalOutboxSweeperRepositoryArgs,
  TransactionOutboxLifecycleEvent
} from '../../types'
import {
  OutboxEnqueueSchema,
  TransactionalOutboxRepositoryConfigSchema,
  TransactionalOutboxSweeperConfigSchema,
  TransactionOutboxLifecycleEventEnum
} from '../../types'
import { TransactionalOutboxUtils } from '../../utils'
import { TransactionalOutboxMongoModule } from '../module'
import { TransactionalOutboxMongoRepository } from '../repository'
import { TransactionalOutboxMongoSweeperRepository } from '../sweeper'

type ModuleProvider = NonNullable<DynamicModule['providers']>[number] & {
  provide?: unknown
  useFactory?: (...args: unknown[]) => unknown
  inject?: unknown[]
}

const providerFor = (module: DynamicModule, token: unknown): ModuleProvider => {
  const provider = module.providers?.find(
    (candidate) =>
      typeof candidate === 'object' && candidate !== null && 'provide' in candidate && candidate.provide === token
  )
  if (!provider || typeof provider !== 'object') throw TestUtils.thirdPartyError(`provider not found: ${String(token)}`)
  return provider as ModuleProvider
}

const enqueueInput = (overrides: Partial<OutboxEnqueueInput> = {}): OutboxEnqueueInput =>
  OutboxEnqueueSchema.parse({
    eventId: MockUtils.UUID(),
    eventType: 'orders.created',
    payload: { orderId: MockUtils.UUID() },
    ...overrides
  })

const createModelMock = () => {
  const session = MockUtils.Mock<ClientSession>()
  session.withTransaction.mockImplementation((fn) => fn(session))

  const query = {
    sort: MockUtils.fn().mockReturnThis(),
    limit: MockUtils.fn().mockReturnThis(),
    session: MockUtils.fn().mockReturnThis(),
    lean: MockUtils.mockResolvedValue<unknown[]>([])
  }
  const updateQuery = { lean: MockUtils.mockResolvedValue<unknown>(null) }

  const repository = MockUtils.Mock<TransactionalOutboxMongoModelRepository>()
  repository.db.startSession.mockResolvedValue(session as never)
  repository.find.mockReturnValue(query as never)
  repository.findOneAndUpdate.mockReturnValue(updateQuery as never)

  return { repository, session, query, updateQuery }
}

type MongoRepositoryArgs = TransactionalOutboxRepositoryArgs<TransactionalOutboxMongoModelRepository>
type MongoSweeperRepositoryArgs = TransactionalOutboxSweeperRepositoryArgs<TransactionalOutboxMongoModelRepository>

const createRepository = (overrides: Partial<MongoRepositoryArgs> = {}): ITransactionalOutboxRepository => {
  const args = MockUtils.MockArgs(TransactionalOutboxMongoRepository)
  args.event = overrides.event ?? MockUtils.Mock<IInProcessEventEmitterAdapter>()
  args.repository = overrides.repository ?? createModelMock().repository
  args.logger = overrides.logger ?? MockUtils.Infra.Logger()
  args.config = overrides.config ?? { maxAttempts: 3 }

  return new TransactionalOutboxMongoRepository(args)
}

const createSweeper = (overrides: Partial<MongoSweeperRepositoryArgs> = {}): ITransactionalOutboxSweeperAdapter => {
  const args = MockUtils.MockArgs(TransactionalOutboxMongoSweeperRepository)
  args.event = overrides.event ?? MockUtils.Mock<IInProcessEventEmitterAdapter>()
  args.repository = overrides.repository ?? createModelMock().repository
  args.logger = overrides.logger ?? MockUtils.Infra.Logger()
  args.config = overrides.config ?? { batchSize: 10, maxAttempts: 3 }

  return new TransactionalOutboxMongoSweeperRepository(args)
}

describe('TransactionalOutboxMongo configuration', () => {
  test('when repository config is valid, should accept a positive integer maxAttempts', () => {
    expect(TransactionalOutboxRepositoryConfigSchema.parse({ maxAttempts: 1 })).toEqual({ maxAttempts: 1 })
    expect(createRepository({ config: { maxAttempts: 4 } })).toBeInstanceOf(TransactionalOutboxMongoRepository)
  })

  test.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'when repository maxAttempts is %p, should reject the config and constructor',
    (maxAttempts) => {
      expect(() => TransactionalOutboxRepositoryConfigSchema.parse({ maxAttempts })).toThrow()
      expect(() => createRepository({ config: { maxAttempts } })).toThrow()
    }
  )

  test('when repository config has an unknown field, should reject it in the schema and constructor', () => {
    const invalidConfig = { maxAttempts: 2, extra: true }
    expect(() => TransactionalOutboxRepositoryConfigSchema.parse(invalidConfig)).toThrow()
    expect(
      () =>
        createRepository({ config: invalidConfig })
    ).toThrow()
  })

  test('when sweeper config is valid, should accept positive integer limits', () => {
    expect(TransactionalOutboxSweeperConfigSchema.parse({ maxAttempts: 1, batchSize: 2 })).toEqual({
      maxAttempts: 1,
      batchSize: 2
    })
    expect(createSweeper({ config: { maxAttempts: 3, batchSize: 10 } })).toBeInstanceOf(
      TransactionalOutboxMongoSweeperRepository
    )
  })

  test.each([
    [0, 1],
    [-1, 1],
    [1.5, 1],
    [NaN, 1],
    [Infinity, 1],
    [1, 0],
    [1, -1],
    [1, 1.5],
    [1, NaN],
    [1, Infinity]
  ])('when sweeper config is (%p, %p), should reject the config and constructor', (maxAttempts, batchSize) => {
    expect(() => TransactionalOutboxSweeperConfigSchema.parse({ maxAttempts, batchSize })).toThrow()
    expect(() => createSweeper({ config: { maxAttempts, batchSize } })).toThrow()
  })

  test('when sweeper config has an unknown field, should reject it in the schema and constructor', () => {
    const invalidConfig = { maxAttempts: 2, batchSize: 10, extra: true }
    expect(() => TransactionalOutboxSweeperConfigSchema.parse(invalidConfig)).toThrow()
    expect(
      () =>
        createSweeper({ config: invalidConfig })
    ).toThrow()
  })
})

describe(TransactionalOutboxUtils.name, () => {
  test('when only one aggregate field is supplied, should reject the pair', () => {
    const partialInputs: Partial<OutboxEnqueueInput>[] = [{ aggregateType: 'orders' }, { aggregateId: 'order-1' }]

    for (const partialInput of partialInputs) {
      expect(() =>
        TransactionalOutboxUtils.assertAggregatePair(enqueueInput(partialInput), 'OutboxTest.enqueue')
      ).toThrow(ApiBadRequestException)
    }
  })

  test.each([
    { input: {}, aggregateType: null, aggregateId: null },
    {
      input: { aggregateType: '  orders  ', aggregateId: '  order-1  ' },
      aggregateType: 'orders',
      aggregateId: 'order-1'
    }
  ])(
    'when aggregate fields are both absent or paired, should accept the pair and build the entity',
    ({ input, aggregateType, aggregateId }) => {
      const occurredAt = new Date('2024-01-02T03:04:05.000Z')
      const now = new Date('2024-02-03T04:05:06.000Z')
      const entity = TransactionalOutboxUtils.createEntity(enqueueInput({ ...input, occurredAt }), now)

      expect(() =>
        TransactionalOutboxUtils.assertAggregatePair(enqueueInput(input), 'OutboxTest.enqueue')
      ).not.toThrow()
      expect(entity).toBeInstanceOf(TransactionalOutboxEntity)
      expect(Schema.uuid().safeParse(entity.id).success).toBe(true)
      expect(entity.aggregateType).toBe(aggregateType)
      expect(entity.aggregateId).toBe(aggregateId)
      expect(entity.status).toBe(TransactionOutboxStatusEnum.PENDING)
      expect(entity.attempts).toBe(0)
      expect(entity.occurredAt).toEqual(occurredAt)
      expect(entity.nextAttemptAt).toEqual(now)
      expect(entity.claimToken).toBeNull()
      expect(entity.leaseUntil).toBeNull()
      expect(entity.publishedAt).toBeNull()
    }
  )

  test('when building the enqueue output, should expose the entity ID and event ID', () => {
    const entity = TransactionalOutboxUtils.createEntity(enqueueInput())

    expect(TransactionalOutboxUtils.enqueueOutput(entity)).toEqual({ id: entity.id, eventId: entity.eventId })
  })

  test('when creating a duplicate event exception, should include the conflict code, context, and event ID', () => {
    const eventId = MockUtils.UUID()
    const error = TransactionalOutboxUtils.duplicateEventIdException(eventId, 'MongoEnqueuer.enqueue')

    expect(error).toBeInstanceOf(ApiConflictException)
    TestUtils.toMatchObject<ParametersType>(error.metadata, {
      operation: `MongoEnqueuer.enqueue`,
      code: 'OUTBOX_EVENT_ID_ALREADY_ENQUEUED',
      eventId
    })
  })

  test('when formatting validation issues, should expose paths and codes but not issue values', () => {
    const safeReason = TransactionalOutboxUtils.formatSafeValidationReason([
      { path: ['eventType'], code: 'invalid_type', input: 'sensitive-payload' } as never,
      { path: ['payload', 0, 'id'], code: 'custom', input: 'secret' } as never,
      { path: [], code: 'unrecognized_keys', input: { token: 'private' } } as never
    ])

    expect(safeReason).toBe('eventType: invalid_type; payload.0.id: custom; <root>: unrecognized_keys')
    expect(safeReason).not.toContain('sensitive-payload')
    expect(safeReason).not.toContain('secret')
    expect(safeReason).not.toContain('private')
  })

  test('when emitting a lifecycle event succeeds, should pass the typed envelope to the emitter', () => {
    const event = MockUtils.Mock<IInProcessEventEmitterAdapter>()
    const logger = MockUtils.Infra.Logger()
    const payload: TransactionOutboxLifecycleEvent = {
      type: TransactionOutboxLifecycleEventEnum.EXHAUSTED,
      outboxId: MockUtils.UUID(),
      eventId: MockUtils.UUID(),
      attempts: 3
    } as const

    expect(() => TransactionalOutboxUtils.emitEvent(event, logger, payload)).not.toThrow()

    TestUtils.expectToHaveBeenCalledWith(event.emit, {
      event: payload.type,
      payload
    })
    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('when synchronous event emission fails, should swallow the error and log a warning', () => {
    const cause = TestUtils.thirdPartyError('listener failed')
    const event = MockUtils.Mock<IInProcessEventEmitterAdapter>()
    event.emit.mockImplementation(() => {
      throw cause
    })

    const logger = MockUtils.Infra.Logger()
    const payload: TransactionOutboxLifecycleEvent = {
      type: TransactionOutboxLifecycleEventEnum.PERMANENT_FAILURE,
      outboxId: MockUtils.UUID(),
      eventId: MockUtils.UUID(),
      attempts: 2
    } as const

    expect(() => TransactionalOutboxUtils.emitEvent(event, logger, payload)).not.toThrow()

    TestUtils.expectToHaveBeenCalledWith(logger.warn, {
      message: `error on emit event: ${payload.type}`,
      metadata: { cause, code: 'OUTBOX_EMIT_EVENT_FAILED' }
    })
  })
})

describe('TransactionalOutboxMongoRepository dependency failures', () => {
  const createRepositoryForFailure = (failure: Error) => {
    const emitter = MockUtils.Mock<IInProcessEventEmitterAdapter>()
    const logger = MockUtils.Infra.Logger()
    const { repository, updateQuery } = createModelMock()
    updateQuery.lean.mockRejectedValue(failure)

    return {
      repository: createRepository({ event: emitter, repository, logger }),
      emitter,
      logger
    }
  }

  test('when markPublished persistence fails, should propagate and emit no success event', async () => {
    const failure = TestUtils.thirdPartyError('markPublished failed')
    const { repository, emitter } = createRepositoryForFailure(failure)

    await expect(repository.markPublished({ eventId: MockUtils.UUID(), claimToken: MockUtils.UUID() })).rejects.toBe(
      failure
    )
    expect(emitter.emit).not.toHaveBeenCalled()
  })

  test('when markFailed persistence fails, should propagate and emit no retry event', async () => {
    const failure = TestUtils.thirdPartyError('markFailed failed')
    const { repository, emitter } = createRepositoryForFailure(failure)
    const input: OutboxMarkFailedInput = {
      eventId: MockUtils.UUID(),
      claimToken: MockUtils.UUID(),
      error: 'temporary failure',
      nextAttemptAt: new Date(Date.now() + 60_000)
    }

    await expect(repository.markFailed(input)).rejects.toBe(failure)
    expect(emitter.emit).not.toHaveBeenCalled()
  })

  test('when markPermanentFailure persistence fails, should propagate and emit no failure event', async () => {
    const failure = TestUtils.thirdPartyError('markPermanentFailure failed')
    const { repository, emitter } = createRepositoryForFailure(failure)
    const input: OutboxMarkPermanentFailureInput = {
      eventId: MockUtils.UUID(),
      claimToken: MockUtils.UUID(),
      error: 'permanent failure'
    }

    await expect(repository.markPermanentFailure(input)).rejects.toBe(failure)
    expect(emitter.emit).not.toHaveBeenCalled()
  })

  test('when a claim query fails, should close its session and log failure timing', async () => {
    const failure = TestUtils.thirdPartyError('claim query failed')
    const { repository, query, session } = createModelMock()
    query.lean.mockRejectedValue(failure)

    const logger = MockUtils.Infra.Logger()
    const emitter = MockUtils.Mock<IInProcessEventEmitterAdapter>()

    await expect(
      createRepository({ event: emitter, repository, logger }).claimPending({ limit: 1, leaseSeconds: 30 })
    ).rejects.toBe(failure)
    expect(session.endSession).toHaveBeenCalledTimes(1)

    TestUtils.expectToHaveBeenCalledWith(logger.debug, {
      metadata: { code: 'MONGO_OUTBOX_CLAIM_BATCH_FINISHED', retries: 0, requested: 1, claimed: 0, committed: false }
    })
  })
})

describe(TransactionalOutboxMongoModule.name, () => {
  const buildProvider = <T>(module: DynamicModule, token: unknown): T =>
    providerFor(module, token).useFactory!(
      MockUtils.Mock<IInProcessEventEmitterAdapter>(),
      createModelMock().repository,
      MockUtils.Mock<ILoggerAdapter>()
    ) as T

  test('when called without options, should register common providers and omit optional sweeper wiring', () => {
    const module = TransactionalOutboxMongoModule.forRoot()

    expect(providerFor(module, ITransactionalOutboxEnqueuerAdapter).inject).toEqual([expect.any(Function)])
    expect(providerFor(module, ITransactionalOutboxRepository).inject).toEqual(
      expect.arrayContaining([expect.any(Function)])
    )
    expect(module.exports).toEqual([ITransactionalOutboxEnqueuerAdapter, ITransactionalOutboxRepository])
    expect(module.providers).not.toContainEqual(
      expect.objectContaining({ provide: ITransactionalOutboxSweeperAdapter })
    )
  })

  test('when custom maxAttempts is configured, should pass it into the repository provider', () => {
    const module = TransactionalOutboxMongoModule.forRoot({ maxAttempts: 5 })
    const instance = buildProvider<TransactionalOutboxMongoRepository>(module, ITransactionalOutboxRepository)

    expect(instance).toBeInstanceOf(TransactionalOutboxMongoRepository)
    expect(instance['maxAttempts']).toBe(5)
  })

  test('when maxAttempts is omitted, should use the shared default for the repository provider', () => {
    const module = TransactionalOutboxMongoModule.forRoot()
    const instance = buildProvider<TransactionalOutboxMongoRepository>(module, ITransactionalOutboxRepository)

    expect(instance['maxAttempts']).toBe(TransactionalOutboxUtils.DEFAULT_MAX_ATTEMPTS)
  })

  test('when sweeper is omitted or disabled, should not import scheduling or register sweeper providers', () => {
    for (const options of [{}, { sweeper: { enabled: false } }]) {
      const module = TransactionalOutboxMongoModule.forRoot(options)
      expect(module.providers).not.toContainEqual(
        expect.objectContaining({ provide: ITransactionalOutboxSweeperAdapter })
      )
      expect(module.providers).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ provide: TransactionalOutboxSweeperService })])
      )
      expect(module.imports).toHaveLength(3)
    }
  })

  test('when sweeper is enabled, should register adapter and lifecycle service with configured limits', () => {
    const module = TransactionalOutboxMongoModule.forRoot({
      maxAttempts: 6,
      sweeper: { enabled: true, intervalMs: 12_000, batchSize: 17 }
    })
    const sweeperProvider = providerFor(module, ITransactionalOutboxSweeperAdapter)
    const serviceProvider = providerFor(module, TransactionalOutboxSweeperService)
    const sweeper = buildProvider<TransactionalOutboxMongoSweeperRepository>(module, ITransactionalOutboxSweeperAdapter)
    const service = serviceProvider.useFactory!(
      sweeper,
      MockUtils.Mock<ILoggerAdapter>(),
      createModelMock().repository
    ) as TransactionalOutboxSweeperService

    expect(sweeperProvider.inject).toEqual(expect.arrayContaining([expect.any(Function)]))
    expect(sweeper.batchSize).toBe(17)
    expect(sweeper['maxAttempts']).toBe(6)
    expect(service['intervalMs']).toBe(12_000)
    expect(service['intervalName']).toBe(`transactional-outbox-sweeper:${MongoConnectionName.PRIMARY}`)
    expect(serviceProvider.inject).toEqual(expect.arrayContaining([ITransactionalOutboxSweeperAdapter]))
    expect(module.imports).toHaveLength(4)
  })

  test('when sweeper is enabled without custom limits, should use shared defaults', () => {
    const module = TransactionalOutboxMongoModule.forRoot({ sweeper: { enabled: true } })
    const sweeper = buildProvider<TransactionalOutboxMongoSweeperRepository>(module, ITransactionalOutboxSweeperAdapter)

    expect(sweeper.batchSize).toBe(TransactionalOutboxUtils.DEFAULT_SWEEPER_BATCH_SIZE)
    expect(sweeper['maxAttempts']).toBe(TransactionalOutboxUtils.DEFAULT_MAX_ATTEMPTS)
  })
})
