/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import { EventEmitter2 } from '@nestjs/event-emitter'

import type { TransactionalOutboxPostgresModelRepository } from '@/infra/database/postgres/schemas/transactional-outbox'
import type { ILoggerAdapter } from '@/infra/logger'
import { InProcessEventEmitterService } from '@/libs/event-emitter/service'
import { Schema } from '@/utils/schema'
import { MockInfraUtils, MockUtils, TestUtils } from '@/utils/test'
import type { DeepPartial } from '@/utils/types'

import type { ITransactionalOutboxRepository } from '../../adapter'
import { TransactionOutboxStatusEnum } from '../../entity'
import type { OutboxClaimInput } from '../../types'
import {
  OutboxClaimedEventSchema,
  OutboxClaimSchema,
  OutboxMarkFailedSchema,
  OutboxMarkPermanentFailureSchema,
  OutboxMarkPublishedSchema,
  TransactionalOutboxRepositoryConfigSchema,
  TransactionalOutboxSweeperConfigSchema
} from '../../types'
import { TransactionalOutboxPostgresRepository } from '../repository'
import { TransactionalOutboxPostgresSweeperRepository } from '../sweeper'

type SqlCall = { query: string; values: unknown[] }

describe(TransactionalOutboxPostgresRepository.name, () => {
  const validInput = Schema.mock(OutboxClaimSchema).generate({ overrides: { limit: 1, leaseSeconds: 30 } })

  let logger: ILoggerAdapter
  let eventEmitter: EventEmitter2
  let events: string[]

  beforeEach(() => {
    logger = MockInfraUtils.Logger()
    eventEmitter = new EventEmitter2()
    events = []
    eventEmitter.onAny((event) => events.push(String(event)))
  })

  afterEach(() => {
    eventEmitter.removeAllListeners()
    TestUtils.restoreMocks()
  })

  /**
   * This defensive branch cannot be produced by rows satisfying PostgreSQL's
   * column types and constraints. Stub only Repository.sql to supply that bad
   * SELECT result; all retry SQL decisions remain in the repository under test.
   */
  const createRepository = (sql: SqlMock): ITransactionalOutboxRepository => {
    const repository: TransactionalOutboxPostgresModelRepository = {
      sql
    } as DeepPartial<TransactionalOutboxPostgresModelRepository> as TransactionalOutboxPostgresModelRepository

    return new TransactionalOutboxPostgresRepository(
      new InProcessEventEmitterService(eventEmitter),
      repository,
      logger,
      { maxAttempts: 3 }
    )
  }

  const invalidClaim = (overrides: Record<string, unknown> = {}) => ({
    ...Schema.mock(OutboxClaimedEventSchema).generate({
      overrides: {
        id: MockUtils.UUID(),
        eventId: MockUtils.UUID(),
        claimToken: MockUtils.UUID()
      }
    }),
    eventType: { sensitive: 'payload-value' },
    ...overrides
  })

  test('when claim input is missing, should report all required validation issues', async () => {
    const sql = TestUtils.mockResolvedValue<unknown[]>([])
    const repository = createRepository(sql)

    await TestUtils.expectZodError(
      () => repository.claimPending({} as OutboxClaimInput),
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
    expect(sql).not.toHaveBeenCalled()
  })

  test('when the claim query fails, should propagate the dependency error', async () => {
    const databaseError = TestUtils.thirdPartyError('claim query failed')
    const sql = TestUtils.mockRejectedValue<unknown[]>(databaseError)
    const repository = createRepository(sql)

    await expect(repository.claimPending(validInput)).rejects.toBe(databaseError)
  })

  test('when markPublished query fails, should propagate and emit no success event', async () => {
    const databaseError = TestUtils.thirdPartyError('markPublished query failed')
    const sql = TestUtils.mockRejectedValue<unknown[]>(databaseError)
    const repository = createRepository(sql)
    const input = Schema.mock(OutboxMarkPublishedSchema).generate()

    await expect(repository.markPublished(input)).rejects.toBe(databaseError)
    expect(events).toEqual([])
  })

  test('when markFailed query fails, should propagate and emit no retry signal', async () => {
    const databaseError = TestUtils.thirdPartyError('markFailed query failed')
    const sql = TestUtils.mockRejectedValue<unknown[]>(databaseError)
    const repository = createRepository(sql)
    const input = Schema.mock(OutboxMarkFailedSchema).generate({
      overrides: { nextAttemptAt: new Date(Date.now() + 60_000) }
    })

    await expect(repository.markFailed(input)).rejects.toBe(databaseError)
    expect(events).toEqual([])
  })

  test('when markPermanentFailure query fails, should propagate and emit no permanent-failure signal', async () => {
    const databaseError = TestUtils.thirdPartyError('markPermanentFailure query failed')
    const sql = TestUtils.mockRejectedValue<unknown[]>(databaseError)
    const repository = createRepository(sql)
    const input = Schema.mock(OutboxMarkPermanentFailureSchema).generate()

    await expect(repository.markPermanentFailure(input)).rejects.toBe(databaseError)
    expect(events).toEqual([])
  })

  test('when an invalid claimed row is deferred, should use bounded backoff without logging its value', async () => {
    const row = invalidClaim()
    const sqlCalls: SqlCall[] = []
    const sql = TestUtils.mockImplementation<Promise<unknown[]>>((...args: unknown[]) => {
      const [strings, ...values] = args as [TemplateStringsArray, ...unknown[]]
      sqlCalls.push({ query: strings.join(' ? '), values })
      return Promise.resolve(sqlCalls.length === 1 ? [row] : [[{ outboxId: row.id }], 1])
    })
    const repository = createRepository(sql)

    await expect(repository.claimPending(validInput)).resolves.toEqual({ events: [] })

    expect(sqlCalls).toHaveLength(2)
    expect(sqlCalls[1].query).toContain('status')
    expect(sqlCalls[1].query).toContain('power(')
    expect(sqlCalls[1].query).not.toMatch(/attempts\s*=/i)
    expect(sqlCalls[1].query).toContain('o.claim_token =')
    expect(sqlCalls[1].values).toContain(TransactionOutboxStatusEnum.PENDING)
    expect(sqlCalls[1].values).toContain(row.id)
    expect(sqlCalls[1].values).toContain(row.claimToken)
    expect(JSON.stringify(sqlCalls[1].values)).not.toContain('payload-value')
    expect(logger.warn).not.toHaveBeenCalled()
    expect(events).toEqual([])

    const logged = TestUtils.getMockCalls<ILoggerAdapter>(logger)(`error`).first().params(0)
    expect(logged.Medatada.code).toBe('OUTBOX_CLAIM_INVALID_ROW')
    expect(logged.Medatada.reason).toContain('eventType')
    expect(JSON.stringify(logged.metadata)).not.toContain('payload-value')
  })

  test('when invalid row identity or claim token is missing, should log and leave the lease untouched', async () => {
    for (const row of [invalidClaim({ id: null }), invalidClaim({ claimToken: null })]) {
      const sql = TestUtils.mockResolvedValue<unknown[]>([row])
      const repository = createRepository(sql)

      await expect(repository.claimPending(validInput)).resolves.toEqual({ events: [] })
      expect(sql).toHaveBeenCalledTimes(1)
    }

    expect(logger.error).toHaveBeenCalledTimes(2)
  })

  test('when the invalid-row CAS no longer matches, should warn and leave the newer claim untouched', async () => {
    const row = invalidClaim()
    let callCount = 0
    const sql = TestUtils.mockImplementation<Promise<unknown[]>>(() => {
      callCount += 1
      return Promise.resolve(callCount === 1 ? [row] : [[], 0])
    })
    const repository = createRepository(sql)

    await expect(repository.claimPending(validInput)).resolves.toEqual({ events: [] })

    TestUtils.expectToHaveBeenCalledWith(logger.warn, {
      metadata: { code: 'OUTBOX_CLAIM_INVALID_ROW_CLAIM_LOST' }
    })
  })

  test('when deferring an invalid claimed row fails, should log the update error and keep the batch result', async () => {
    const row = invalidClaim()
    const databaseError = TestUtils.thirdPartyError('defer query failed')
    let callCount = 0
    const sql = TestUtils.mockImplementation<Promise<unknown[]>>(() => {
      callCount += 1
      return callCount === 1 ? Promise.resolve([row]) : Promise.reject(databaseError)
    })
    const repository = createRepository(sql)

    await expect(repository.claimPending(validInput)).resolves.toEqual({ events: [] })

    const logged = TestUtils.getMockCalls<ILoggerAdapter>(logger)(`error`).order(2).params(0)
    expect(logged.Medatada.code).toBe('OUTBOX_DEFER_INVALID_ROW_FAILED')
    expect(logged.getCause()).toBe(databaseError)
  })

  describe('configuration', () => {
    test('when maxAttempts is a positive integer, should accept the repository config', () => {
      expect(TransactionalOutboxRepositoryConfigSchema.parse({ maxAttempts: 1 })).toEqual({ maxAttempts: 1 })
    })

    test.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
      'when maxAttempts is %p, should reject the repository config',
      (maxAttempts) => {
        expect(() => TransactionalOutboxRepositoryConfigSchema.parse({ maxAttempts })).toThrow()
      }
    )

    test('when the repository config contains unknown fields, should reject it', () => {
      expect(() => TransactionalOutboxRepositoryConfigSchema.parse({ maxAttempts: 1, extra: true })).toThrow()
    })
  })
})

