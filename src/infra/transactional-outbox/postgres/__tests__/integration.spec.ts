/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import { EventEmitter2 } from '@nestjs/event-emitter'
import type { EntityManager, QueryDeepPartialEntity } from 'typeorm'
import { BaseEntity, EntitySchema, QueryFailedError } from 'typeorm'

import type {
  TransactionalOutboxPostgresModel,
  TransactionalOutboxPostgresModelRepository
} from '@/infra/database/postgres/schemas/transactional-outbox'
import { TransactionalOutboxSchema } from '@/infra/database/postgres/schemas/transactional-outbox'
import type { ILoggerAdapter } from '@/infra/logger'
import { SnakeNamingStrategy } from '@/infra/repository/utils'
import { InProcessEventEmitterService } from '@/libs/event-emitter/service'
import { ApiBadRequestException, ApiConflictException, ApiInternalServerException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import type { MockInfraOutput } from '@/utils/test'
import { MockInfraUtils, MockUtils, TestUtils } from '@/utils/test'
import { TestPostgresContainer } from '@/utils/test/e2e'
import { UUIDUtils } from '@/utils/uuid'

import type {
  ITransactionalOutboxEnqueuerAdapter,
  ITransactionalOutboxRepository,
  ITransactionalOutboxSweeperAdapter
} from '../../adapter'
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
import { TransactionalOutboxPostgresEnqueuer } from '../enqueue'
import { TransactionalOutboxPostgresRepository } from '../repository'
import { TransactionalOutboxPostgresSweeperRepository } from '../sweeper'

const MAX_ATTEMPTS = 3
const SWEEP_BATCH_SIZE = 2

class OutboxTestAggregate extends BaseEntity {
  id!: string

  value!: string
}

const OutboxTestAggregateSchema = new EntitySchema<OutboxTestAggregate>({
  name: 'OutboxTestAggregate',
  target: OutboxTestAggregate,
  tableName: 'transactional_outbox_test_aggregates',
  columns: {
    id: { type: 'uuid', primary: true },
    value: { type: 'text' }
  }
})

const postgres = new TestPostgresContainer((container) => ({
  type: 'postgres',
  url: container.getConnectionUri(),
  entities: [TransactionalOutboxSchema, OutboxTestAggregateSchema],
  synchronize: true,
  logging: false,
  namingStrategy: new SnakeNamingStrategy()
}))

type SeedOutboxRow = {
  id: string
  eventId: string
  eventType: string
  aggregateType: string | null
  aggregateId: string | null
  payload: unknown
  status: TransactionOutboxStatusEnum
  failureKind: TransactionOutboxFailureKindEnum | null
  attempts: number
  lastError: string | null
  occurredAt: Date
  nextAttemptAt: Date
  claimToken: string | null
  leaseUntil: Date | null
  publishedAt: Date | null
}

type LifecycleSignal = { event: string; payload: unknown }
type IntegrationContext = {
  logger: MockInfraOutput<ILoggerAdapter>
  emitter: EventEmitter2
  lifecycleSignals: LifecycleSignal[]
  enqueuer: ITransactionalOutboxEnqueuerAdapter
  repository: ITransactionalOutboxRepository
  sweeper: ITransactionalOutboxSweeperAdapter
  nativeRepository: TransactionalOutboxPostgresModelRepository
}

let context: IntegrationContext

const past = (): Date => new Date(Date.now() - 60_000)
const future = (): Date => new Date(Date.now() + 60_000)
const outboxTable = () => postgres.getNativeRepository(TransactionalOutboxSchema)
const aggregateTable = () => postgres.getNativeRepository(OutboxTestAggregateSchema)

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
    publishedAt: null,
    ...overrides
  }

  await context.nativeRepository.insert(row as QueryDeepPartialEntity<TransactionalOutboxPostgresModel>)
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
    overrides: {
      eventId,
      claimToken,
      error: 'temporary publish failure',
      nextAttemptAt: future(),
      ...overrides
    }
  })

const markPermanentFailureInput = (
  eventId: string,
  claimToken: string,
  overrides: Partial<OutboxMarkPermanentFailureInput> = {}
): OutboxMarkPermanentFailureInput =>
  Schema.mock(OutboxMarkPermanentFailureSchema).generate({
    overrides: { eventId, claimToken, error: 'permanent publish failure', ...overrides }
  })

const invalidPublishedInputs: Array<[string, Partial<OutboxMarkPublishedInput>, keyof OutboxMarkPublishedInput]> = [
  ['invalid eventId', { eventId: 'not-a-uuid' }, 'eventId'],
  ['invalid claimToken', { claimToken: 'not-a-uuid' }, 'claimToken'],
  ['invalid publishedAt', { publishedAt: new Date(Number.NaN) }, 'publishedAt']
]

const invalidFailedInputs: Array<[string, Partial<OutboxMarkFailedInput>, keyof OutboxMarkFailedInput]> = [
  ['invalid eventId', { eventId: 'not-a-uuid' }, 'eventId'],
  ['invalid claimToken', { claimToken: 'not-a-uuid' }, 'claimToken'],
  ['blank error', { error: '   ' }, 'error']
]

const invalidPermanentFailureInputs: Array<
  [string, Partial<OutboxMarkPermanentFailureInput>, keyof OutboxMarkPermanentFailureInput]
> = [
  ['invalid eventId', { eventId: 'not-a-uuid' }, 'eventId'],
  ['invalid claimToken', { claimToken: 'not-a-uuid' }, 'claimToken'],
  ['blank error', { error: '   ' }, 'error'],
  ['long error', { error: 'x'.repeat(2_001) }, 'error']
]

