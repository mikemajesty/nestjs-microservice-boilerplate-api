/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import type { DynamicModule } from '@nestjs/common'
import type { ClientSession, WithTransactionCallback } from 'mongodb'

import { MongoConnectionName } from '@/infra/database'
import type { TransactionalOutboxMongoModelRepository } from '@/infra/database/mongo/schemas/transactional-outbox'
import type { ILoggerAdapter } from '@/infra/logger'
import type { IInProcessEventEmitterAdapter, InProcessEventEmitterOutput } from '@/libs/event-emitter'
import { ApiBadRequestException, ApiConflictException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockInfraUtils, MockUtils, TestUtils } from '@/utils/test'
import type { DeepPartial } from '@/utils/types'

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
  if (!provider || typeof provider !== 'object') throw new Error(`provider not found: ${String(token)}`)
  return provider as ModuleProvider
}

const enqueueInput = (overrides: Partial<OutboxEnqueueInput> = {}): OutboxEnqueueInput =>
  OutboxEnqueueSchema.parse({
    eventId: MockUtils.UUID(),
    eventType: 'orders.created',
    payload: { orderId: MockUtils.UUID() },
    ...overrides
  })

const createModelMock = (overrides: DeepPartial<TransactionalOutboxMongoModelRepository> = {}) => {
  const endSession = jest.fn().mockResolvedValue(undefined)

  const session: Partial<ClientSession> = {
    withTransaction: <T>(fn: WithTransactionCallback<T>): Promise<T> => fn(session as ClientSession),
    endSession
  }

  const query = {
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    session: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue([])
  }

  const model: DeepPartial<TransactionalOutboxMongoModelRepository> = {
    db: { startSession: jest.fn().mockResolvedValue(session) },
    find: jest.fn(() => query),
    findOneAndUpdate: jest.fn(() => ({ lean: jest.fn().mockResolvedValue(null) })),
    ...overrides
  }

  return { model: model as TransactionalOutboxMongoModelRepository, session, query, endSession }
}

const createRepository = (maxAttempts: number) =>
  new TransactionalOutboxMongoRepository(
    {} as IInProcessEventEmitterAdapter,
    createModelMock().model,
    MockInfraUtils.Logger(),
    { maxAttempts }
  )

const createSweeper = (maxAttempts: number, batchSize: number) =>
  new TransactionalOutboxMongoSweeperRepository(
    {} as IInProcessEventEmitterAdapter,
    createModelMock().model,
    MockInfraUtils.Logger(),
    { maxAttempts, batchSize }
  )