describe(TransactionalOutboxPostgresSweeperRepository.name, () => {
  test('when maxAttempts and batchSize are positive integers, should accept the sweeper config', () => {
    expect(TransactionalOutboxSweeperConfigSchema.parse({ maxAttempts: 1, batchSize: 1 })).toEqual({
      maxAttempts: 1,
      batchSize: 1
    })
  })

  test.each([
    [0, 1],
    [-1, 1],
    [1.5, 1],
    [NaN, 1],
    [Infinity, 1],
    [Number.MAX_SAFE_INTEGER + 1, 1],
    [1, 0],
    [1, -1],
    [1, 1.5],
    [1, NaN],
    [1, Infinity],
    [1, Number.MAX_SAFE_INTEGER + 1]
  ])('when maxAttempts is %p and batchSize is %p, should reject the sweeper config', (maxAttempts, batchSize) => {
    expect(() => TransactionalOutboxSweeperConfigSchema.parse({ maxAttempts, batchSize })).toThrow()
  })

  test('when the sweeper config contains unknown fields, should reject it', () => {
    expect(() => TransactionalOutboxSweeperConfigSchema.parse({ maxAttempts: 1, batchSize: 1, extra: true })).toThrow()
  })
})

type SqlMock = (...args: unknown[]) => unknown
