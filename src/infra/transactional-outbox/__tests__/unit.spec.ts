/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { SchedulerRegistry } from '@nestjs/schedule'

import type { ILoggerAdapter } from '@/infra/logger'
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'
import { MockInfraUtils, MockUtils, TestUtils } from '@/utils/test'

import {
  ITransactionalOutboxEnqueuerAdapter,
  ITransactionalOutboxRepository,
  ITransactionalOutboxSweeperAdapter
} from '../adapter'
import { TransactionalOutboxEntity, TransactionalOutboxEntitySchema, TransactionOutboxStatusEnum } from '../entity'
import { TransactionalOutboxPostgresModule } from '../postgres/module'
import type { TransactionalOutboxSweeperServiceArgs } from '../service'
import { TransactionalOutboxSweeperService } from '../service'
import type { OutboxSweptEvent } from '../types'

const DB_CONNECTION_NAME = 'PRIMARY'
const BATCH_SIZE = 2

const outboxSweptEvent = (): OutboxSweptEvent => ({
  outboxId: MockUtils.UUID(),
  eventId: MockUtils.UUID(),
  attempts: 3
})

const waitFor = async <T>(promise: Promise<T>, message: string): Promise<T> => {
  let timeout: NodeJS.Timeout | undefined

  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(TestUtils.assertionError(message)), 1_000)
      })
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

const createService = (args: TransactionalOutboxSweeperServiceArgs) => new TransactionalOutboxSweeperService(args)

describe(TransactionalOutboxEntity.name, () => {
  test('when required entity data is invalid, should report the schema issue', async () => {
    const invalid = {
      eventId: 'not-a-uuid',
      eventType: 'orders.created',
      payload: { orderId: MockUtils.UUID() }
    } as ConstructorParameters<typeof TransactionalOutboxEntity>[0]

    await TestUtils.expectZodError(
      () => new TransactionalOutboxEntity(invalid),
      (issues) => {
        expect(issues).toEqual([
          {
            message: 'Invalid UUID',
            path: TestUtils.nameOf<InferSchema<typeof TransactionalOutboxEntitySchema>>('eventId')
          }
        ])
      }
    )
  })

  test('when a new entity omits defaulted fields and ID, should apply defaults and generate a UUID', () => {
    const entity = new TransactionalOutboxEntity({
      eventId: MockUtils.UUID(),
      eventType: '  orders.created  ',
      payload: { orderId: MockUtils.UUID() }
    } as ConstructorParameters<typeof TransactionalOutboxEntity>[0])

    expect(Schema.uuid().safeParse(entity.id).success).toBe(true)
    expect(entity.eventType).toBe('orders.created')
    expect(entity.aggregateType).toBeNull()
    expect(entity.aggregateId).toBeNull()
    expect(entity.status).toBe(TransactionOutboxStatusEnum.PENDING)
    expect(entity.attempts).toBe(0)
    expect(entity.lastError).toBeNull()
    expect(entity.claimToken).toBeNull()
    expect(entity.leaseUntil).toBeNull()
    expect(entity.publishedAt).toBeNull()
    expect(entity.occurredAt).toBeInstanceOf(Date)
    expect(entity.nextAttemptAt).toBeInstanceOf(Date)
    expect(entity.createdAt).toBeInstanceOf(Date)
    expect(entity.updatedAt).toBeInstanceOf(Date)
  })

  test('when an ID is provided, should preserve it', () => {
    const input = Schema.mock(TransactionalOutboxEntitySchema).generate({
      overrides: { id: MockUtils.UUID(), eventType: 'orders.created' }
    })
    const entity = new TransactionalOutboxEntity(input)

    expect(entity.id).toBe(input.id)
  })
})