const readOutboxRow = (id: string) => outboxTable().findOneByOrFail({ id })

beforeAll(async () => {
  await postgres.start()
})

beforeEach(() => {
  const logger = MockInfraUtils.Logger()
  const emitter = new EventEmitter2()
  const lifecycleSignals: LifecycleSignal[] = []
  emitter.onAny((eventName, ...args) => {
    lifecycleSignals.push({ event: String(eventName), payload: args[0] })
  })
  const event = new InProcessEventEmitterService(emitter)
  const nativeRepository = outboxTable() as unknown as TransactionalOutboxPostgresModelRepository

  context = {
    logger,
    emitter,
    lifecycleSignals,
    enqueuer: new TransactionalOutboxPostgresEnqueuer(),
    repository: new TransactionalOutboxPostgresRepository(event, nativeRepository, logger, {
      maxAttempts: MAX_ATTEMPTS
    }),
    sweeper: new TransactionalOutboxPostgresSweeperRepository(event, nativeRepository, logger, {
      maxAttempts: MAX_ATTEMPTS,
      batchSize: SWEEP_BATCH_SIZE
    }),
    nativeRepository
  }
})

afterEach(async () => {
  await aggregateTable().clear()
  await outboxTable().clear()
  context.emitter.removeAllListeners()
  TestUtils.restoreMocks()
})

afterAll(async () => {
  await postgres.close()
})

