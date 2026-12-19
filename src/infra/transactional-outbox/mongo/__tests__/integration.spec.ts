/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import { EventEmitter2 } from '@nestjs/event-emitter'
import { MongoServerError } from 'mongodb'
import type { ClientSession } from 'mongoose'

import { CreateTransactionalOutboxIndexes } from '@/infra/database/mongo/migrations/20261205044600000_createTransactionalOutboxIndexes'
import type {
  TransactionalOutboxMongoModel,
  TransactionalOutboxMongoModelRepository
} from '@/infra/database/mongo/schemas/transactional-outbox'
import { TransactionalOutboxMongoRecord } from '@/infra/database/mongo/schemas/transactional-outbox'
import type { ILoggerAdapter } from '@/infra/logger'
import { InProcessEventEmitterService } from '@/libs/event-emitter/service'
import type { ApiInternalServerException } from '@/utils/exception'
import { ApiBadRequestException, ApiConflictException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockInfraUtils, MockUtils, TestUtils } from '@/utils/test'
import { TestMongoContainer } from '@/utils/test/e2e'
import { UUIDUtils } from '@/utils/uuid'

import { TransactionOutboxFailureKindEnum, TransactionOutboxStatusEnum } from '../../entity'
import type {
  OutboxClaimInput,
  OutboxEnqueueInput,
  OutboxMarkFailedInput,
  OutboxMarkPermanentFailureInput,
  OutboxMarkPublishedInput
} from '../../types'
import {
  OutboxClaimSchema,
  OutboxEnqueueSchema,
  OutboxMarkFailedSchema,
  OutboxMarkPermanentFailureSchema,
  OutboxMarkPublishedSchema,
  TransactionOutboxLifecycleEventEnum
} from '../../types'
import { TransactionalOutboxUtils } from '../../utils'
import { TransactionalOutboxMongoEnqueuer } from '../enqueue'
import { TransactionalOutboxMongoRepository } from '../repository'
import { TransactionalOutboxMongoSweeperRepository } from '../sweeper'

const MAX_ATTEMPTS = 3
const SWEEP_BATCH_SIZE = 2

type SeedOutboxRow = Omit<TransactionalOutboxMongoRecord, 'repository'>

type LifecycleSignal = { event: string; payload: unknown }
type IntegrationContext = {
  model: TransactionalOutboxMongoModelRepository
  enqueuer: TransactionalOutboxMongoEnqueuer
  repository: TransactionalOutboxMongoRepository
  sweeper: TransactionalOutboxMongoSweeperRepository
  logger: ILoggerAdapter
  emitter: EventEmitter2
  lifecycleSignals: LifecycleSignal[]
}

const mongo = new TestMongoContainer('transactional_outbox_mongo_integration')
let context: IntegrationContext

const past = (milliseconds = 60_000): Date => new Date(Date.now() - milliseconds)
const future = (milliseconds = 60_000): Date => new Date(Date.now() + milliseconds)
const eventEmitter = () => new InProcessEventEmitterService(context.emitter)

const createEnqueueInput = (overrides: Partial<OutboxEnqueueInput> = {}): OutboxEnqueueInput =>
  Schema.mock(OutboxEnqueueSchema).generate({
    overrides: {
      eventId: MockUtils.UUID(),
      eventType: 'orders.created',
      aggregateType: 'order',
      aggregateId: MockUtils.UUID(),
      payload: { orderId: MockUtils.UUID(), amount: 100 },
      ...overrides
    }
  })

const createSeedRow = async (overrides: Partial<SeedOutboxRow> = {}): Promise<SeedOutboxRow> => {
  const row: SeedOutboxRow = {
    id: MockUtils.UUID(),
    eventId: MockUtils.UUID(),
    eventType: 'orders.created',
    aggregateType: null,
    aggregateId: null,
    payload: { orderId: MockUtils.UUID() },
    status: TransactionOutboxStatusEnum.PROCESSING,
    failureKind: null,
    attempts: 1,
    lastError: null,
    occurredAt: past(),
    nextAttemptAt: past(),
    claimToken: MockUtils.UUID(),
    leaseUntil: future(),
    createdAt: past(),
    updatedAt: past(),
    publishedAt: null,
    ...overrides
  }

  await context.model.create(row as TransactionalOutboxMongoModel)
  return row
}

const claimInput = (overrides: Partial<OutboxClaimInput> = {}): OutboxClaimInput =>
  Schema.mock(OutboxClaimSchema).generate({ overrides: { limit: 10, leaseSeconds: 30, ...overrides } })

const markPublishedInput = (
  eventId: string,
  claimToken: string,
  overrides: Partial<OutboxMarkPublishedInput> = {}
): OutboxMarkPublishedInput =>
  Schema.mock(OutboxMarkPublishedSchema).generate({ overrides: { eventId, claimToken, ...overrides } })

const markFailedInput = (
  eventId: string,
  claimToken: string,
  overrides: Partial<OutboxMarkFailedInput> = {}
): OutboxMarkFailedInput =>
  Schema.mock(OutboxMarkFailedSchema).generate({
    overrides: { eventId, claimToken, error: 'temporary publish failure', nextAttemptAt: future(), ...overrides }
  })

const markPermanentFailureInput = (
  eventId: string,
  claimToken: string,
  overrides: Partial<OutboxMarkPermanentFailureInput> = {}
): OutboxMarkPermanentFailureInput =>
  Schema.mock(OutboxMarkPermanentFailureSchema).generate({
    overrides: { eventId, claimToken, error: 'permanent publish failure', ...overrides }
  })

const readRow = async (id: string): Promise<TransactionalOutboxMongoModel | null> =>
  context.model.findOne({ id }).lean()
const countRows = (): Promise<number> => context.model.countDocuments()
const aggregateCollection = () => {
  const database = mongo.getConnection().db
  if (!database) throw new Error('Expected the MongoDB test database to be available')
  return database.collection('transactional_outbox_test_aggregates')
}

beforeAll(async () => {
  await mongo.start()
  const database = mongo.getConnection().db
  if (!database) throw new Error('Expected the MongoDB test database to be available')
  await database.createCollection('transactional_outbox_test_aggregates')
  await new CreateTransactionalOutboxIndexes().up(database)
  const model = new TransactionalOutboxMongoRecord().repository(mongo.getConnection())
  model.connection = mongo.getConnection()
  context = { model } as IntegrationContext
})

