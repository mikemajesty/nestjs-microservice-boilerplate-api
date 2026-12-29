/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { type EntityManager, QueryFailedError } from 'typeorm'

import { IdempotencyPostgresSchema } from '@/infra/database/postgres/schemas/idempotency'
import { ApiInternalServerException } from '@/utils/exception'
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'
import { MockInfraUtils, MockUtils, TestUtils } from '@/utils/test'
import { TestPostgresContainer } from '@/utils/test/e2e'

import type { IIdempotencyAdapter, IIdempotencyTransactionalAdapter } from '../../adapter'
import { IdempotencyEntity, IdempotencyScopeEnum } from '../../entity'
import type {
  IdempotencyAcquireInput,
  IdempotencyAcquireOutput,
  IdempotencyCompleteInput,
  IdempotencyFailInput,
  IdempotencyFailResponseSchema,
  IdempotencyReleaseInput
} from '../../types'
import {
  IdempotencyAcquireSchema,
  IdempotencyAcquireStatusEnum,
  IdempotencyCompleteStatus,
  IdempotencyReleaseSchema,
  IdempotencyResponseMetadataSchema
} from '../../types'
import { IdempotencyPostgresRepository } from '../repository'
import { IdempotencyPostgresService } from '../service'

describe(IdempotencyPostgresService.name, () => {
  const postgres = new TestPostgresContainer()
  const ttlSeconds = 60
  const responseMetadata = Schema.mock(IdempotencyResponseMetadataSchema).generate({
    overrides: { statusCode: 201, headers: { 'content-type': 'application/json' } }
  })

  const response = { ...responseMetadata, body: { id: 'order-1' } }

  let service: IIdempotencyAdapter
  let transactionalService: IIdempotencyTransactionalAdapter<EntityManager>

  const acquireInput = (overrides: Partial<IdempotencyAcquireInput> = {}): IdempotencyAcquireInput =>
    Schema.mock(IdempotencyAcquireSchema).generate({
      overrides: {
        scope: IdempotencyScopeEnum.HTTP,
        namespace: 'orders',
        key: MockUtils.UUID(),
        payload: { amount: 100, currency: 'BRL' },
        ttlSeconds,
        ...overrides
      }
    })

  const failResponse = (overrides: Partial<IdempotencyFailInput['error']> = {}) => {
    const metadata = Schema.mock(IdempotencyResponseMetadataSchema).generate({
      overrides: {
        statusCode: Object.prototype.hasOwnProperty.call(overrides, 'statusCode')
          ? (overrides.statusCode ?? null)
          : 422,
        headers: overrides.headers ?? {}
      }
    })
    const body = Object.prototype.hasOwnProperty.call(overrides, 'body') ? overrides.body : { message: 'invalid card' }

    return { ...metadata, body }
  }

  const completeInput = (input: IdempotencyAcquireInput, owner: string) => {
    const metadata = Schema.mock(IdempotencyReleaseSchema).generate({
      overrides: ownership(input, owner)
    })

    return { ...metadata, ttlSeconds, response }
  }

  const ownership = (input: IdempotencyAcquireInput, owner: string): IdempotencyReleaseInput => ({
    scope: input.scope,
    namespace: input.namespace,
    key: input.key,
    owner
  })

  const acquireOwner = async (input: IdempotencyAcquireInput): Promise<string> => {
    const acquired = await service.acquire(input)
    if (acquired.status !== IdempotencyAcquireStatusEnum.ACQUIRED) TestUtils.fail('expected ACQUIRED')
    return acquired.owner
  }

  const resolveBefore = async <T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> => {
    let timeout: NodeJS.Timeout | undefined

    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(TestUtils.assertionError(message)), timeoutMs)
        })
      ])
    } finally {
      if (timeout) clearTimeout(timeout)
    }
  }

  beforeAll(async () => {
    await postgres.start()
    const adapter = new IdempotencyPostgresService({
      repository: postgres.getDomainRepository(
        IdempotencyPostgresSchema,
        IdempotencyEntity,
        IdempotencyPostgresRepository
      ),
      logger: MockInfraUtils.Logger()
    })
    service = adapter
    transactionalService = adapter
  })

  afterEach(async () => {
    await postgres.getNativeRepository(IdempotencyPostgresSchema).clear()
  })

  afterAll(async () => {
    await postgres.close()
  })

  test('when the key is new, should acquire it with an owner', async () => {
    await expect(service.acquire(acquireInput())).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.ACQUIRED,
      owner: expect.any(String)
    })
  })

  test('when the key is being processed, should return PROCESSING', async () => {
    const input = acquireInput()
    await acquireOwner(input)

    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('when the same key is used with another payload, should return PAYLOAD_MISMATCH', async () => {
    const input = acquireInput()
    await acquireOwner(input)

    await expect(
      service.acquire(acquireInput({ ...input, payload: { amount: 999, currency: 'BRL' } }))
    ).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH
    })
  })

  test('when the payload has the same content in another key order, should treat it as the same payload', async () => {
    const input = acquireInput({ payload: { amount: 100, currency: 'BRL' } })
    await acquireOwner(input)

    await expect(
      service.acquire(acquireInput({ ...input, payload: { currency: 'BRL', amount: 100 } }))
    ).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.PROCESSING
    })
  })

  test('when the owner completes the key, should replay the stored response on the next acquire', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)

    await expect(service.complete({ ...ownership(input, owner), ttlSeconds, response })).resolves.toEqual({
      status: IdempotencyCompleteStatus.COMPLETED,
      response: expect.objectContaining({ statusCode: response.statusCode })
    })

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.COMPLETED,
      response
    })
  })

  test('when the completed response has no body, should replay it with body undefined', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)
    const responseWithoutBody = { ...response, body: undefined }

    await expect(
      service.complete({ ...ownership(input, owner), ttlSeconds, response: responseWithoutBody })
    ).resolves.toEqual({
      status: IdempotencyCompleteStatus.COMPLETED,
      response: responseWithoutBody
    })

    const stored = await postgres.getNativeRepository(IdempotencyPostgresSchema).findOneByOrFail({
      scope: input.scope,
      namespace: input.namespace,
      key: input.key
    })
    expect(stored.responseBody).toMatchObject({ v: 1, headers: responseWithoutBody.headers })
    expect(stored.responseBody).not.toHaveProperty('body')

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.COMPLETED,
      response: responseWithoutBody
    })
  })

  test('when complete receives a null body, should reject it under the current response schema', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)
    const invalid = {
      ...ownership(input, owner),
      ttlSeconds,
      response: { ...response, body: null } as InferSchema<typeof IdempotencyFailResponseSchema> & { body: null }
    } as IdempotencyCompleteInput

    await TestUtils.expectZodError(
      () => service.complete(invalid),
      (issues) => expect(issues.map(({ path }) => path)).toContain('response')
    )
  })

  test('when a completed response contains disallowed headers, should replay only the allowlisted headers', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)
    const headers = {
      'Content-Type': 'application/json',
      Location: '/orders/order-1',
      ETag: 'order-v1',
      'Set-Cookie': 'session=secret',
      Authorization: 'Bearer secret'
    }

    await service.complete({ ...ownership(input, owner), ttlSeconds, response: { ...response, headers } })

    const stored = await postgres.getNativeRepository(IdempotencyPostgresSchema).findOneBy({
      scope: input.scope,
      namespace: input.namespace,
      key: input.key
    })
    expect(stored?.responseBody).toEqual({
      v: 1,
      headers: { 'content-type': 'application/json', location: '/orders/order-1', etag: 'order-v1' },
      body: response.body
    })

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.COMPLETED,
      response: {
        ...response,
        headers: { 'content-type': 'application/json', location: '/orders/order-1', etag: 'order-v1' }
      }
    })
  })

  test('when acquire, complete, or fail input is invalid, should reject before persistence', async () => {
    const input = acquireInput()
    const acquireInvalidCases: Array<{ candidate: unknown; path: string }> = [
      { candidate: { ...input, key: '' }, path: 'key' },
      { candidate: { ...input, scope: 'INVALID' }, path: 'scope' },
      { candidate: { ...input, ttlSeconds: 0 }, path: 'ttlSeconds' }
    ]
    const withoutPayload = {
      scope: input.scope,
      namespace: input.namespace,
      key: input.key,
      ttlSeconds: input.ttlSeconds
    }
    acquireInvalidCases.push({ candidate: withoutPayload, path: 'payload' })

    for (const { candidate, path } of acquireInvalidCases) {
      await TestUtils.expectZodError(
        () => service.acquire(candidate as IdempotencyAcquireInput),
        (issues) => expect(issues.map(({ path }) => path)).toContain(path)
      )
    }

    const owner = await acquireOwner(input)
    await TestUtils.expectZodError(
      () =>
        service.complete({
          ...ownership(input, owner),
          ttlSeconds,
          response: { ...response, statusCode: 99 }
        } as IdempotencyCompleteInput),
      (issues) => expect(issues.map(({ path }) => path)).toContain('response')
    )
    await TestUtils.expectZodError(
      () => service.fail({ ...ownership(input, owner), ttlSeconds, error: { ...failResponse(), statusCode: 600 } }),
      (issues) => expect(issues.map(({ path }) => path)).toContain('error')
    )

    expect(await postgres.getNativeRepository(IdempotencyPostgresSchema).count()).toBe(1)
  })

  test('when a completed response is corrupted in PostgreSQL, should reject replay with an internal error', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)
    await service.complete({ ...ownership(input, owner), ttlSeconds, response })
    await postgres
      .getNativeRepository(IdempotencyPostgresSchema)
      .update(
        { scope: input.scope, namespace: input.namespace, key: input.key },
        { responseBody: { v: 2, headers: {}, body: {} } }
      )

    await expect(service.acquire(input)).rejects.toBeInstanceOf(ApiInternalServerException)
  })

  test('when completing a key that does not exist, should return NOT_PROCESSING', async () => {
    const input = acquireInput()

    await expect(service.complete(completeInput(input, MockUtils.UUID()))).resolves.toEqual({
      status: IdempotencyCompleteStatus.NOT_PROCESSING
    })
  })

  test('when another owner completes the key, should return NOT_OWNER', async () => {
    const input = acquireInput()
    await acquireOwner(input)

    await expect(service.complete({ ...ownership(input, MockUtils.UUID()), ttlSeconds, response })).resolves.toEqual({
      status: IdempotencyCompleteStatus.NOT_OWNER
    })
  })

  test('when the owner completes an expired key, should return EXPIRED', async () => {
    const input = acquireInput({ ttlSeconds: 1 })
    const owner = await acquireOwner(input)
    await new Promise((resolve) => setTimeout(resolve, 1_100))

    await expect(service.complete(completeInput(input, owner))).resolves.toEqual({
      status: IdempotencyCompleteStatus.EXPIRED
    })
  })

  test('when the key was already completed, should not complete it again', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)
    const complete = completeInput(input, owner)
    await service.complete(complete)

    await expect(service.complete(complete)).resolves.toEqual({
      status: IdempotencyCompleteStatus.NOT_PROCESSING
    })
  })

  test('when the owner fails the key with an error response, should replay it on the next acquire', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)
    const error = failResponse()

    await expect(service.fail({ ...ownership(input, owner), ttlSeconds, error })).resolves.toBe(true)

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.FAILED,
      response: error
    })
  })

  test('when the owner fails without an error response, should return FAILED with no replay response', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)

    await expect(
      service.fail({
        ...ownership(input, owner),
        ttlSeconds,
        error: failResponse({ statusCode: null, body: undefined })
      })
    ).resolves.toBe(true)

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.FAILED,
      response: null
    })
  })

  test('when the owner fails with a status but no response body, should replay body as undefined', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)
    const error = failResponse({ statusCode: 422, body: undefined })

    await expect(service.fail({ ...ownership(input, owner), ttlSeconds, error })).resolves.toBe(true)

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.FAILED,
      response: error
    })
  })

  test('when another owner fails the key, should not change it', async () => {
    const input = acquireInput()
    await acquireOwner(input)
    const error = failResponse({ statusCode: 500, body: {} })

    await expect(service.fail({ ...ownership(input, MockUtils.UUID()), ttlSeconds, error })).resolves.toBe(false)

    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('when a processing key expires, should not release or delete it', async () => {
    const input = acquireInput({ ttlSeconds: 1 })
    const owner = await acquireOwner(input)
    await new Promise((resolve) => setTimeout(resolve, 1_100))

    await expect(service.release(ownership(input, owner))).resolves.toBe(false)
    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.ACQUIRED,
      owner: expect.any(String)
    })
  })

  test('when a key is FAILED, should not release or delete it', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)
    const error = failResponse()
    await service.fail({ ...ownership(input, owner), ttlSeconds, error })

    await expect(service.release(ownership(input, owner))).resolves.toBe(false)
    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.FAILED,
      response: error
    })
  })

  test('when the owner fails an expired key, should return false', async () => {
    const input = acquireInput({ ttlSeconds: 1 })
    const owner = await acquireOwner(input)
    await new Promise((resolve) => setTimeout(resolve, 1_100))

    await expect(service.fail({ ...ownership(input, owner), ttlSeconds, error: failResponse() })).resolves.toBe(false)
  })

  test('when the owner releases the key, should allow acquiring it again', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)

    await expect(service.release(ownership(input, owner))).resolves.toBe(true)

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.ACQUIRED,
      owner: expect.any(String)
    })
  })

  test('when another owner releases the key, should keep it processing', async () => {
    const input = acquireInput()
    await acquireOwner(input)

    await expect(service.release(ownership(input, MockUtils.UUID()))).resolves.toBe(false)

    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('when the key was completed, should not release it', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)
    await service.complete({ ...ownership(input, owner), ttlSeconds, response })

    await expect(service.release(ownership(input, owner))).resolves.toBe(false)

    await expect(service.acquire(input)).resolves.toEqual(
      expect.objectContaining({ status: IdempotencyAcquireStatusEnum.COMPLETED })
    )
  })

  test('when callers acquire the same key concurrently, should let only one acquire it', async () => {
    const input = acquireInput()

    const results = await Promise.all(
      MockUtils.Array<IdempotencyAcquireInput>(10, () => input).map((acquireInput) => service.acquire(acquireInput))
    )

    const acquired = results.filter(({ status }) => status === IdempotencyAcquireStatusEnum.ACQUIRED)
    expect(acquired).toHaveLength(1)
    expect(results.filter(({ status }) => status === IdempotencyAcquireStatusEnum.PROCESSING)).toHaveLength(9)
  })

  test('when a conflicting acquire contends with an uncommitted key, should return PROCESSING immediately and detect mismatch on retry', async () => {
    const input = acquireInput()
    const conflictingInput = acquireInput({ ...input, payload: { amount: 999, currency: 'BRL' } })
    const ownerTransaction = postgres.getDataSource().createQueryRunner()
    await ownerTransaction.connect()
    await ownerTransaction.startTransaction()
    let pendingAcquire: Promise<IdempotencyAcquireOutput> | undefined

    try {
      const first = await transactionalService.acquire(input, ownerTransaction.manager)
      if (first.status !== IdempotencyAcquireStatusEnum.ACQUIRED) TestUtils.fail('expected first acquire')

      pendingAcquire = service.acquire(conflictingInput)
      await expect(
        resolveBefore(pendingAcquire, 1_000, 'contended acquire waited for the advisory lock')
      ).resolves.toEqual({
        status: IdempotencyAcquireStatusEnum.PROCESSING
      })

      await ownerTransaction.commitTransaction()
      await expect(service.acquire(conflictingInput)).resolves.toEqual({
        status: IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH
      })
    } finally {
      if (ownerTransaction.isTransactionActive) await ownerTransaction.rollbackTransaction()
      await ownerTransaction.release()
      await pendingAcquire?.catch(() => undefined)
    }
  })

  test('when an external REPEATABLE READ snapshot predates the row, should expose the isolation requirement', async () => {
    const input = acquireInput()
    const ownerTransaction = postgres.getDataSource().createQueryRunner()
    const staleSnapshotTransaction = postgres.getDataSource().createQueryRunner()
    await ownerTransaction.connect()
    await ownerTransaction.startTransaction('READ COMMITTED')
    await staleSnapshotTransaction.connect()
    await staleSnapshotTransaction.startTransaction('REPEATABLE READ')

    try {
      await staleSnapshotTransaction.manager.getRepository(IdempotencyPostgresSchema).count()
      const first = await transactionalService.acquire(input, ownerTransaction.manager)
      if (first.status !== IdempotencyAcquireStatusEnum.ACQUIRED) TestUtils.fail('expected first acquire')
      await ownerTransaction.commitTransaction()

      await expect(transactionalService.acquire(input, staleSnapshotTransaction.manager)).rejects.toBeInstanceOf(
        QueryFailedError
      )
    } finally {
      if (ownerTransaction.isTransactionActive) await ownerTransaction.rollbackTransaction()
      if (staleSnapshotTransaction.isTransactionActive) await staleSnapshotTransaction.rollbackTransaction()
      await ownerTransaction.release()
      await staleSnapshotTransaction.release()
    }
  })

  test('when work outlives its processing TTL, should allow a second owner and reveal duplicate side effects', async () => {
    const input = acquireInput({ ttlSeconds: 1 })
    const firstOwner = await acquireOwner(input)
    const sideEffects: string[] = []
    sideEffects.push(`effect:${firstOwner}`)

    // The real one-second PostgreSQL TTL is the behavior under test.
    await new Promise((resolve) => setTimeout(resolve, 1_100))

    const reacquired = await service.acquire(input)
    if (reacquired.status !== IdempotencyAcquireStatusEnum.ACQUIRED)
      TestUtils.fail('expected expired key reacquisition')
    sideEffects.push(`effect:${reacquired.owner}`)

    await expect(service.complete(completeInput(input, firstOwner))).resolves.toEqual({
      status: IdempotencyCompleteStatus.NOT_OWNER
    })
    await expect(service.complete(completeInput(input, reacquired.owner))).resolves.toMatchObject({
      status: IdempotencyCompleteStatus.COMPLETED
    })
    expect(sideEffects).toHaveLength(2)
  })

  test('when acquire and complete run in a transaction, should commit and replay the response', async () => {
    const input = acquireInput()

    await postgres.getDataSource().transaction(async (transaction) => {
      const acquired = await transactionalService.acquire(input, transaction)
      if (acquired.status !== IdempotencyAcquireStatusEnum.ACQUIRED) TestUtils.fail('expected ACQUIRED')
      await transactionalService.complete({ ...ownership(input, acquired.owner), ttlSeconds, response }, transaction)
    })

    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.COMPLETED, response })
  })

  test('when fail runs in a transaction, should commit and replay the failed response', async () => {
    const input = acquireInput()
    const owner = await acquireOwner(input)
    const error = failResponse()

    await postgres.getDataSource().transaction(async (transaction) => {
      await transactionalService.fail({ ...ownership(input, owner), ttlSeconds, error }, transaction)
    })

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.FAILED,
      response: error
    })
  })

  test('when acquire rolls back, should leave the key available', async () => {
    const input = acquireInput()
    const rollback = TestUtils.thirdPartyError('rollback acquire')

    await expect(
      postgres.getDataSource().transaction(async (transaction) => {
        await transactionalService.acquire(input, transaction)
        throw rollback
      })
    ).rejects.toBe(rollback)

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.ACQUIRED,
      owner: expect.any(String)
    })
  })

  test('when complete and fail roll back, should leave the keys processing', async () => {
    const completeInput = acquireInput()
    const completeOwner = await acquireOwner(completeInput)
    const failInput = acquireInput()
    const failOwner = await acquireOwner(failInput)
    const error = failResponse({ statusCode: 500, body: { message: 'failed' } })
    const rollbackComplete = TestUtils.thirdPartyError('rollback complete')
    const rollbackFail = TestUtils.thirdPartyError('rollback fail')

    await expect(
      postgres.getDataSource().transaction(async (transaction) => {
        await transactionalService.complete(
          { ...ownership(completeInput, completeOwner), ttlSeconds, response },
          transaction
        )
        throw rollbackComplete
      })
    ).rejects.toBe(rollbackComplete)

    await expect(
      postgres.getDataSource().transaction(async (transaction) => {
        await transactionalService.fail({ ...ownership(failInput, failOwner), ttlSeconds, error }, transaction)
        throw rollbackFail
      })
    ).rejects.toBe(rollbackFail)

    await expect(service.acquire(completeInput)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
    await expect(service.acquire(failInput)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('when the processing record expires, should allow acquiring it again', async () => {
    const input = acquireInput({ ttlSeconds: 1 })
    await acquireOwner(input)

    // Real Postgres expiration: waits past the 1s TTL.
    await new Promise((resolve) => setTimeout(resolve, 1_100))

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.ACQUIRED,
      owner: expect.any(String)
    })
  })

  test('when a completed record expires, should reacquire it without replaying the old response', async () => {
    const input = acquireInput({ ttlSeconds: 1 })
    const owner = await acquireOwner(input)
    await service.complete({ ...ownership(input, owner), ttlSeconds: 1, response })

    // Wait past the real PostgreSQL replay TTL.
    await new Promise((resolve) => setTimeout(resolve, 1_100))

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.ACQUIRED,
      owner: expect.any(String)
    })
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('when a failed record expires, should reacquire it without replaying the old error', async () => {
    const input = acquireInput({ ttlSeconds: 1 })
    const owner = await acquireOwner(input)
    const error = failResponse()
    await service.fail({ ...ownership(input, owner), ttlSeconds: 1, error })

    // Wait past the real PostgreSQL replay TTL.
    await new Promise((resolve) => setTimeout(resolve, 1_100))

    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.ACQUIRED,
      owner: expect.any(String)
    })
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('when complete or fail extends the TTL, should start replay retention at the terminal transition', async () => {
    const completedInput = acquireInput({ ttlSeconds: 2 })
    const completedOwner = await acquireOwner(completedInput)
    const failedInput = acquireInput({ ttlSeconds: 2 })
    const failedOwner = await acquireOwner(failedInput)
    const error = failResponse()

    await new Promise((resolve) => setTimeout(resolve, 1_100))
    await service.complete({ ...ownership(completedInput, completedOwner), ttlSeconds: 2, response })
    await expect(service.fail({ ...ownership(failedInput, failedOwner), ttlSeconds: 2, error })).resolves.toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 1_100))

    await expect(service.acquire(completedInput)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.COMPLETED,
      response
    })
    await expect(service.acquire(failedInput)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.FAILED,
      response: error
    })
  })

  test('when another owner reacquires an expired key, should reject complete and fail from the old owner', async () => {
    const input = acquireInput({ ttlSeconds: 1 })
    const oldOwner = await acquireOwner(input)
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    const acquired = await service.acquire(input)
    if (acquired.status !== IdempotencyAcquireStatusEnum.ACQUIRED) TestUtils.fail('expected reacquisition')
    expect(acquired.owner).not.toBe(oldOwner)

    await expect(service.complete({ ...ownership(input, oldOwner), ttlSeconds, response })).resolves.toEqual({
      status: IdempotencyCompleteStatus.NOT_OWNER
    })
    await expect(service.fail({ ...ownership(input, oldOwner), ttlSeconds, error: failResponse() })).resolves.toBe(
      false
    )
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('when the same key is used in another scope, should treat it as a different key', async () => {
    const input = acquireInput()
    await acquireOwner(input)

    await expect(service.acquire(acquireInput({ ...input, scope: IdempotencyScopeEnum.EVENT }))).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.ACQUIRED,
      owner: expect.any(String)
    })
  })

  test('when the same key is used in another namespace, should treat it as a different key', async () => {
    const input = acquireInput()
    await acquireOwner(input)

    await expect(service.acquire(acquireInput({ ...input, namespace: 'payments' }))).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.ACQUIRED,
      owner: expect.any(String)
    })
  })
})