describe('TransactionalOutboxMongo configuration', () => {
  test('when repository config is valid, should accept a positive integer maxAttempts', () => {
    expect(TransactionalOutboxRepositoryConfigSchema.parse({ maxAttempts: 1 })).toEqual({ maxAttempts: 1 })
    expect(createRepository(4)).toBeInstanceOf(TransactionalOutboxMongoRepository)
  })

  test.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'when repository maxAttempts is %p, should reject the config and constructor',
    (maxAttempts) => {
      expect(() => TransactionalOutboxRepositoryConfigSchema.parse({ maxAttempts })).toThrow()
      expect(() => createRepository(maxAttempts)).toThrow()
    }
  )

  test('when repository config has an unknown field, should reject it in the schema and constructor', () => {
    const invalidConfig = { maxAttempts: 2, extra: true }
    expect(() => TransactionalOutboxRepositoryConfigSchema.parse(invalidConfig)).toThrow()
    expect(
      () =>
        new TransactionalOutboxMongoRepository(
          {} as IInProcessEventEmitterAdapter,
          createModelMock().model,
          MockInfraUtils.Logger(),
          invalidConfig as never
        )
    ).toThrow()
  })

  test('when sweeper config is valid, should accept positive integer limits', () => {
    expect(TransactionalOutboxSweeperConfigSchema.parse({ maxAttempts: 1, batchSize: 2 })).toEqual({
      maxAttempts: 1,
      batchSize: 2
    })
    expect(createSweeper(3, 10)).toBeInstanceOf(TransactionalOutboxMongoSweeperRepository)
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
    expect(() => createSweeper(maxAttempts, batchSize)).toThrow()
  })

  test('when sweeper config has an unknown field, should reject it in the schema and constructor', () => {
    const invalidConfig = { maxAttempts: 2, batchSize: 10, extra: true }
    expect(() => TransactionalOutboxSweeperConfigSchema.parse(invalidConfig)).toThrow()
    expect(
      () =>
        new TransactionalOutboxMongoSweeperRepository(
          {} as IInProcessEventEmitterAdapter,
          createModelMock().model,
          MockInfraUtils.Logger(),
          invalidConfig as never
        )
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
    expect(error.parameters).toMatchObject({
      context: 'MongoEnqueuer.enqueue',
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
    const event: IInProcessEventEmitterAdapter = {
      emit: TestUtils.mockReturnValue<InProcessEventEmitterOutput>()
    }
    const logger = MockInfraUtils.Logger()
    const payload: TransactionOutboxLifecycleEvent = {
      type: TransactionOutboxLifecycleEventEnum.EXHAUSTED,
      outboxId: MockUtils.UUID(),
      eventId: MockUtils.UUID(),
      attempts: 3
    } as const

    expect(() => TransactionalOutboxUtils.emitEvent(event, logger, payload)).not.toThrow()
    expect(event.emit).toHaveBeenCalledWith({ event: payload.type, payload })
    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('when synchronous event emission fails, should swallow the error and log a warning', () => {
    const cause = TestUtils.thirdPartyError('listener failed')
    const event: IInProcessEventEmitterAdapter = {
      emit: TestUtils.mockImplementation<InProcessEventEmitterOutput>(() => {
        throw cause
      })
    }

    const logger = MockInfraUtils.Logger()
    const payload: TransactionOutboxLifecycleEvent = {
      type: TransactionOutboxLifecycleEventEnum.PERMANENT_FAILURE,
      outboxId: MockUtils.UUID(),
      eventId: MockUtils.UUID(),
      attempts: 2
    } as const

    expect(() => TransactionalOutboxUtils.emitEvent(event, logger, payload)).not.toThrow()
    expect(logger.warn).toHaveBeenCalledWith({
      message: `error on emit event: ${payload.type}`,
      metadata: { cause, code: 'OUTBOX_EMIT_EVENT_FAILED' }
    })
  })
})

describe('TransactionalOutboxMongoRepository dependency failures', () => {
  const createRepositoryForFailure = (failure: Error) => {
    const emitter: IInProcessEventEmitterAdapter = {
      emit: TestUtils.mockReturnValue<InProcessEventEmitterOutput>()
    }
    const { model } = createModelMock({
      findOneAndUpdate: jest.fn(() => ({ lean: jest.fn().mockRejectedValue(failure) }))
    })
    const logger = MockInfraUtils.Logger()

    return {
      repository: new TransactionalOutboxMongoRepository(emitter, model, logger, { maxAttempts: 3 }),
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
    const { model, query, endSession } = createModelMock()
    query.lean.mockRejectedValue(failure)

    const logger = MockInfraUtils.Logger()
    const emitter: IInProcessEventEmitterAdapter = {
      emit: TestUtils.mockReturnValue<InProcessEventEmitterOutput>()
    }
    const repository = new TransactionalOutboxMongoRepository(emitter, model, logger, { maxAttempts: 3 })

    await expect(repository.claimPending({ limit: 1, leaseSeconds: 30 })).rejects.toBe(failure)
    expect(endSession).toHaveBeenCalledTimes(1)
    expect(logger.debug).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          code: 'MONGO_OUTBOX_CLAIM_BATCH_FINISHED',
          retries: 0,
          requested: 1,
          claimed: 0,
          committed: false
        })
      })
    )
  })
})