describe(TransactionalOutboxPostgresEnqueuer.name, () => {
  test('when enqueue input is missing, should report every required validation issue before persistence', async () => {
    await TestUtils.expectZodError(
      () => context.enqueuer.enqueue({} as OutboxEnqueueInput, postgres.getDataSource().manager),
      (issues) => {
        expect(issues).toEqual([
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<OutboxEnqueueInput>('eventId')
          },
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<OutboxEnqueueInput>('eventType')
          },
          {
            message: 'Invalid input: expected nonoptional, received undefined',
            path: TestUtils.nameOf<OutboxEnqueueInput>('payload')
          }
        ])
      }
    )
    await expect(outboxTable().count()).resolves.toBe(0)
  })

  const invalidEnqueueCases: Array<[string, unknown, keyof OutboxEnqueueInput]> = [
    ['invalid eventId', { eventId: 'not-a-uuid' }, 'eventId'],
    ['blank eventType', { eventType: '   ' }, 'eventType'],
    ['long eventType', { eventType: 'x'.repeat(256) }, 'eventType'],
    ['null aggregateType', { aggregateType: null }, 'aggregateType'],
    ['blank aggregateId', { aggregateId: '   ' }, 'aggregateId'],
    ['invalid occurredAt', { occurredAt: new Date(Number.NaN) }, 'occurredAt']
  ]

  test.each(invalidEnqueueCases)(
    'when %s is invalid, should reject before inserting',
    async (_description, overrides, property) => {
      const invalidInput = { ...createEnqueueInput(), ...(overrides as object) } as OutboxEnqueueInput

      await TestUtils.expectZodError(
        () => context.enqueuer.enqueue(invalidInput, postgres.getDataSource().manager),
        (issues) => expect(issues.map(({ path }) => path)).toContain(TestUtils.nameOf<OutboxEnqueueInput>(property))
      )
      await expect(outboxTable().count()).resolves.toBe(0)
    }
  )

  test('when enqueue input contains an extra key, should reject before inserting', async () => {
    const invalidInput = { ...createEnqueueInput(), unrecognized: true } as OutboxEnqueueInput

    await TestUtils.expectZodError(
      () => context.enqueuer.enqueue(invalidInput, postgres.getDataSource().manager),
      (issues) => expect(issues.length).toBeGreaterThan(0)
    )
    await expect(outboxTable().count()).resolves.toBe(0)
  })

  test('when a valid input is enqueued, should insert an entity and return its generated ID', async () => {
    const input = createEnqueueInput({ eventType: "  orders.created' OR TRUE --  ", occurredAt: undefined })

    const output = await postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(input, manager))

    expect(output).toMatchObject({ eventId: input.eventId, id: expect.any(String) })
    expect(Schema.uuid().safeParse(output.id).success).toBe(true)
    await expect(readOutboxRow(output.id)).resolves.toMatchObject({
      eventId: input.eventId,
      eventType: "orders.created' OR TRUE --",
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      payload: input.payload,
      status: TransactionOutboxStatusEnum.PENDING,
      failureKind: null,
      attempts: 0,
      lastError: null,
      claimToken: null,
      leaseUntil: null,
      publishedAt: null,
      occurredAt: expect.any(Date),
      nextAttemptAt: expect.any(Date),
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date)
    })
    expect(context.lifecycleSignals).toEqual([])

    const [{ dbNow }] = await postgres.getDataSource().query('SELECT clock_timestamp() AS "dbNow"')
    const row = await readOutboxRow(output.id)
    expect(Math.abs(row.occurredAt.getTime() - new Date(dbNow).getTime())).toBeLessThan(5_000)
    expect(Math.abs(row.nextAttemptAt.getTime() - new Date(dbNow).getTime())).toBeLessThan(5_000)
    expect(Math.abs(row.createdAt!.getTime() - new Date(dbNow).getTime())).toBeLessThan(5_000)
    expect(Math.abs(row.updatedAt!.getTime() - new Date(dbNow).getTime())).toBeLessThan(5_000)
  })

  test('when maximum-length event and aggregate identifiers are enqueued, should persist them intact', async () => {
    const input = createEnqueueInput({
      eventType: 'e'.repeat(255),
      aggregateType: 'a'.repeat(255),
      aggregateId: 'b'.repeat(255)
    })
    const output = await postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(input, manager))

    await expect(readOutboxRow(output.id)).resolves.toMatchObject({
      eventType: input.eventType,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId
    })
  })

  test('when occurredAt is provided, should persist it and trim aggregate values', async () => {
    const occurredAt = new Date('2021-02-03T04:05:06.000Z')
    const input = createEnqueueInput({
      eventType: '  orders.created  ',
      aggregateType: '  order  ',
      aggregateId: '  order-123  ',
      occurredAt
    })

    const output = await postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(input, manager))

    await expect(readOutboxRow(output.id)).resolves.toMatchObject({
      eventType: 'orders.created',
      aggregateType: 'order',
      aggregateId: 'order-123',
      occurredAt
    })
  })

  test('when aggregate fields are omitted, should store both as null', async () => {
    const input = createEnqueueInput({ aggregateType: undefined, aggregateId: undefined })
    const output = await postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(input, manager))

    await expect(readOutboxRow(output.id)).resolves.toMatchObject({ aggregateType: null, aggregateId: null })
  })

  test.each([
    ['JSON null', null],
    ['an array', ['order-1', 10]],
    ['a string', 'order-1'],
    ['a number', 42],
    ['a boolean', false]
  ])('when payload is %s, should round-trip through JSONB', async (_description, payload) => {
    const input = createEnqueueInput({ payload })
    const output = await postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(input, manager))

    await expect(readOutboxRow(output.id)).resolves.toMatchObject({ payload })
  })

  test('when only one aggregate field is provided, should reject before insertion', async () => {
    const input = createEnqueueInput({ aggregateId: undefined })

    await expect(
      postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(input, manager))
    ).rejects.toMatchObject({
      name: ApiBadRequestException.name,
      parameters: expect.objectContaining({ code: 'OUTBOX_ENQUEUE_AGGREGATE_PAIR_INVALID' })
    })
    await expect(outboxTable().count()).resolves.toBe(0)
  })

  test('when a manager has no active transaction, should reject without inserting', async () => {
    await expect(
      context.enqueuer.enqueue(createEnqueueInput(), postgres.getDataSource().manager)
    ).rejects.toMatchObject({
      name: ApiInternalServerException.name,
      parameters: expect.objectContaining({ code: 'OUTBOX_ENQUEUE_REQUIRES_ACTIVE_TRANSACTION' })
    })
    await expect(outboxTable().count()).resolves.toBe(0)
  })

  test('when a transaction manager is used after commit, should reject without inserting', async () => {
    let completedManager!: EntityManager
    await postgres.getDataSource().transaction(async (manager) => {
      completedManager = manager
    })

    await expect(context.enqueuer.enqueue(createEnqueueInput(), completedManager)).rejects.toThrow(
      ApiInternalServerException
    )
    await expect(outboxTable().count()).resolves.toBe(0)
  })

  test('when an aggregate write and enqueue share a transaction, should commit both rows', async () => {
    const aggregateId = MockUtils.UUID()
    const input = createEnqueueInput({ aggregateType: 'order', aggregateId })

    const output = await postgres.getDataSource().transaction(async (manager) => {
      await manager.getRepository(OutboxTestAggregateSchema).insert({ id: aggregateId, value: 'new order' })
      return context.enqueuer.enqueue(input, manager)
    })

    await expect(aggregateTable().findOneByOrFail({ id: aggregateId })).resolves.toMatchObject({ value: 'new order' })
    await expect(readOutboxRow(output.id)).resolves.toMatchObject({ eventId: input.eventId, aggregateId })
  })

  test('when an undefined payload is inserted into JSONB, should fail without leaving a row', async () => {
    const input = { ...createEnqueueInput(), payload: undefined } as unknown as OutboxEnqueueInput

    await expect(
      postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(input, manager))
    ).rejects.toBeDefined()
    await expect(outboxTable().count()).resolves.toBe(0)
  })

  test('when payload cannot be represented as JSONB, should roll back without leaving a row', async () => {
    const input = createEnqueueInput({ payload: 1n })

    await expect(
      postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(input, manager))
    ).rejects.toBeDefined()
    await expect(outboxTable().count()).resolves.toBe(0)
  })

  test('when payload contains a circular reference, should roll back without leaving a row', async () => {
    const payload: Record<string, unknown> = {}
    payload.self = payload
    const input = { ...createEnqueueInput(), payload } as OutboxEnqueueInput

    await expect(
      postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(input, manager))
    ).rejects.toBeDefined()
    await expect(outboxTable().count()).resolves.toBe(0)
  })

  test('when a transaction fails after enqueue, should roll back aggregate and outbox rows', async () => {
    const aggregateId = MockUtils.UUID()
    const input = createEnqueueInput({ aggregateType: 'order', aggregateId })
    const rollback = TestUtils.thirdPartyError('rollback aggregate and outbox')

    await expect(
      postgres.getDataSource().transaction(async (manager) => {
        await manager.getRepository(OutboxTestAggregateSchema).insert({ id: aggregateId, value: 'new order' })
        await context.enqueuer.enqueue(input, manager)
        throw rollback
      })
    ).rejects.toBe(rollback)

    await expect(aggregateTable().count()).resolves.toBe(0)
    await expect(outboxTable().count()).resolves.toBe(0)
  })

  test.each(['same payload', 'different payload'])(
    'when eventId is duplicated with %s, should return a conflict without overwriting the first row',
    async (payloadCase) => {
      const eventId = MockUtils.UUID()
      const original = createEnqueueInput({ eventId, payload: { orderId: 'original' } })
      const duplicate = createEnqueueInput({
        eventId,
        payload: payloadCase === 'same payload' ? { orderId: 'original' } : { orderId: 'different' }
      })
      const first = await postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(original, manager))

      await expect(
        postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(duplicate, manager))
      ).rejects.toMatchObject({
        name: ApiConflictException.name,
        parameters: expect.objectContaining({ code: 'OUTBOX_EVENT_ID_ALREADY_ENQUEUED', eventId })
      })
      await expect(outboxTable().count()).resolves.toBe(1)
      await expect(readOutboxRow(first.id)).resolves.toMatchObject({ payload: original.payload })
    }
  )

  test('when concurrent transactions enqueue the same eventId, should commit exactly one aggregate and outbox row', async () => {
    const eventId = MockUtils.UUID()
    const aggregateIds = [MockUtils.UUID(), MockUtils.UUID()]
    const inputs = aggregateIds.map((aggregateId, index) =>
      createEnqueueInput({ eventId, aggregateType: 'order', aggregateId, payload: { orderId: index } })
    )

    const results = await Promise.allSettled(
      inputs.map((input, index) =>
        postgres.getDataSource().transaction(async (manager) => {
          await manager
            .getRepository(OutboxTestAggregateSchema)
            .insert({ id: aggregateIds[index], value: `order-${index}` })
          return context.enqueuer.enqueue(input, manager)
        })
      )
    )

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((result) => result.status === 'rejected')
    expect(rejected).toMatchObject({ status: 'rejected', reason: expect.any(ApiConflictException) })
    await expect(outboxTable().count()).resolves.toBe(1)
    await expect(aggregateTable().count()).resolves.toBe(1)
  })

  test('when the generated primary key collides, should propagate the database error without mislabeling it', async () => {
    const conflictingId = MockUtils.UUID()
    await createSeedRow({ id: conflictingId })
    TestUtils.spyOn(UUIDUtils, 'v4').mockReturnValue(conflictingId)

    await expect(
      postgres.getDataSource().transaction((manager) => context.enqueuer.enqueue(createEnqueueInput(), manager))
    ).rejects.toBeInstanceOf(QueryFailedError)
  })
})