describe(TransactionalOutboxSweeperService.name, () => {
  let logger: ILoggerAdapter
  let scheduler: SchedulerRegistry
  let sweeper: ITransactionalOutboxSweeperAdapter
  let service: TransactionalOutboxSweeperService
  let initialized: boolean
  let destroyed: boolean

  const configure = (input: { batchSize?: number; intervalMs?: number } = {}) => {
    const batchSize = input.batchSize ?? BATCH_SIZE
    const intervalMs = input.intervalMs ?? 10_000
    logger = MockInfraUtils.Logger()
    scheduler = new SchedulerRegistry()
    sweeper = {
      batchSize,
      sweepExhausted: TestUtils.mockResolvedValue<OutboxSweptEvent[]>([])
    }
    service = createService({
      sweeper,
      logger,
      scheduler,
      config: {
        intervalMs,
        dbConnectionName: DB_CONNECTION_NAME
      },
      database: `mongo`
    })

    initialized = false
    destroyed = false
  }

  const startService = () => {
    service.onModuleInit()
    initialized = true
  }

  const destroyService = async () => {
    if (!initialized || destroyed) return
    destroyed = true
    await service.onModuleDestroy()
  }

  beforeEach(() => configure())

  afterEach(async () => {
    await destroyService()
    TestUtils.restoreMocks()
  })

  test('when service config has a zero interval, should reject construction', () => {
    expect(() =>
      createService({
        sweeper,
        logger,
        scheduler,
        config: {
          intervalMs: 0,
          dbConnectionName: DB_CONNECTION_NAME
        },
        database: `mongo`
      })
    ).toThrow()
  })

  test('when service config has a blank connection name, should reject construction', () => {
    expect(() =>
      createService({
        sweeper,
        logger,
        scheduler,
        config: {
          intervalMs: 1,
          dbConnectionName: '   '
        },
        database: `mongo`
      })
    ).toThrow()
  })

  test('when service config contains unknown fields, should reject construction', () => {
    expect(() =>
      createService({
        sweeper,
        logger,
        scheduler,
        config: {
          intervalMs: 1,
          dbConnectionName: DB_CONNECTION_NAME,
          extra: true
        } as never,
        database: `mongo`
      })
    ).toThrow()
  })

  test('when initialized, should register an unref interval named for the connection', async () => {
    startService()

    expect(scheduler.getIntervals()).toContain(`transactional-outbox-sweeper:${DB_CONNECTION_NAME}`)
    expect(scheduler.getInterval(`transactional-outbox-sweeper:${DB_CONNECTION_NAME}`)).toHaveProperty('unref')

    await destroyService()
    expect(scheduler.getIntervals()).not.toContain(`transactional-outbox-sweeper:${DB_CONNECTION_NAME}`)
  })

  test('when the first sweep returns no rows, should not log a count warning', async () => {
    let resolveSweepStarted!: () => void
    const sweepStarted = new Promise<void>((resolve) => {
      resolveSweepStarted = resolve
    })

    sweeper.sweepExhausted = TestUtils.mockResolvedImplementation<OutboxSweptEvent[]>(() => {
      resolveSweepStarted()
      return []
    })

    service = createService({
      sweeper,
      logger,
      scheduler,
      config: {
        intervalMs: 10,
        dbConnectionName: DB_CONNECTION_NAME
      },
      database: `mongo`
    })

    startService()

    await waitFor(sweepStarted, 'sweeper interval did not fire')
    await destroyService()

    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('when a sweep returns a full batch, should fetch again until the batch is partial', async () => {
    let resolveFinished!: () => void
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve
    })
    let calls = 0
    sweeper.sweepExhausted = TestUtils.mockImplementation<Promise<OutboxSweptEvent[]>>(() => {
      calls += 1
      if (calls === 1) return Promise.resolve([outboxSweptEvent(), outboxSweptEvent()])
      resolveFinished()
      return Promise.resolve([outboxSweptEvent()])
    })
    service = new TransactionalOutboxSweeperService({
      sweeper,
      logger,
      scheduler,
      config: {
        intervalMs: 10,
        dbConnectionName: DB_CONNECTION_NAME
      },
      database: `mongo`
    })
    startService()

    await waitFor(finished, 'sweeper did not drain the full batch')
    await destroyService()

    expect(calls).toBe(2)
    TestUtils.expectToHaveBeenCalledWith(logger.warn, {
      metadata: {
        code: 'OUTBOX_SWEEPER_SWEPT',
        count: 3
      }
    })
  })

  test('when a sweep is in flight, should skip overlapping ticks and wait for it on shutdown', async () => {
    let resolveStarted!: () => void
    let resolveSweep!: (rows: OutboxSweptEvent[]) => void
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve
    })
    const pendingSweep = new Promise<OutboxSweptEvent[]>((resolve) => {
      resolveSweep = resolve
    })
    sweeper.sweepExhausted = TestUtils.mockImplementation<Promise<OutboxSweptEvent[]>>(() => {
      resolveStarted()
      return pendingSweep
    })
    service = createService({
      sweeper,
      logger,
      scheduler,
      config: {
        intervalMs: 5,
        dbConnectionName: DB_CONNECTION_NAME
      },
      database: `mongo`
    })

    startService()

    await waitFor(started, 'first sweep did not start')
    // Wait across several real timer ticks while the first sweep remains blocked.
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(sweeper.sweepExhausted).toHaveBeenCalledTimes(1)

    let shutdownFinished = false
    const shutdown = service.onModuleDestroy().then(() => {
      destroyed = true
      shutdownFinished = true
    })
    expect(shutdownFinished).toBe(false)
    resolveSweep([])
    await shutdown

    expect(shutdownFinished).toBe(true)
    expect(scheduler.getIntervals()).not.toContain(`transactional-outbox-sweeper:${DB_CONNECTION_NAME}`)
  })

  test('when shutdown begins during a full batch, should not start another batch', async () => {
    let resolveStarted!: () => void
    let resolveSweep!: (rows: OutboxSweptEvent[]) => void
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve
    })
    const pendingSweep = new Promise<OutboxSweptEvent[]>((resolve) => {
      resolveSweep = resolve
    })
    sweeper.sweepExhausted = TestUtils.mockResolvedImplementation<OutboxSweptEvent[]>(() => {
      resolveStarted()
      return pendingSweep
    })
    service = createService({
      sweeper,
      logger,
      scheduler,
      config: {
        intervalMs: 10,
        dbConnectionName: DB_CONNECTION_NAME
      },
      database: `mongo`
    })
    startService()

    await waitFor(started, 'sweep did not start')
    const shutdown = service.onModuleDestroy()
    destroyed = true
    resolveSweep([outboxSweptEvent(), outboxSweptEvent()])
    await shutdown

    expect(sweeper.sweepExhausted).toHaveBeenCalledTimes(1)
  })

  test('when a sweep query fails, should log the error and allow a later tick', async () => {
    let resolveSecondCall!: () => void
    const secondCall = new Promise<void>((resolve) => {
      resolveSecondCall = resolve
    })
    let calls = 0
    const databaseError = TestUtils.thirdPartyError('sweeper query failed')
    sweeper.sweepExhausted = TestUtils.mockImplementation<Promise<OutboxSweptEvent[]>>(() => {
      calls += 1
      if (calls === 1) return Promise.reject(databaseError)
      resolveSecondCall()
      return Promise.resolve([])
    })
    service = new TransactionalOutboxSweeperService({
      sweeper,
      logger,
      scheduler,
      config: {
        intervalMs: 10,
        dbConnectionName: DB_CONNECTION_NAME
      },
      database: `mongo`
    })
    startService()

    await waitFor(secondCall, 'sweeper did not retry on a later tick')
    await destroyService()

    expect(calls).toBeGreaterThanOrEqual(2)
    const loggedError = TestUtils.getMockCalls(logger, `error`).first().params(0)
    expect(loggedError.Medatada.code).toBe('OUTBOX_SWEEPER_FAILED')
    expect(loggedError.getCause()).toBe(databaseError)
  })
})

describe(TransactionalOutboxPostgresModule.name, () => {
  test('when created with the default options, should register and export the enqueuer without a sweeper', () => {
    const module = TransactionalOutboxPostgresModule.forRoot()

    expect(module.exports).toContain(ITransactionalOutboxEnqueuerAdapter)
    expect(module.exports).toContain(ITransactionalOutboxRepository)
    expect(module.providers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provide: ITransactionalOutboxEnqueuerAdapter }),
        expect.objectContaining({ provide: ITransactionalOutboxRepository })
      ])
    )
    expect(module.providers).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ provide: ITransactionalOutboxSweeperAdapter })])
    )
  })

  test('when the sweeper is enabled, should register the sweeper adapter and lifecycle service', () => {
    const module = TransactionalOutboxPostgresModule.forRoot({ sweeper: { enabled: true } })

    expect(module.providers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provide: ITransactionalOutboxSweeperAdapter }),
        expect.objectContaining({ provide: TransactionalOutboxSweeperService })
      ])
    )
  })
})