beforeEach(() => {
  const model = context.model
  const logger = MockInfraUtils.Logger()
  const emitter = new EventEmitter2()
  const lifecycleSignals: LifecycleSignal[] = []
  emitter.onAny((eventName, ...args) => context.lifecycleSignals.push({ event: String(eventName), payload: args[0] }))

  context = {
    model,
    enqueuer: new TransactionalOutboxMongoEnqueuer(model),
    repository: new TransactionalOutboxMongoRepository(new InProcessEventEmitterService(emitter), model, logger, {
      maxAttempts: MAX_ATTEMPTS
    }),
    sweeper: new TransactionalOutboxMongoSweeperRepository(new InProcessEventEmitterService(emitter), model, logger, {
      maxAttempts: MAX_ATTEMPTS,
      batchSize: SWEEP_BATCH_SIZE
    }),
    logger,
    emitter,
    lifecycleSignals
  }
})

afterEach(async () => {
  TestUtils.restoreMocks()
  await context.model.deleteMany({})
  await aggregateCollection().deleteMany({})
  context.emitter.removeAllListeners()
})

afterAll(async () => {
  await mongo.close()
})

describe(TransactionalOutboxMongoEnqueuer.name, () => {
  test('validates required input and rejects unknown fields before inserting', async () => {
    await TestUtils.expectZodError(
      () => context.enqueuer.enqueue({} as OutboxEnqueueInput, {} as ClientSession),
      (issues) => expect(issues.map(({ path }) => path)).toEqual(['eventId', 'eventType', 'payload'])
    )
    await TestUtils.expectZodError(
      () =>
        context.enqueuer.enqueue({ ...createEnqueueInput(), extra: true } as OutboxEnqueueInput, {} as ClientSession),
      (issues) => expect(issues.length).toBeGreaterThan(0)
    )
    await expect(countRows()).resolves.toBe(0)
  })

  test.each([
    ['invalid eventId', { eventId: 'not-a-uuid' }, 'eventId'],
    ['blank eventType', { eventType: '   ' }, 'eventType'],
    ['overlong eventType', { eventType: 'x'.repeat(256) }, 'eventType'],
    ['null aggregateType', { aggregateType: null }, 'aggregateType'],
    ['blank aggregateId', { aggregateId: '  ' }, 'aggregateId'],
    ['missing payload', { payload: undefined }, 'payload'],
    ['invalid occurredAt', { occurredAt: new Date(Number.NaN) }, 'occurredAt']
  ])('rejects %s before persistence', async (_case, overrides, property) => {
    const input = { ...createEnqueueInput(), ...overrides } as OutboxEnqueueInput
    await TestUtils.expectZodError(
      () => context.enqueuer.enqueue(input, {} as ClientSession),
      (issues) => expect(issues.map(({ path }) => path)).toContain(property)
    )
    await expect(countRows()).resolves.toBe(0)
  })

  test('requires both aggregate identifiers and does not persist a partial pair', async () => {
    const session = await mongo.getConnection().startSession()
    try {
      session.startTransaction()
      await expect(
        context.enqueuer.enqueue(createEnqueueInput({ aggregateId: undefined }), session)
      ).rejects.toMatchObject({
        name: ApiBadRequestException.name,
        parameters: expect.objectContaining({ code: 'OUTBOX_ENQUEUE_AGGREGATE_PAIR_INVALID' })
      })
      await session.abortTransaction()
    } finally {
      await session.endSession()
    }
    await expect(countRows()).resolves.toBe(0)
  })

  test('requires an active caller transaction, including after a previous commit', async () => {
    const session = await mongo.getConnection().startSession()
    try {
      await expect(context.enqueuer.enqueue(createEnqueueInput(), session)).rejects.toMatchObject({
        parameters: expect.objectContaining({ code: 'OUTBOX_ENQUEUE_REQUIRES_ACTIVE_TRANSACTION' })
      })
      session.startTransaction()
      await session.commitTransaction()
      await expect(context.enqueuer.enqueue(createEnqueueInput(), session)).rejects.toMatchObject({
        parameters: expect.objectContaining({ code: 'OUTBOX_ENQUEUE_REQUIRES_ACTIVE_TRANSACTION' })
      })
    } finally {
      await session.endSession()
    }
    await expect(countRows()).resolves.toBe(0)
  })

  test('commits an outbox record in the caller session with generated defaults and trimmed values', async () => {
    const input = createEnqueueInput({
      eventType: '  orders.created  ',
      aggregateType: '  order  ',
      aggregateId: '  order-123  ',
      occurredAt: new Date('2021-02-03T04:05:06.000Z')
    })
    const session = await mongo.getConnection().startSession()
    const aggregateId = MockUtils.UUID()
    let output: Awaited<ReturnType<typeof context.enqueuer.enqueue>>
    try {
      session.startTransaction()
      await aggregateCollection().insertOne({ id: aggregateId, value: 'order created' }, { session })
      output = await context.enqueuer.enqueue(input, session)
      await session.commitTransaction()
    } finally {
      await session.endSession()
    }

    expect(output!).toMatchObject({ eventId: input.eventId, id: expect.any(String) })
    expect(Schema.uuid().safeParse(output!.id).success).toBe(true)
    await expect(readRow(output!.id)).resolves.toMatchObject({
      eventId: input.eventId,
      eventType: 'orders.created',
      aggregateType: 'order',
      aggregateId: 'order-123',
      payload: input.payload,
      status: TransactionOutboxStatusEnum.PENDING,
      failureKind: null,
      attempts: 0,
      lastError: null,
      claimToken: null,
      leaseUntil: null,
      publishedAt: null,
      occurredAt: input.occurredAt,
      nextAttemptAt: expect.any(Date),
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date)
    })
    await expect(aggregateCollection().findOne({ id: aggregateId })).resolves.toMatchObject({ value: 'order created' })
    expect(context.lifecycleSignals).toEqual([])
  })

  test('stores null aggregate fields when both are omitted and uses enqueue-time defaults', async () => {
    const input = OutboxEnqueueSchema.parse({
      eventId: MockUtils.UUID(),
      eventType: 'orders.created',
      payload: { orderId: MockUtils.UUID() }
    })
    const before = Date.now()
    const session = await mongo.getConnection().startSession()
    let id = ''
    try {
      await session.withTransaction(async () => {
        id = (await context.enqueuer.enqueue(input, session)).id
      })
    } finally {
      await session.endSession()
    }
    const row = await readRow(id)
    expect(row).toMatchObject({ aggregateType: null, aggregateId: null })
    expect(row?.occurredAt.getTime()).toBeGreaterThanOrEqual(before)
    expect(row?.nextAttemptAt).toEqual(row?.createdAt)
    expect(row?.createdAt).toEqual(row?.updatedAt)
    expect(context.lifecycleSignals).toEqual([])
  })

  test('persists maximum-length text and quoted Unicode values after trimming', async () => {
    const aggregateType = '雪'.repeat(255)
    const aggregateId = 'quoted " aggregate'
    const input = createEnqueueInput({
      eventType: `  ${'x'.repeat(255)}  `,
      aggregateType: `  ${aggregateType}  `,
      aggregateId: `  ${aggregateId}  `
    })
    const session = await mongo.getConnection().startSession()
    let id = ''
    try {
      await session.withTransaction(async () => {
        id = (await context.enqueuer.enqueue(input, session)).id
      })
    } finally {
      await session.endSession()
    }
    await expect(readRow(id)).resolves.toMatchObject({
      eventType: 'x'.repeat(255),
      aggregateType,
      aggregateId
    })
  })

  test('rolls back aggregate and outbox inserts when the caller aborts the session', async () => {
    const session = await mongo.getConnection().startSession()
    const aggregateId = MockUtils.UUID()
    try {
      session.startTransaction()
      await aggregateCollection().insertOne({ id: aggregateId, value: 'rolled back order' }, { session })
      await context.enqueuer.enqueue(createEnqueueInput(), session)
      await session.abortTransaction()
    } finally {
      await session.endSession()
    }
    await expect(countRows()).resolves.toBe(0)
    await expect(aggregateCollection().findOne({ id: aggregateId })).resolves.toBeNull()
  })

  test('round-trips JSON-compatible payload types, including empty objects and null', async () => {
    for (const payload of [null, [], {}, ['order-1', 10], 'order-1', 42, false]) {
      const input = createEnqueueInput({ payload })
      const session = await mongo.getConnection().startSession()
      const id = await (async () => {
        try {
          session.startTransaction()
          const { id: insertedId } = await context.enqueuer.enqueue(input, session)
          await session.commitTransaction()
          return insertedId
        } finally {
          await session.endSession()
        }
      })()
      await expect(readRow(id)).resolves.toMatchObject({ payload })
    }
  })

  test('rejects an explicitly undefined payload before persistence', async () => {
    const input = { ...createEnqueueInput(), payload: undefined } as OutboxEnqueueInput & {
      payload: undefined
    }

    await TestUtils.expectZodError(
      () => context.enqueuer.enqueue(input, {} as ClientSession),
      (issues) => expect(issues.map(({ path }) => path)).toContain('payload')
    )
    await expect(countRows()).resolves.toBe(0)
  })

  test('rejects BigInt and circular payloads without leaving documents', async () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular

    for (const payload of [BigInt(1), circular]) {
      const session = await mongo.getConnection().startSession()
      try {
        session.startTransaction()
        const input = { ...createEnqueueInput(), payload } as OutboxEnqueueInput
        await expect(context.enqueuer.enqueue(input, session)).rejects.toBeDefined()
        await session.abortTransaction().catch(() => undefined)
      } finally {
        await session.endSession()
      }
    }

    await expect(countRows()).resolves.toBe(0)
  })

  test.each(['same payload', 'different payload'])(
    'conflicts on repeated eventId with %s without overwriting',
    async (kind) => {
      const eventId = MockUtils.UUID()
      const original = createEnqueueInput({ eventId, payload: { value: 'original' } })
      const duplicate = createEnqueueInput({
        eventId,
        payload: kind === 'same payload' ? { value: 'original' } : { value: 'changed' }
      })
      const insert = async (input: OutboxEnqueueInput) => {
        const session = await mongo.getConnection().startSession()
        try {
          session.startTransaction()
          const result = await context.enqueuer.enqueue(input, session)
          await session.commitTransaction()
          return result
        } finally {
          await session.endSession()
        }
      }
      const first = await insert(original)
      await expect(insert(duplicate)).rejects.toMatchObject({
        name: ApiConflictException.name,
        parameters: expect.objectContaining({ code: 'OUTBOX_EVENT_ID_ALREADY_ENQUEUED', eventId })
      })
      await expect(countRows()).resolves.toBe(1)
      await expect(readRow(first.id)).resolves.toMatchObject({ payload: original.payload })
    }
  )

  test('propagates duplicate entity id conflicts without translating them to eventId conflicts', async () => {
    const duplicateId = MockUtils.UUID()
    const seed = await createSeedRow({ id: duplicateId })
    TestUtils.spyOn(UUIDUtils, 'v4').mockReturnValue(duplicateId)
    const session = await mongo.getConnection().startSession()
    try {
      session.startTransaction()
      await expect(
        context.enqueuer.enqueue(createEnqueueInput({ eventId: MockUtils.UUID() }), session)
      ).rejects.toBeInstanceOf(MongoServerError)
      await session.abortTransaction().catch(() => undefined)
    } finally {
      await session.endSession()
    }
    await expect(readRow(seed.id)).resolves.toMatchObject({ eventId: seed.eventId })
    await expect(countRows()).resolves.toBe(1)
  })

  test('propagates a non-duplicate Mongo error without translating it to an eventId conflict', async () => {
    const error = new MongoServerError({ message: 'outbox insert failed' })
    TestUtils.spyOn(context.model, 'create').mockRejectedValue(error)
    const session = await mongo.getConnection().startSession()
    try {
      session.startTransaction()
      await expect(context.enqueuer.enqueue(createEnqueueInput(), session)).rejects.toBe(error)
      await session.abortTransaction().catch(() => undefined)
    } finally {
      await session.endSession()
    }
    await expect(countRows()).resolves.toBe(0)
  })

  test('allows only one concurrent enqueue for a duplicate eventId and rolls back the losing aggregate', async () => {
    const eventId = MockUtils.UUID()
    const aggregateIds = [MockUtils.UUID(), MockUtils.UUID()]
    const insert = async (payload: unknown, index: number) => {
      const session = await mongo.getConnection().startSession()
      try {
        return await session.withTransaction(async () => {
          await aggregateCollection().insertOne({ id: aggregateIds[index], value: `order-${index}` }, { session })
          return context.enqueuer.enqueue(
            createEnqueueInput({ eventId, aggregateId: aggregateIds[index], payload }),
            session
          )
        })
      } finally {
        await session.endSession()
      }
    }
    const results = await Promise.allSettled([insert({ value: 1 }, 0), insert({ value: 2 }, 1)])
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
    expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
      status: 'rejected',
      reason: expect.any(ApiConflictException)
    })
    await expect(countRows()).resolves.toBe(1)
    await expect(aggregateCollection().countDocuments()).resolves.toBe(1)
  })
})