describe(TransactionalOutboxPostgresRepository.name, () => {
  describe('claimPending', () => {
    test('when claim input is missing, should report all required validation issues', async () => {
      await TestUtils.expectZodError(
        () => context.repository.claimPending({} as OutboxClaimInput),
        (issues) => {
          expect(issues).toEqual([
            {
              message: 'Invalid input: expected number, received undefined',
              path: TestUtils.nameOf<OutboxClaimInput>('limit')
            },
            {
              message: 'Invalid input: expected number, received undefined',
              path: TestUtils.nameOf<OutboxClaimInput>('leaseSeconds')
            }
          ])
        }
      )
    })

    test.each([
      [0, 'Too small: expected number to be >0'],
      [-1, 'Too small: expected number to be >0'],
      [1.5, 'Invalid input: expected int, received number'],
      [NaN, 'Invalid input: expected number, received NaN'],
      [Infinity, 'Invalid input: expected number, received Infinity'],
      [Number.MAX_SAFE_INTEGER + 1, 'Too big: expected int to be <=9007199254740991']
    ])('when limit is %p, should reject before claiming', async (limit, message) => {
      const invalidInput = { ...claimInput(), limit } as OutboxClaimInput

      await TestUtils.expectZodError(
        () => context.repository.claimPending(invalidInput),
        (issues) => {
          expect(issues).toEqual([{ message, path: TestUtils.nameOf<OutboxClaimInput>('limit') }])
        }
      )
    })

    test.each([0, -1, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1])(
      'when leaseSeconds is %p, should reject before claiming',
      async (leaseSeconds) => {
        const invalidInput = { ...claimInput(), leaseSeconds } as OutboxClaimInput

        await TestUtils.expectZodError(
          () => context.repository.claimPending(invalidInput),
          (issues) =>
            expect(issues.map(({ path }) => path)).toContain(TestUtils.nameOf<OutboxClaimInput>('leaseSeconds'))
        )
      }
    )

    test('when the claim queue has no eligible rows, should return an empty event list', async () => {
      await expect(context.repository.claimPending(claimInput())).resolves.toEqual({ events: [] })
    })

    test('when nextAttemptAt and leaseUntil equal database now, should claim the row', async () => {
      const row = await createSeedRow({ status: TransactionOutboxStatusEnum.PROCESSING })
      await postgres
        .getDataSource()
        .query(
          `UPDATE ${TransactionalOutboxSchema.TABLE_NAME} SET next_attempt_at = now(), lease_until = now() WHERE id = $1`,
          [row.id]
        )

      const result = await context.repository.claimPending(claimInput({ limit: 1 }))

      expect(result.events.map(({ eventId }) => eventId)).toEqual([row.eventId])
      expect(result.events[0].claimToken).not.toBe(row.claimToken)
    })

    test('when due pending and expired processing rows exist, should claim only eligible rows', async () => {
      const duePending = await createSeedRow({
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: 0,
        claimToken: null,
        leaseUntil: null,
        nextAttemptAt: past(),
        occurredAt: new Date('2020-01-01T00:00:00.000Z')
      })
      const expiredProcessing = await createSeedRow({
        status: TransactionOutboxStatusEnum.PROCESSING,
        leaseUntil: past(),
        occurredAt: new Date('2021-01-01T00:00:00.000Z')
      })
      await createSeedRow({
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: 0,
        claimToken: null,
        leaseUntil: null,
        nextAttemptAt: future()
      })
      await createSeedRow({ status: TransactionOutboxStatusEnum.PROCESSING, leaseUntil: future() })
      await createSeedRow({
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: MAX_ATTEMPTS,
        claimToken: null,
        leaseUntil: null
      })
      await createSeedRow({
        status: TransactionOutboxStatusEnum.PUBLISHED,
        failureKind: null,
        attempts: 1,
        claimToken: null,
        leaseUntil: null,
        publishedAt: new Date()
      })
      await createSeedRow({
        status: TransactionOutboxStatusEnum.FAILED,
        failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
        attempts: MAX_ATTEMPTS,
        claimToken: null,
        leaseUntil: null,
        publishedAt: null
      })

      const { events } = await context.repository.claimPending(claimInput())

      expect(events.map(({ eventId }) => eventId)).toEqual([duePending.eventId, expiredProcessing.eventId])
      expect(events.map(({ status }) => status)).toEqual([
        TransactionOutboxStatusEnum.PROCESSING,
        TransactionOutboxStatusEnum.PROCESSING
      ])
      expect(new Set(events.map(({ claimToken }) => claimToken)).size).toBe(2)
      expect(events.every(({ leaseUntil }) => leaseUntil.getTime() > Date.now())).toBe(true)
      await expect(readOutboxRow(duePending.id)).resolves.toMatchObject({ attempts: 1 })
      await expect(readOutboxRow(expiredProcessing.id)).resolves.toMatchObject({ attempts: 2 })
    })

    test('when claim limit is smaller than the due batch, should leave remaining rows eligible', async () => {
      const rows = await Promise.all(
        Array.from({ length: 3 }, (_, index) =>
          createSeedRow({
            status: TransactionOutboxStatusEnum.PENDING,
            attempts: 0,
            claimToken: null,
            leaseUntil: null,
            occurredAt: new Date(2020 + index, 0, 1),
            nextAttemptAt: past()
          })
        )
      )

      const firstBatch = await context.repository.claimPending(claimInput({ limit: 2 }))
      expect(firstBatch.events).toHaveLength(2)
      const secondBatch = await context.repository.claimPending(claimInput({ limit: 2 }))
      expect(secondBatch.events).toHaveLength(1)

      const claimedIds = [...firstBatch.events, ...secondBatch.events].map(({ id }) => id)
      expect(new Set(claimedIds).size).toBe(3)
      expect(claimedIds.sort()).toEqual(rows.map(({ id }) => id).sort())
    })

    test('when two claims compete for one row, should grant exactly one claim', async () => {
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
      expect(new Set(claimed.map(({ claimToken }) => claimToken)).size).toBe(1)
    })

    test('when an earlier row is locked, should skip it and claim the next row', async () => {
      const first = await createSeedRow({
        id: '00000000-0000-4000-8000-000000000001',
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: 0,
        claimToken: null,
        leaseUntil: null,
        nextAttemptAt: past()
      })
      const second = await createSeedRow({
        id: '00000000-0000-4000-8000-000000000002',
        status: TransactionOutboxStatusEnum.PENDING,
        attempts: 0,
        claimToken: null,
        leaseUntil: null,
        nextAttemptAt: past()
      })
      const queryRunner = postgres.getDataSource().createQueryRunner()
      await queryRunner.connect()
      await queryRunner.startTransaction()

      try {
        await queryRunner.query(`SELECT id FROM ${TransactionalOutboxSchema.TABLE_NAME} WHERE id = $1 FOR UPDATE`, [
          first.id
        ])
        const skipped = await context.repository.claimPending(claimInput({ limit: 1 }))
        expect(skipped.events.map(({ eventId }) => eventId)).toEqual([second.eventId])
      } finally {
        if (queryRunner.isTransactionActive) await queryRunner.rollbackTransaction()
        await queryRunner.release()
      }

      const afterRelease = await context.repository.claimPending(claimInput({ limit: 1 }))
      expect(afterRelease.events.map(({ eventId }) => eventId)).toEqual([first.eventId])
    })

    test('when a lease expires and another worker reclaims the row, should reject the old token', async () => {
      const row = await createSeedRow({ status: TransactionOutboxStatusEnum.PROCESSING, leaseUntil: past() })
      const oldClaimToken = row.claimToken!
      const { events } = await context.repository.claimPending(claimInput({ limit: 1 }))

      expect(events).toHaveLength(1)
      expect(events[0].claimToken).not.toBe(oldClaimToken)
      await expect(context.repository.markPublished(markPublishedInput(row.eventId, oldClaimToken))).resolves.toEqual({
        updated: false
      })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PROCESSING,
        claimToken: events[0].claimToken
      })
    })
  })

  describe('markPublished', () => {
    test('when markPublished input is missing, should report every required validation issue', async () => {
      await TestUtils.expectZodError(
        () => context.repository.markPublished({} as OutboxMarkPublishedInput),
        (issues) => {
          expect(issues).toEqual([
            {
              message: 'Invalid input: expected string, received undefined',
              path: TestUtils.nameOf<OutboxMarkPublishedInput>('eventId')
            },
            {
              message: 'Invalid input: expected string, received undefined',
              path: TestUtils.nameOf<OutboxMarkPublishedInput>('claimToken')
            }
          ])
        }
      )
    })

    test.each(invalidPublishedInputs)(
      'when %s is supplied, should reject before updating',
      async (_description, overrides, property) => {
        const valid = markPublishedInput(MockUtils.UUID(), MockUtils.UUID())
        const invalid = { ...valid, ...overrides } as OutboxMarkPublishedInput

        await TestUtils.expectZodError(
          () => context.repository.markPublished(invalid),
          (issues) =>
            expect(issues.map(({ path }) => path)).toContain(
              TestUtils.nameOf<OutboxMarkPublishedInput>(property as keyof OutboxMarkPublishedInput)
            )
        )
      }
    )

    test('when a matching claim is published, should return and persist the supplied timestamp', async () => {
      const row = await createSeedRow()
      const publishedAt = new Date('2022-03-04T05:06:07.000Z')

      await expect(
        context.repository.markPublished(markPublishedInput(row.eventId, row.claimToken!, { publishedAt }))
      ).resolves.toEqual({ updated: true, publishedAt })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({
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
    })

    test('when publishedAt is omitted, should use the database timestamp', async () => {
      const row = await createSeedRow()
      const before = new Date()
      const input = Schema.mock(OutboxMarkPublishedSchema).generate({
        overrides: { eventId: row.eventId, claimToken: row.claimToken!, publishedAt: undefined }
      })

      const result = await context.repository.markPublished(input)

      expect(result.updated).toBe(true)
      if (!result.updated) TestUtils.fail('expected published update')
      expect(result.publishedAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1_000)
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({ publishedAt: result.publishedAt })
    })

    test('when a synchronous lifecycle listener throws, should keep the database update and warn', async () => {
      const row = await createSeedRow()
      context.emitter.on(TransactionOutboxLifecycleEventEnum.PUBLISHED, () => {
        throw TestUtils.thirdPartyError('listener failed')
      })

      await expect(
        context.repository.markPublished(markPublishedInput(row.eventId, row.claimToken!))
      ).resolves.toMatchObject({
        updated: true
      })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({ status: TransactionOutboxStatusEnum.PUBLISHED })
      expect(context.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: expect.objectContaining({ code: 'OUTBOX_EMIT_EVENT_FAILED' }) })
      )
    })

    test('when the claim token is wrong, should not update the row or emit PUBLISHED', async () => {
      const row = await createSeedRow()
      await expect(
        context.repository.markPublished(markPublishedInput(row.eventId, MockUtils.UUID()))
      ).resolves.toEqual({
        updated: false
      })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PROCESSING,
        claimToken: row.claimToken,
        publishedAt: null
      })
      expect(context.lifecycleSignals).toEqual([])
      expect(context.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: expect.objectContaining({ code: 'OUTBOX_PUBLISHED_CLAIM_LOST' }) })
      )
    })

    test('when an event has no matching row, should return updated false', async () => {
      await expect(
        context.repository.markPublished(markPublishedInput(MockUtils.UUID(), MockUtils.UUID()))
      ).resolves.toEqual({
        updated: false
      })
    })
  })

  describe('markFailed', () => {
    test('when markFailed input is missing, should report every required validation issue', async () => {
      await TestUtils.expectZodError(
        () => context.repository.markFailed({} as OutboxMarkFailedInput),
        (issues) => {
          expect(issues).toEqual([
            {
              message: 'Invalid input: expected string, received undefined',
              path: TestUtils.nameOf<OutboxMarkFailedInput>('eventId')
            },
            {
              message: 'Invalid input: expected string, received undefined',
              path: TestUtils.nameOf<OutboxMarkFailedInput>('error')
            },
            {
              message: 'Invalid input: expected string, received undefined',
              path: TestUtils.nameOf<OutboxMarkFailedInput>('claimToken')
            },
            {
              message: 'Invalid input: expected date, received undefined',
              path: TestUtils.nameOf<OutboxMarkFailedInput>('nextAttemptAt')
            }
          ])
        }
      )
    })

    test.each(invalidFailedInputs)(
      'when %s is supplied, should reject before updating',
      async (_description, overrides, property) => {
        const valid = markFailedInput(MockUtils.UUID(), MockUtils.UUID())
        const invalid = { ...valid, ...overrides } as OutboxMarkFailedInput

        await TestUtils.expectZodError(
          () => context.repository.markFailed(invalid),
          (issues) =>
            expect(issues.map(({ path }) => path)).toContain(
              TestUtils.nameOf<OutboxMarkFailedInput>(property as keyof OutboxMarkFailedInput)
            )
        )
      }
    )

    test('when nextAttemptAt is in the past, should reject before updating', async () => {
      const row = await createSeedRow()
      const input = { ...markFailedInput(row.eventId, row.claimToken!), nextAttemptAt: new Date(Date.now() - 10_000) }

      await TestUtils.expectZodError(
        () => context.repository.markFailed(input),
        (issues) =>
          expect(issues.map(({ path }) => path)).toContain(TestUtils.nameOf<OutboxMarkFailedInput>('nextAttemptAt'))
      )
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PROCESSING,
        claimToken: row.claimToken
      })
    })

    test('when nextAttemptAt is within the clock-skew tolerance, should accept and persist it', async () => {
      const row = await createSeedRow()
      const now = Date.now()
      const input = { ...markFailedInput(row.eventId, row.claimToken!), nextAttemptAt: new Date(now - 500) }
      TestUtils.spyOn(Date, 'now').mockReturnValue(now)

      await expect(context.repository.markFailed(input)).resolves.toMatchObject({
        updated: true,
        status: TransactionOutboxStatusEnum.PENDING
      })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({ nextAttemptAt: input.nextAttemptAt })
    })

    test('when attempts are below maxAttempts, should return PENDING and emit RETRY_SCHEDULED', async () => {
      const row = await createSeedRow({ attempts: MAX_ATTEMPTS - 1 })
      const input = markFailedInput(row.eventId, row.claimToken!)

      await expect(context.repository.markFailed(input)).resolves.toEqual({
        updated: true,
        status: TransactionOutboxStatusEnum.PENDING,
        currentAttempt: row.attempts
      })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({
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

    test('when attempts reach maxAttempts, should return FAILED/EXHAUSTED and emit EXHAUSTED', async () => {
      const row = await createSeedRow({ attempts: MAX_ATTEMPTS })
      const input = markFailedInput(row.eventId, row.claimToken!)

      await expect(context.repository.markFailed(input)).resolves.toEqual({
        updated: true,
        status: TransactionOutboxStatusEnum.FAILED,
        currentAttempt: MAX_ATTEMPTS
      })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.FAILED,
        failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
        lastError: input.error,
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

    test('when error reaches the maximum length, should persist all characters', async () => {
      const row = await createSeedRow({ attempts: 1 })
      const error = 'x'.repeat(2_000)
      const input = markFailedInput(row.eventId, row.claimToken!, { error })

      await expect(context.repository.markFailed(input)).resolves.toMatchObject({ updated: true })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({ lastError: error })
    })

    test('when error exceeds the maximum length, should reject before updating', async () => {
      const row = await createSeedRow()
      const input = { ...markFailedInput(row.eventId, row.claimToken!), error: 'x'.repeat(2_001) }

      await TestUtils.expectZodError(
        () => context.repository.markFailed(input),
        (issues) => expect(issues.map(({ path }) => path)).toContain(TestUtils.nameOf<OutboxMarkFailedInput>('error'))
      )
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({ status: TransactionOutboxStatusEnum.PROCESSING })
    })

    test('when the claim token is wrong, should not update the row and should warn', async () => {
      const row = await createSeedRow()

      await expect(context.repository.markFailed(markFailedInput(row.eventId, MockUtils.UUID()))).resolves.toEqual({
        updated: false
      })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PROCESSING,
        claimToken: row.claimToken
      })
      expect(context.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: expect.objectContaining({ code: 'OUTBOX_FAILED_CLAIM_LOST' }) })
      )
      expect(context.lifecycleSignals).toEqual([])
    })
  })

  describe('markPermanentFailure', () => {
    test('when markPermanentFailure input is missing, should report every required validation issue', async () => {
      await TestUtils.expectZodError(
        () => context.repository.markPermanentFailure({} as OutboxMarkPermanentFailureInput),
        (issues) => {
          expect(issues).toEqual([
            {
              message: 'Invalid input: expected string, received undefined',
              path: TestUtils.nameOf<OutboxMarkPermanentFailureInput>('eventId')
            },
            {
              message: 'Invalid input: expected string, received undefined',
              path: TestUtils.nameOf<OutboxMarkPermanentFailureInput>('error')
            },
            {
              message: 'Invalid input: expected string, received undefined',
              path: TestUtils.nameOf<OutboxMarkPermanentFailureInput>('claimToken')
            }
          ])
        }
      )
    })

    test.each(invalidPermanentFailureInputs)(
      'when %s is supplied, should reject before updating',
      async (_description, overrides, property) => {
        const valid = markPermanentFailureInput(MockUtils.UUID(), MockUtils.UUID())
        const invalid = { ...valid, ...overrides } as OutboxMarkPermanentFailureInput

        await TestUtils.expectZodError(
          () => context.repository.markPermanentFailure(invalid),
          (issues) =>
            expect(issues.map(({ path }) => path)).toContain(
              TestUtils.nameOf<OutboxMarkPermanentFailureInput>(property)
            )
        )
      }
    )

    test('when a permanent error reaches the maximum length, should persist it', async () => {
      const row = await createSeedRow()
      const error = 'x'.repeat(2_000)
      const input = markPermanentFailureInput(row.eventId, row.claimToken!, { error })

      await expect(context.repository.markPermanentFailure(input)).resolves.toEqual({
        updated: true,
        failureKind: TransactionOutboxFailureKindEnum.PERMANENT
      })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({ lastError: error })
    })

    test('when a permanent failure is recorded, should return its kind and persist FAILED/PERMANENT', async () => {
      const row = await createSeedRow()
      const input = markPermanentFailureInput(row.eventId, row.claimToken!)

      await expect(context.repository.markPermanentFailure(input)).resolves.toEqual({
        updated: true,
        failureKind: TransactionOutboxFailureKindEnum.PERMANENT
      })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.FAILED,
        failureKind: TransactionOutboxFailureKindEnum.PERMANENT,
        attempts: row.attempts,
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

    test('when the claim token is wrong, should not update the row and should warn', async () => {
      const row = await createSeedRow()

      await expect(
        context.repository.markPermanentFailure(markPermanentFailureInput(row.eventId, MockUtils.UUID()))
      ).resolves.toEqual({ updated: false })
      await expect(readOutboxRow(row.id)).resolves.toMatchObject({
        status: TransactionOutboxStatusEnum.PROCESSING,
        claimToken: row.claimToken
      })
      expect(context.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: expect.objectContaining({ code: 'OUTBOX_PERMANENT_FAILURE_CLAIM_LOST' }) })
      )
      expect(context.lifecycleSignals).toEqual([])
    })
  })
})