describe(TransactionalOutboxMongoModule.name, () => {
  test('when called without options, should register common providers and omit optional sweeper wiring', () => {
    const module = TransactionalOutboxMongoModule.forRoot()

    expect(providerFor(module, ITransactionalOutboxEnqueuerAdapter).inject).toEqual([expect.any(String)])
    expect(providerFor(module, ITransactionalOutboxRepository).inject).toEqual(
      expect.arrayContaining([expect.any(String)])
    )
    expect(module.exports).toEqual([ITransactionalOutboxEnqueuerAdapter, ITransactionalOutboxRepository])
    expect(module.providers).not.toContainEqual(
      expect.objectContaining({ provide: ITransactionalOutboxSweeperAdapter })
    )
  })

  test('when custom maxAttempts is configured, should pass it into the repository provider', () => {
    const module = TransactionalOutboxMongoModule.forRoot({ maxAttempts: 5 })
    const repositoryProvider = providerFor(module, ITransactionalOutboxRepository)
    const event = {} as IInProcessEventEmitterAdapter
    const logger = {} as ILoggerAdapter

    expect(repositoryProvider.useFactory).toBeDefined()
    const instance = repositoryProvider.useFactory!(
      event,
      createModelMock().model,
      logger
    ) as TransactionalOutboxMongoRepository
    expect(instance).toBeInstanceOf(TransactionalOutboxMongoRepository)
    expect((instance as unknown as { maxAttempts: number }).maxAttempts).toBe(5)
  })

  test('when maxAttempts is omitted, should use the shared default for the repository provider', () => {
    const module = TransactionalOutboxMongoModule.forRoot()
    const repositoryProvider = providerFor(module, ITransactionalOutboxRepository)
    const instance = repositoryProvider.useFactory!(
      {} as IInProcessEventEmitterAdapter,
      createModelMock().model,
      {} as ILoggerAdapter
    ) as TransactionalOutboxMongoRepository

    expect((instance as unknown as { maxAttempts: number }).maxAttempts).toBe(
      TransactionalOutboxUtils.DEFAULT_MAX_ATTEMPTS
    )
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
    const sweeper = sweeperProvider.useFactory!(
      {} as IInProcessEventEmitterAdapter,
      createModelMock().model,
      {} as ILoggerAdapter
    ) as TransactionalOutboxMongoSweeperRepository
    const service = serviceProvider.useFactory!(
      sweeper,
      {} as ILoggerAdapter,
      createModelMock().model
    ) as TransactionalOutboxSweeperService

    expect(sweeperProvider.inject).toEqual(expect.arrayContaining([expect.any(String)]))
    expect(sweeper.batchSize).toBe(17)
    expect((sweeper as unknown as { maxAttempts: number }).maxAttempts).toBe(6)
    expect((service as unknown as { intervalMs: number }).intervalMs).toBe(12_000)
    expect((service as unknown as { intervalName: string }).intervalName).toBe(
      `transactional-outbox-sweeper:${MongoConnectionName.PRIMARY}`
    )
    expect(serviceProvider).toBeDefined()
    expect(serviceProvider?.inject).toEqual(expect.arrayContaining([ITransactionalOutboxSweeperAdapter]))
    expect(module.imports).toHaveLength(4)
  })

  test('when sweeper is enabled without custom limits, should use shared defaults', () => {
    const module = TransactionalOutboxMongoModule.forRoot({ sweeper: { enabled: true } })
    const sweeperProvider = providerFor(module, ITransactionalOutboxSweeperAdapter)
    const sweeper = sweeperProvider.useFactory!(
      {} as IInProcessEventEmitterAdapter,
      createModelMock().model,
      {} as ILoggerAdapter
    ) as TransactionalOutboxMongoSweeperRepository

    expect(sweeper.batchSize).toBe(TransactionalOutboxUtils.DEFAULT_SWEEPER_BATCH_SIZE)
    expect((sweeper as unknown as { maxAttempts: number }).maxAttempts).toBe(
      TransactionalOutboxUtils.DEFAULT_MAX_ATTEMPTS
    )
  })
})