describe(TransactionalOutboxMongoRepository.name, () => {
  describe('claimPending', () => {
    test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
      'rejects invalid limit %p before querying',
      async (limit) => {
        await TestUtils.expectZodError(
          () => context.repository.claimPending(claimInput({ limit })),
          (issues) => expect(issues.map(({ path }) => path)).toContain('limit')
        )
      }
    )

    test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
      'rejects invalid leaseSeconds %p before querying',
      async (leaseSeconds) => {
        await TestUtils.expectZodError(
          () => context.repository.claimPending(claimInput({ leaseSeconds })),
          (issues) => expect(issues.map(({ path }) => path)).toContain('leaseSeconds')
        )
      }
    )

    test('rejects invalid claim shapes, empty queues, and unknown keys', async () => {
      await TestUtils.expectZodError(
        () => context.repository.claimPending({} as OutboxClaimInput),
        (issues) => expect(issues.map(({ path }) => path)).toEqual(['limit', 'leaseSeconds'])
      )
      await TestUtils.expectZodError(
        () => context.repository.claimPending({ ...claimInput(), extra: true } as OutboxClaimInput),
        (issues) => expect(issues.length).toBeGreaterThan(0)
      )
      await expect(context.repository.claimPending(claimInput())).resolves.toEqual({ events: [] })
    })

    test('claims only due pending or expired processing rows below maxAttempts', async () => {
      const duePending = await createSeedRow({
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: 0,
        claimToken: null,
        leaseUntil: null,
        nextAttemptAt: past(),
        occurredAt: new Date('2020-01-01T00:00:00.000Z')
      })
      const expired = await createSeedRow({
        status: TransactionOutboxStatusEnum.PROCESSING,
        attempts: 1,
        leaseUntil: past(),
        occurredAt: new Date('2021-01-01T00:00:00.000Z')
      })
      const pendingFuture = await createSeedRow({
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: 0,
        claimToken: null,
        leaseUntil: null,
        nextAttemptAt: future()
      })
      const active = await createSeedRow({ status: TransactionOutboxStatusEnum.PROCESSING, leaseUntil: future() })
      const exhausted = await createSeedRow({
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: MAX_ATTEMPTS,
        claimToken: null,
        leaseUntil: null
      })
      const published = await createSeedRow({
        status: TransactionOutboxStatusEnum.PUBLISHED,
        claimToken: null,
        leaseUntil: null,
        publishedAt: new Date()
      })
      const failed = await createSeedRow({
        status: TransactionOutboxStatusEnum.FAILED,
        failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
        claimToken: null,
        leaseUntil: null
      })

      const { events } = await context.repository.claimPending(claimInput({ limit: 10, leaseSeconds: 30 }))
      expect(events.map(({ eventId }) => eventId)).toEqual([duePending.eventId, expired.eventId])
      expect(events.every(({ status }) => status === TransactionOutboxStatusEnum.PROCESSING)).toBe(true)
      expect(events.every(({ leaseUntil }) => leaseUntil.getTime() > Date.now())).toBe(true)
      expect(new Set(events.map(({ claimToken }) => claimToken)).size).toBe(1)
      await expect(readRow(duePending.id)).resolves.toMatchObject({
        attempts: 1,
        status: TransactionOutboxStatusEnum.PROCESSING
      })
      await expect(readRow(expired.id)).resolves.toMatchObject({
        attempts: 2,
        status: TransactionOutboxStatusEnum.PROCESSING
      })
      for (const untouched of [pendingFuture, active, exhausted, published, failed]) {
        await expect(readRow(untouched.id)).resolves.toMatchObject({
          status: untouched.status,
          attempts: untouched.attempts
        })
      }
    })

    test('uses the requested batch limit and returns claimed events ordered by occurredAt then id', async () => {
      const rows = await Promise.all([
        createSeedRow({
          id: '00000000-0000-4000-8000-000000000001',
          status: TransactionOutboxStatusEnum.PENDING,
          attempts: 0,
          claimToken: null,
          leaseUntil: null,
          nextAttemptAt: new Date('2022-01-01T00:00:00.000Z'),
          occurredAt: new Date('2022-01-03T00:00:00.000Z')
        }),
        createSeedRow({
          id: '00000000-0000-4000-8000-000000000002',
          status: TransactionOutboxStatusEnum.PENDING,
          attempts: 0,
          claimToken: null,
          leaseUntil: null,
          nextAttemptAt: new Date('2022-01-01T00:00:00.000Z'),
          occurredAt: new Date('2022-01-01T00:00:00.000Z')
        }),
        createSeedRow({
          id: '00000000-0000-4000-8000-000000000003',
          status: TransactionOutboxStatusEnum.PENDING,
          attempts: 0,
          claimToken: null,
          leaseUntil: null,
          nextAttemptAt: new Date('2022-01-01T00:00:00.000Z'),
          occurredAt: new Date('2022-01-02T00:00:00.000Z')
        })
      ])
      const first = await context.repository.claimPending(claimInput({ limit: 2 }))
      expect(first.events).toHaveLength(2)
      expect(first.events.map(({ id }) => id)).toEqual([rows[1].id, rows[0].id])
      const second = await context.repository.claimPending(claimInput({ limit: 2 }))
      expect(second.events).toHaveLength(1)
      expect(second.events[0].id).toBe(rows[2].id)
    })

    test('claims at exact due and lease boundaries', async () => {
      const row = await createSeedRow({
        status: TransactionOutboxStatusEnum.PROCESSING,
        nextAttemptAt: past(),
        leaseUntil: past()
      })
      await context.model.updateOne({ id: row.id }, [{ $set: { nextAttemptAt: '$$NOW', leaseUntil: '$$NOW' } }], {
        updatePipeline: true
      })
      await expect(context.repository.claimPending(claimInput({ limit: 1 }))).resolves.toMatchObject({
        events: [expect.objectContaining({ eventId: row.eventId })]
      })
    })

    test('defers a claimed document that fails the output schema without logging its payload', async () => {
      const row = await createSeedRow({
        eventId: 'not-a-uuid',
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: 0,
        claimToken: null,
        leaseUntil: null,
        payload: { secret: 'payload-must-not-be-in-the-error' }
      })

      await expect(context.repository.claimPending(claimInput({ limit: 1 }))).resolves.toEqual({ events: [] })
      const deferred = await readRow(row.id)
      expect(deferred).toMatchObject({
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: 1,
        claimToken: null,
        leaseUntil: null
      })
      expect(deferred?.lastError).toContain('eventId')
      expect(deferred?.lastError).not.toContain('payload-must-not-be-in-the-error')
      expect(context.lifecycleSignals).toEqual([])
    })

    test('uses bounded exponential backoff when deferring invalid claimed documents', async () => {
      const backoffRepository = new TransactionalOutboxMongoRepository(eventEmitter(), context.model, context.logger, {
        maxAttempts: 10
      })
      const rows = await Promise.all(
        Array.from({ length: 5 }, (_, attempts) =>
          createSeedRow({
            eventId: `invalid-event-${attempts}`,
            status: TransactionOutboxStatusEnum.PENDING,
            attempts,
            claimToken: null,
            leaseUntil: null,
            nextAttemptAt: past()
          })
        )
      )

      await expect(backoffRepository.claimPending(claimInput({ limit: rows.length }))).resolves.toEqual({ events: [] })

      const expectedDelaysMs = [60_000, 120_000, 240_000, 480_000, 900_000]
      for (let index = 0; index < rows.length; index++) {
        const deferred = await readRow(rows[index].id)
        expect(deferred?.attempts).toBe(rows[index].attempts + 1)
        expect(deferred?.status).toBe(TransactionOutboxStatusEnum.PENDING)
        expect(deferred!.nextAttemptAt.getTime() - deferred!.updatedAt.getTime()).toBe(expectedDelaysMs[index])
      }
    })

    test('logs and leaves a claimed malformed document leased when its ID is missing', async () => {
      const eventId = `invalid-id-${MockUtils.UUID()}`
      await context.model.collection.insertOne({
        eventId,
        eventType: 'orders.created',
        aggregateType: null,
        aggregateId: null,
        payload: { secret: true },
        status: TransactionOutboxStatusEnum.PENDING,
        failureKind: null,
        attempts: 0,
        lastError: null,
        occurredAt: past(),
        nextAttemptAt: past(),
        claimToken: null,
        leaseUntil: null,
        createdAt: past(),
        updatedAt: past(),
        publishedAt: null
      })

      await expect(context.repository.claimPending(claimInput({ limit: 1 }))).resolves.toEqual({ events: [] })
      const row = await context.model.collection.findOne({ eventId })
      expect(row).toMatchObject({ status: TransactionOutboxStatusEnum.PROCESSING, attempts: 1 })
      expect(row?.claimToken).toEqual(expect.any(String))
      const logged = TestUtils.getMockCalls<ILoggerAdapter>(context.logger)(`error`).first().params(0)
      expect(logged.parameters.code).toBe('OUTBOX_CLAIM_INVALID_ROW')
    })

    test('keeps the claim result when deferring an invalid row fails', async () => {
      const row = await createSeedRow({
        eventId: 'invalid-event-for-defer',
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: 0,
        claimToken: null,
        leaseUntil: null
      })
      const error = TestUtils.thirdPartyError('defer invalid row failed')
      TestUtils.spyOn(context.model, 'findOneAndUpdate').mockReturnValue({
        lean: () => Promise.reject(error)
      } as never)

      await expect(context.repository.claimPending(claimInput({ limit: 1 }))).resolves.toEqual({ events: [] })
      const loggedCodes = TestUtils.getMockCalls<ILoggerAdapter>(context.logger)(`error`)
        .all()
        .map(([logged]) => (logged as ApiInternalServerException).parameters.code)
      expect(loggedCodes).toContain('OUTBOX_DEFER_INVALID_ROW_FAILED')
      await expect(readRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PROCESSING,
        claimToken: expect.any(String)
      })
    })

    test('reclaims an expired lease with a fresh token and prevents stale-token completion', async () => {
      const row = await createSeedRow({ status: TransactionOutboxStatusEnum.PROCESSING, leaseUntil: past() })
      const oldToken = row.claimToken!
      const claimed = await context.repository.claimPending(claimInput({ limit: 1 }))
      expect(claimed.events).toHaveLength(1)
      const newToken = claimed.events[0].claimToken
      expect(newToken).not.toBe(oldToken)
      await expect(context.repository.markPublished(markPublishedInput(row.eventId, oldToken))).resolves.toEqual({
        updated: false
      })
      await expect(readRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PROCESSING,
        claimToken: newToken
      })
      await expect(context.repository.markPublished(markPublishedInput(row.eventId, newToken))).resolves.toMatchObject({
        updated: true
      })
    })

    test('concurrent workers never receive the same row and claim all available work', async () => {
      const rows = await Promise.all(
        Array.from({ length: 4 }, () =>
          createSeedRow({
            status: TransactionOutboxStatusEnum.PENDING,
            attempts: 0,
            claimToken: null,
            leaseUntil: null,
            nextAttemptAt: past()
          })
        )
      )
      const claims = await Promise.all([
        context.repository.claimPending(claimInput({ limit: 2 })),
        context.repository.claimPending(claimInput({ limit: 2 }))
      ])
      const events = claims.flatMap(({ events: batch }) => batch)
      expect(new Set(events.map(({ id }) => id)).size).toBe(events.length)
      expect(events).toHaveLength(rows.length)
      expect(new Set(events.map(({ claimToken }) => claimToken)).size).toBeGreaterThanOrEqual(1)
    })

    test('one of two workers claims a single eligible row', async () => {
      const row = await createSeedRow({
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: 0,
        claimToken: null,
        leaseUntil: null
      })
      const results = await Promise.all([
        context.repository.claimPending(claimInput({ limit: 1 })),
        context.repository.claimPending(claimInput({ limit: 1 }))
      ])
      const claimed = results.flatMap(({ events }) => events)
      expect(claimed).toHaveLength(1)
      expect(claimed[0].eventId).toBe(row.eventId)
    })
  })

  describe('markPublished', () => {
    test('validates required and malformed inputs before updating', async () => {
      const row = await createSeedRow()
      await TestUtils.expectZodError(
        () => context.repository.markPublished({} as OutboxMarkPublishedInput),
        (issues) => expect(issues.map(({ path }) => path)).toEqual(['eventId', 'claimToken'])
      )
      await TestUtils.expectZodError(
        () => context.repository.markPublished(markPublishedInput('not-a-uuid', row.claimToken!)),
        (issues) => expect(issues.map(({ path }) => path)).toContain('eventId')
      )
      await TestUtils.expectZodError(
        () =>
          context.repository.markPublished(
            markPublishedInput(row.eventId, row.claimToken!, { publishedAt: new Date(Number.NaN) })
          ),
        (issues) => expect(issues.map(({ path }) => path)).toContain('publishedAt')
      )
      await expect(readRow(row.id)).resolves.toMatchObject({ status: TransactionOutboxStatusEnum.PROCESSING })
    })

    test('publishes only for a matching token, persists the timestamp, and emits one lifecycle signal', async () => {
      const row = await createSeedRow()
      const publishedAt = new Date('2022-03-04T05:06:07.000Z')
      await expect(
        context.repository.markPublished(markPublishedInput(row.eventId, row.claimToken!, { publishedAt }))
      ).resolves.toEqual({
        updated: true,
        publishedAt
      })
      await expect(readRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PUBLISHED,
        publishedAt,
        claimToken: null,
        leaseUntil: null
      })
      expect(context.lifecycleSignals).toContainEqual(
        expect.objectContaining({
          event: TransactionOutboxLifecycleEventEnum.PUBLISHED,
          payload: expect.objectContaining({ outboxId: row.id, eventId: row.eventId, publishedAt })
        })
      )
      await expect(context.repository.markPublished(markPublishedInput(row.eventId, row.claimToken!))).resolves.toEqual(
        {
          updated: false
        }
      )
      expect(
        context.lifecycleSignals.filter(({ event }) => event === TransactionOutboxLifecycleEventEnum.PUBLISHED)
      ).toHaveLength(1)
    })

    test('uses Mongo server time when publishedAt is omitted', async () => {
      const row = await createSeedRow()
      const result = await context.repository.markPublished(markPublishedInput(row.eventId, row.claimToken!))
      expect(result.updated).toBe(true)
      if (!result.updated) TestUtils.fail('expected published update')
      expect(result.publishedAt).toBeInstanceOf(Date)
      await expect(readRow(row.id)).resolves.toMatchObject({ publishedAt: result.publishedAt })
    })

    test.each(['wrong token', 'missing event'])('does not emit or change data for %s', async (which) => {
      const row = await createSeedRow()
      const eventId = which === 'missing event' ? MockUtils.UUID() : row.eventId
      const token = which === 'wrong token' ? MockUtils.UUID() : row.claimToken!
      await expect(context.repository.markPublished(markPublishedInput(eventId, token))).resolves.toEqual({
        updated: false
      })
      await expect(readRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PROCESSING,
        claimToken: row.claimToken
      })
      expect(context.lifecycleSignals).toEqual([])
      expect(context.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: expect.objectContaining({ code: 'OUTBOX_PUBLISHED_CLAIM_LOST' }) })
      )
    })
  })

  describe('markFailed', () => {
    test('validates required fields, extra keys, and retry timestamps before updating', async () => {
      const row = await createSeedRow()
      await TestUtils.expectZodError(
        () => context.repository.markFailed({} as OutboxMarkFailedInput),
        (issues) => expect(issues.map(({ path }) => path)).toEqual(['eventId', 'error', 'claimToken', 'nextAttemptAt'])
      )
      await TestUtils.expectZodError(
        () => context.repository.markFailed({ ...markFailedInput(row.eventId, row.claimToken!), extra: true } as never),
        (issues) => expect(issues.length).toBeGreaterThan(0)
      )
      await TestUtils.expectZodError(
        () =>
          context.repository.markFailed(markFailedInput(row.eventId, row.claimToken!, { nextAttemptAt: past(10_000) })),
        (issues) => expect(issues.map(({ path }) => path)).toContain('nextAttemptAt')
      )
      await expect(readRow(row.id)).resolves.toMatchObject({ status: TransactionOutboxStatusEnum.PROCESSING })
    })

    test('accepts retry timestamps within clock-skew tolerance', async () => {
      const row = await createSeedRow()
      const now = Date.now()
      TestUtils.spyOn(Date, 'now').mockReturnValue(now)
      const nextAttemptAt = new Date(now - 500)
      const input = markFailedInput(row.eventId, row.claimToken!, { nextAttemptAt })

      await expect(context.repository.markFailed(input)).resolves.toMatchObject({
        updated: true,
        status: TransactionOutboxStatusEnum.PENDING
      })
      await expect(readRow(row.id)).resolves.toMatchObject({ nextAttemptAt })
    })

    test('returns updated false for an event that does not exist', async () => {
      await expect(context.repository.markFailed(markFailedInput(MockUtils.UUID(), MockUtils.UUID()))).resolves.toEqual(
        {
          updated: false
        }
      )
      expect(context.lifecycleSignals).toEqual([])
    })

    test('schedules retry below maxAttempts and preserves current attempt count', async () => {
      const row = await createSeedRow({ attempts: MAX_ATTEMPTS - 1 })
      const input = markFailedInput(row.eventId, row.claimToken!)
      await expect(context.repository.markFailed(input)).resolves.toEqual({
        updated: true,
        status: TransactionOutboxStatusEnum.PENDING,
        currentAttempt: row.attempts
      })
      await expect(readRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: row.attempts,
        failureKind: null,
        lastError: input.error,
        nextAttemptAt: input.nextAttemptAt,
        claimToken: null,
        leaseUntil: null
      })
      expect(context.lifecycleSignals).toContainEqual(
        expect.objectContaining({
          event: TransactionOutboxLifecycleEventEnum.RETRY_SCHEDULED,
          payload: expect.objectContaining({
            outboxId: row.id,
            eventId: row.eventId,
            nextAttemptAt: input.nextAttemptAt
          })
        })
      )
    })

    test('terminalizes at maxAttempts without advancing nextAttemptAt', async () => {
      const row = await createSeedRow({ attempts: MAX_ATTEMPTS })
      const input = markFailedInput(row.eventId, row.claimToken!)
      await expect(context.repository.markFailed(input)).resolves.toEqual({
        updated: true,
        status: TransactionOutboxStatusEnum.FAILED,
        currentAttempt: MAX_ATTEMPTS
      })
      await expect(readRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.FAILED,
        failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
        lastError: input.error,
        nextAttemptAt: row.nextAttemptAt,
        claimToken: null,
        leaseUntil: null
      })
      expect(context.lifecycleSignals).toContainEqual(
        expect.objectContaining({
          event: TransactionOutboxLifecycleEventEnum.EXHAUSTED,
          payload: expect.objectContaining({ outboxId: row.id, eventId: row.eventId, attempts: MAX_ATTEMPTS })
        })
      )
    })

    test('persists errors up to the limit and rejects overlong/invalid inputs', async () => {
      const row = await createSeedRow()
      const error = 'x'.repeat(2_000)
      await expect(
        context.repository.markFailed(markFailedInput(row.eventId, row.claimToken!, { error }))
      ).resolves.toMatchObject({ updated: true })
      await expect(readRow(row.id)).resolves.toMatchObject({ lastError: error })
      await TestUtils.expectZodError(
        () =>
          context.repository.markFailed(markFailedInput(row.eventId, MockUtils.UUID(), { error: 'x'.repeat(2_001) })),
        (issues) => expect(issues.map(({ path }) => path)).toContain('error')
      )
      await TestUtils.expectZodError(
        () => context.repository.markFailed(markFailedInput('bad', MockUtils.UUID())),
        (issues) => expect(issues.map(({ path }) => path)).toContain('eventId')
      )
    })

    test('does not update or emit after losing the claim', async () => {
      const row = await createSeedRow()
      await expect(context.repository.markFailed(markFailedInput(row.eventId, MockUtils.UUID()))).resolves.toEqual({
        updated: false
      })
      await expect(readRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PROCESSING,
        claimToken: row.claimToken
      })
      expect(context.lifecycleSignals).toEqual([])
      expect(context.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: expect.objectContaining({ code: 'OUTBOX_FAILED_CLAIM_LOST' }) })
      )
    })
  })

  describe('markPermanentFailure', () => {
    test('validates required fields and malformed identifiers before updating', async () => {
      const row = await createSeedRow()
      await TestUtils.expectZodError(
        () => context.repository.markPermanentFailure({} as OutboxMarkPermanentFailureInput),
        (issues) => expect(issues.map(({ path }) => path)).toEqual(['eventId', 'error', 'claimToken'])
      )
      await TestUtils.expectZodError(
        () => context.repository.markPermanentFailure(markPermanentFailureInput('not-a-uuid', row.claimToken!)),
        (issues) => expect(issues.map(({ path }) => path)).toContain('eventId')
      )
      await TestUtils.expectZodError(
        () => context.repository.markPermanentFailure(markPermanentFailureInput(row.eventId, 'not-a-uuid')),
        (issues) => expect(issues.map(({ path }) => path)).toContain('claimToken')
      )
      await expect(readRow(row.id)).resolves.toMatchObject({ status: TransactionOutboxStatusEnum.PROCESSING })
    })

    test('marks permanent failure without consuming another attempt and emits its signal', async () => {
      const row = await createSeedRow({ attempts: 2 })
      const input = markPermanentFailureInput(row.eventId, row.claimToken!)
      await expect(context.repository.markPermanentFailure(input)).resolves.toEqual({
        updated: true,
        failureKind: TransactionOutboxFailureKindEnum.PERMANENT
      })
      await expect(readRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.FAILED,
        failureKind: TransactionOutboxFailureKindEnum.PERMANENT,
        attempts: row.attempts,
        lastError: input.error,
        claimToken: null,
        leaseUntil: null
      })
      expect(context.lifecycleSignals).toContainEqual(
        expect.objectContaining({
          event: TransactionOutboxLifecycleEventEnum.PERMANENT_FAILURE,
          payload: expect.objectContaining({ outboxId: row.id, eventId: row.eventId, attempts: row.attempts })
        })
      )
    })

    test('does not update or emit for a stale claim and validates input', async () => {
      const row = await createSeedRow()
      await expect(
        context.repository.markPermanentFailure(markPermanentFailureInput(row.eventId, MockUtils.UUID()))
      ).resolves.toEqual({ updated: false })
      await TestUtils.expectZodError(
        () =>
          context.repository.markPermanentFailure(
            markPermanentFailureInput(row.eventId, row.claimToken!, { error: 'x'.repeat(2_001) })
          ),
        (issues) => expect(issues.map(({ path }) => path)).toContain('error')
      )
      await expect(readRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PROCESSING,
        claimToken: row.claimToken
      })
      expect(context.lifecycleSignals).toEqual([])
      expect(context.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: expect.objectContaining({ code: 'OUTBOX_PERMANENT_FAILURE_CLAIM_LOST' }) })
      )
    })
  })

  test('keeps persisted transitions when a synchronous lifecycle listener throws', async () => {
    const row = await createSeedRow()
    context.emitter.on(TransactionOutboxLifecycleEventEnum.PUBLISHED, () => {
      throw TestUtils.thirdPartyError('listener failure')
    })
    await expect(
      context.repository.markPublished(markPublishedInput(row.eventId, row.claimToken!))
    ).resolves.toMatchObject({
      updated: true
    })
    await expect(readRow(row.id)).resolves.toMatchObject({ status: TransactionOutboxStatusEnum.PUBLISHED })
    expect(context.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ code: 'OUTBOX_EMIT_EVENT_FAILED' }) })
    )
  })
})