describe(TransactionalOutboxSchema.name, () => {
  test.each([
    ['negative attempts', { attempts: -1 }],
    ['aggregate pair mismatch', { aggregateType: 'order' }],
    ['PROCESSING without a claim token', { claimToken: null }],
    ['FAILED without failureKind', { status: TransactionOutboxStatusEnum.FAILED, claimToken: null, leaseUntil: null }],
    [
      'PUBLISHED without publishedAt',
      { status: TransactionOutboxStatusEnum.PUBLISHED, claimToken: null, leaseUntil: null, publishedAt: null }
    ]
  ])('when %s violates a table constraint, should reject the update', async (_case, patch) => {
    const row = await createSeedRow()

    await expect(
      context.nativeRepository.update({ id: row.id }, patch as QueryDeepPartialEntity<TransactionalOutboxPostgresModel>)
    ).rejects.toBeInstanceOf(QueryFailedError)
  })
})

describe(TransactionalOutboxPostgresSweeperRepository.name, () => {
  test('when exhausted rows are swept in batches, should return and emit only updated rows', async () => {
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
    const activeLease = await createSeedRow({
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
      failureKind: null,
      claimToken: null,
      leaseUntil: null,
      publishedAt: new Date()
    })
    const alreadyFailed = await createSeedRow({
      status: TransactionOutboxStatusEnum.FAILED,
      attempts: MAX_ATTEMPTS,
      failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
      claimToken: null,
      leaseUntil: null,
      publishedAt: null
    })

    const firstBatch = await context.sweeper.sweepExhausted()
    expect(firstBatch).toHaveLength(SWEEP_BATCH_SIZE)
    const secondBatch = await context.sweeper.sweepExhausted()
    expect(secondBatch).toHaveLength(1)
    const sweptIds = [...firstBatch, ...secondBatch].map(({ outboxId }) => outboxId)
    expect(new Set(sweptIds).size).toBe(3)
    expect(sweptIds.sort()).toEqual([first.id, second.id, third.id].sort())

    await expect(readOutboxRow(first.id)).resolves.toMatchObject({
      status: TransactionOutboxStatusEnum.FAILED,
      failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
      lastError: 'lease expired after max attempts',
      claimToken: null,
      leaseUntil: null
    })
    await expect(readOutboxRow(second.id)).resolves.toMatchObject({
      status: TransactionOutboxStatusEnum.FAILED,
      failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
      lastError: 'existing failure'
    })
    await expect(readOutboxRow(activeLease.id)).resolves.toMatchObject({
      status: TransactionOutboxStatusEnum.PROCESSING
    })
    await expect(readOutboxRow(underLimit.id)).resolves.toMatchObject({ status: TransactionOutboxStatusEnum.PENDING })
    await expect(readOutboxRow(published.id)).resolves.toMatchObject({ status: TransactionOutboxStatusEnum.PUBLISHED })
    await expect(readOutboxRow(alreadyFailed.id)).resolves.toMatchObject({
      status: TransactionOutboxStatusEnum.FAILED,
      failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED
    })

    const exhaustedSignals = context.lifecycleSignals.filter(
      ({ event }) => event === TransactionOutboxLifecycleEventEnum.EXHAUSTED
    )
    expect(exhaustedSignals).toHaveLength(3)
    expect(await context.sweeper.sweepExhausted()).toEqual([])
    expect(
      context.lifecycleSignals.filter(({ event }) => event === TransactionOutboxLifecycleEventEnum.EXHAUSTED)
    ).toHaveLength(3)
  })

  test('when an EXHAUSTED listener throws synchronously, should preserve the sweep and warn', async () => {
    const row = await createSeedRow({
      status: TransactionOutboxStatusEnum.PENDING,
      attempts: MAX_ATTEMPTS,
      claimToken: null,
      leaseUntil: null
    })
    context.emitter.on(TransactionOutboxLifecycleEventEnum.EXHAUSTED, () => {
      throw TestUtils.thirdPartyError('sweeper listener failed')
    })

    await expect(context.sweeper.sweepExhausted()).resolves.toEqual([
      { outboxId: row.id, eventId: row.eventId, attempts: row.attempts }
    ])
    await expect(readOutboxRow(row.id)).resolves.toMatchObject({ status: TransactionOutboxStatusEnum.FAILED })
    expect(context.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ code: 'OUTBOX_EMIT_EVENT_FAILED' }) })
    )
  })

  test('when worker failure races the sweeper at maxAttempts, should terminalize once', async () => {
    const row = await createSeedRow({
      status: TransactionOutboxStatusEnum.PROCESSING,
      attempts: MAX_ATTEMPTS,
      leaseUntil: past()
    })

    const [failed, swept] = await Promise.all([
      context.repository.markFailed(markFailedInput(row.eventId, row.claimToken!)),
      context.sweeper.sweepExhausted()
    ])

    const persisted = await readOutboxRow(row.id)
    expect(persisted).toMatchObject({
      status: TransactionOutboxStatusEnum.FAILED,
      failureKind: TransactionOutboxFailureKindEnum.EXHAUSTED,
      claimToken: null,
      leaseUntil: null
    })
    expect(Number(failed.updated) + swept.length).toBe(1)
    expect(
      context.lifecycleSignals.filter(({ event }) => event === TransactionOutboxLifecycleEventEnum.EXHAUSTED)
    ).toHaveLength(1)
  })

  test('when concurrent sweepers process the same backlog, should not return any row twice', async () => {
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
    const secondSweeper = new TransactionalOutboxPostgresSweeperRepository(
      new InProcessEventEmitterService(context.emitter),
      context.nativeRepository,
      context.logger,
      { maxAttempts: MAX_ATTEMPTS, batchSize: 4 }
    )

    const results = await Promise.all([context.sweeper.sweepExhausted(), secondSweeper.sweepExhausted()])
    const ids = results.flatMap((batch) => batch.map(({ outboxId }) => outboxId))
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.sort()).toEqual(rows.map(({ id }) => id).sort())
  })
})