describe(TransactionalOutboxMongoSweeperRepository.name, () => {
  test('terminalizes exhausted pending and expired processing records in bounded batches', async () => {
    const first = await createSeedRow({
      status: TransactionOutboxStatusEnum.PENDING,
      attempts: MAX_ATTEMPTS,
      claimToken: null,
      leaseUntil: null,
      lastError: null
    })
    const second = await createSeedRow({
      status: TransactionOutboxStatusEnum.PROCESSING,
      attempts: MAX_ATTEMPTS,
      leaseUntil: past(),
      lastError: 'existing failure'
    })
    const third = await createSeedRow({
      status: TransactionOutboxStatusEnum.PENDING,
      attempts: MAX_ATTEMPTS,
      claimToken: null,
      leaseUntil: null
    })
    const active = await createSeedRow({
      status: TransactionOutboxStatusEnum.PROCESSING,
      attempts: MAX_ATTEMPTS,
      leaseUntil: future()
    })
    const underLimit = await createSeedRow({
      status: TransactionOutboxStatusEnum.PENDING,
      attempts: MAX_ATTEMPTS - 1,
      claimToken: null,
      leaseUntil: null
    })
    const published = await createSeedRow({
      status: TransactionOutboxStatusEnum.PUBLISHED,
      attempts: MAX_ATTEMPTS,
      claimToken: null,
      leaseUntil: null,
      publishedAt: new Date()
    })
    const failed = await createSeedRow({
      status: TransactionOutboxStatusEnum.FAILED,
      attempts: MAX_ATTEMPTS,
      failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
      claimToken: null,
      leaseUntil: null
    })

    const firstBatch = await context.sweeper.sweepExhausted()
    const secondBatch = await context.sweeper.sweepExhausted()
    expect(firstBatch).toHaveLength(SWEEP_BATCH_SIZE)
    expect(secondBatch).toHaveLength(1)
    const swept = [...firstBatch, ...secondBatch]
    expect(swept.map(({ outboxId }) => outboxId).sort()).toEqual([first.id, second.id, third.id].sort())
    await expect(readRow(first.id)).resolves.toMatchObject({
      status: TransactionOutboxStatusEnum.FAILED,
      failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
      lastError: TransactionalOutboxUtils.SWEPT_LAST_ERROR,
      claimToken: null,
      leaseUntil: null
    })
    await expect(readRow(second.id)).resolves.toMatchObject({
      status: TransactionOutboxStatusEnum.FAILED,
      failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
      lastError: 'existing failure'
    })
    for (const untouched of [active, underLimit, published, failed]) {
      await expect(readRow(untouched.id)).resolves.toMatchObject({ status: untouched.status })
    }
    expect(
      context.lifecycleSignals.filter(({ event }) => event === TransactionOutboxLifecycleEventEnum.EXHAUSTED)
    ).toHaveLength(3)
    await expect(context.sweeper.sweepExhausted()).resolves.toEqual([])
    expect(
      context.lifecycleSignals.filter(({ event }) => event === TransactionOutboxLifecycleEventEnum.EXHAUSTED)
    ).toHaveLength(3)
  })

  test('concurrent sweepers terminalize and emit each eligible record once', async () => {
    const rows = await Promise.all(
      Array.from({ length: 4 }, () =>
        createSeedRow({
          status: TransactionOutboxStatusEnum.PENDING,
          attempts: MAX_ATTEMPTS,
          claimToken: null,
          leaseUntil: null
        })
      )
    )
    const competing = new TransactionalOutboxMongoSweeperRepository(eventEmitter(), context.model, context.logger, {
      maxAttempts: MAX_ATTEMPTS,
      batchSize: 4
    })
    const results = await Promise.all([context.sweeper.sweepExhausted(), competing.sweepExhausted()])
    const ids = results.flatMap((batch) => batch.map(({ outboxId }) => outboxId))
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.sort()).toEqual(rows.map(({ id }) => id).sort())
    expect(
      context.lifecycleSignals.filter(({ event }) => event === TransactionOutboxLifecycleEventEnum.EXHAUSTED)
    ).toHaveLength(rows.length)
  })

  test('worker completion and the sweeper race to one terminal transition', async () => {
    const row = await createSeedRow({
      status: TransactionOutboxStatusEnum.PROCESSING,
      attempts: MAX_ATTEMPTS,
      leaseUntil: past()
    })
    const [failed, swept] = await Promise.all([
      context.repository.markFailed(markFailedInput(row.eventId, row.claimToken!)),
      context.sweeper.sweepExhausted()
    ])
    await expect(readRow(row.id)).resolves.toMatchObject({
      status: TransactionOutboxStatusEnum.FAILED,
      failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED
    })
    expect(Number(failed.updated) + swept.length).toBe(1)
    expect(
      context.lifecycleSignals.filter(({ event }) => event === TransactionOutboxLifecycleEventEnum.EXHAUSTED)
    ).toHaveLength(1)
  })

  test('preserves the sweep when a synchronous EXHAUSTED listener throws', async () => {
    const row = await createSeedRow({
      status: TransactionOutboxStatusEnum.PENDING,
      attempts: MAX_ATTEMPTS,
      claimToken: null,
      leaseUntil: null
    })
    context.emitter.on(TransactionOutboxLifecycleEventEnum.EXHAUSTED, () => {
      throw TestUtils.thirdPartyError('sweeper listener failure')
    })
    await expect(context.sweeper.sweepExhausted()).resolves.toEqual([
      { outboxId: row.id, eventId: row.eventId, attempts: row.attempts }
    ])
    await expect(readRow(row.id)).resolves.toMatchObject({ status: TransactionOutboxStatusEnum.FAILED })
    expect(context.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ code: 'OUTBOX_EMIT_EVENT_FAILED' }) })
    )
  })
})

describe('Transactional outbox Mongo schema and migration', () => {
  test('migration creates the expected unique and operational indexes', async () => {
    const indexes = await context.model.collection.listIndexes().toArray()
    const byName = new Map(indexes.map((index) => [index.name, index]))
    expect(byName.get(TransactionalOutboxUtils.EVENT_ID_UNIQUE_CONSTRAINT)).toMatchObject({
      key: { eventId: 1 },
      unique: true
    })
    expect(byName.get(TransactionalOutboxUtils.ID_UNIQUE_INDEX)).toMatchObject({ key: { id: 1 }, unique: true })
    expect(byName.get(TransactionalOutboxUtils.CLAIMABLE_INDEX)).toMatchObject({
      key: { status: 1, nextAttemptAt: 1, id: 1 }
    })
    expect(byName.get(TransactionalOutboxUtils.CLAIM_TOKEN_INDEX)).toMatchObject({ key: { claimToken: 1 } })
    expect(byName.get(TransactionalOutboxUtils.SWEEPABLE_INDEX)).toMatchObject({
      key: { status: 1, attempts: 1, leaseUntil: 1 }
    })
    expect(byName.get(TransactionalOutboxUtils.AGGREGATE_INDEX)).toMatchObject({
      key: { aggregateType: 1, aggregateId: 1, createdAt: 1 }
    })
  })

  test('persists empty object payloads because the Mongoose schema disables minimization', async () => {
    const input = createEnqueueInput({ payload: {} })
    const session = await mongo.getConnection().startSession()
    const id = await (async () => {
      try {
        session.startTransaction()
        const { id: insertedId } = await context.enqueuer.enqueue(input, session)
        await session.commitTransaction()
        return insertedId
      } finally {
        await session.endSession()
      }
    })()
    const raw = await context.model.collection.findOne({ id })
    expect(raw).toHaveProperty('payload', {})
    await expect(readRow(id)).resolves.toMatchObject({ payload: {} })
  })
})
