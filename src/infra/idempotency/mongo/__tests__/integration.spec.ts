/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { MongoServerError } from 'mongodb'
import type { ClientSession } from 'mongoose'

import { CreateIdempotencyIndexes } from '@/infra/database/mongo/migrations/20261205044500000_createIdempotencyIndexes'
import type { IdempotencyMongoModelRepository } from '@/infra/database/mongo/schemas/idempotency'
import { IdempotencyMongo } from '@/infra/database/mongo/schemas/idempotency'
import { ApiInternalServerException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockInfraUtils, MockUtils, RetryPolicyTestUtils, TestUtils } from '@/utils/test'
import { TestMongoContainer } from '@/utils/test/e2e'

import type { IIdempotencyAdapter, IIdempotencyTransactionalAdapter } from '../../adapter'
import { IdempotencyEntity, IdempotencyScopeEnum, IdempotencyStatusEnum } from '../../entity'
import type { IdempotencyAcquireInput, IdempotencyFailInput, IdempotencyReleaseInput } from '../../types'
import { IdempotencyAcquireSchema, IdempotencyAcquireStatusEnum, IdempotencyCompleteStatus } from '../../types'
import { IdempotencyUtils } from '../../utils'
import { IdempotencyMongoRepository } from '../repository'
import { IdempotencyMongoService } from '../service'

describe(IdempotencyMongoService.name, () => {
  const mongo = new TestMongoContainer('idempotency_mongo_integration')
  const ttlSeconds = 60
  const response = {
    statusCode: 201,
    headers: { 'content-type': 'application/json' },
    body: { id: 'order-1' }
  }
  let service: IIdempotencyAdapter
  let transactionalService: IIdempotencyTransactionalAdapter<ClientSession>

  let idempotencyRepository: IdempotencyMongoModelRepository

  const createInput = (overrides: Partial<IdempotencyAcquireInput> = {}): IdempotencyAcquireInput =>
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

  const ownership = (input: IdempotencyAcquireInput, owner: string): IdempotencyReleaseInput => ({
    scope: input.scope,
    namespace: input.namespace,
    key: input.key,
    owner
  })

  const completeInput = (input: IdempotencyAcquireInput, owner: string) => ({
    ...ownership(input, owner),
    ttlSeconds,
    response: { ...response, headers: { ...response.headers } }
  })

  const failResponse = (overrides: Partial<IdempotencyFailInput['error']> = {}) => ({
    statusCode: Object.prototype.hasOwnProperty.call(overrides, 'statusCode') ? (overrides.statusCode ?? null) : 422,
    headers: overrides.headers ?? {},
    body: Object.prototype.hasOwnProperty.call(overrides, 'body') ? overrides.body : { message: 'invalid card' }
  })

  const acquireOwner = async (input: IdempotencyAcquireInput): Promise<string> => {
    const acquired = await service.acquire(input)
    if (acquired.status !== IdempotencyAcquireStatusEnum.ACQUIRED) throw TestUtils.thirdPartyError('Expected ACQUIRED')
    return acquired.owner
  }

  const waitPastTtl = () => new Promise((resolve) => setTimeout(resolve, 1_100))

  beforeAll(async () => {
    await mongo.start()

    const database = mongo.getConnection().db
    if (!database) throw TestUtils.thirdPartyError('Expected the MongoDB test database to be available')

    await new CreateIdempotencyIndexes().up(database)

    idempotencyRepository = new IdempotencyMongo().repository(mongo.getConnection())

    const repository = mongo.getDomainRepository(IdempotencyMongo, IdempotencyEntity, IdempotencyMongoRepository)

    const idempotencyService = new IdempotencyMongoService({
      repository,
      logger: MockInfraUtils.Logger()
    })

    service = idempotencyService
    transactionalService = idempotencyService
  })

  afterEach(async () => {
    TestUtils.restoreMocks()
    await idempotencyRepository.deleteMany({})
  })

  afterAll(async () => {
    await mongo.close()
  })

  test('acquires a new key and returns its owner', async () => {
    await expect(service.acquire(createInput())).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.ACQUIRED,
      owner: expect.any(String)
    })
  })

  test('returns PROCESSING for an active key with the same payload', async () => {
    const input = createInput()
    await acquireOwner(input)
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('when a repository call reuses its owner, should classify the stored status and fingerprint', async () => {
    const input = createInput()
    const owner = MockUtils.UUID()
    const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })
    const tryAcquireInput = IdempotencyUtils.createTryAcquireInput(input, owner)

    await expect(repository.tryAcquire(tryAcquireInput)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.ACQUIRED
    })
    await expect(repository.tryAcquire(tryAcquireInput)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.PROCESSING
    })

    await expect(repository.complete(completeInput(input, owner))).resolves.toMatchObject({
      status: IdempotencyCompleteStatus.COMPLETED
    })
    await expect(repository.tryAcquire(tryAcquireInput)).resolves.toMatchObject({
      status: IdempotencyAcquireStatusEnum.COMPLETED
    })

    const changedPayload = createInput({ ...input, payload: { amount: 999, currency: 'BRL' } })
    await expect(repository.tryAcquire(IdempotencyUtils.createTryAcquireInput(changedPayload, owner))).resolves.toEqual(
      { status: IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH }
    )
  })

  test('does not change timestamps when an active key is acquired again', async () => {
    const input = createInput()
    await acquireOwner(input)
    const before = await idempotencyRepository.findOne({
      scope: input.scope,
      namespace: input.namespace,
      key: input.key
    })

    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })

    const after = await idempotencyRepository.findOne({
      scope: input.scope,
      namespace: input.namespace,
      key: input.key
    })
    expect(after?.updatedAt).toEqual(before?.updatedAt)
    expect(after?.expiresAt).toEqual(before?.expiresAt)
  })

  test('returns PAYLOAD_MISMATCH for an active key with another payload', async () => {
    const input = createInput()
    await acquireOwner(input)
    await expect(service.acquire(createInput({ ...input, payload: { amount: 999 } }))).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH
    })
  })

  test('canonicalizes payloads regardless of object key order', async () => {
    const input = createInput({ payload: { amount: 100, currency: 'BRL' } })
    await acquireOwner(input)
    await expect(
      service.acquire(createInput({ ...input, payload: { currency: 'BRL', amount: 100 } }))
    ).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.PROCESSING
    })
  })

  test('treats another scope or namespace as a different key', async () => {
    const input = createInput()
    await acquireOwner(input)
    await expect(service.acquire(createInput({ ...input, scope: IdempotencyScopeEnum.EVENT }))).resolves.toMatchObject({
      status: IdempotencyAcquireStatusEnum.ACQUIRED
    })
    await expect(service.acquire(createInput({ ...input, namespace: 'payments' }))).resolves.toMatchObject({
      status: IdempotencyAcquireStatusEnum.ACQUIRED
    })
  })

  test('completes the record and replays the stored response', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    await expect(service.complete(completeInput(input, owner))).resolves.toEqual({
      status: IdempotencyCompleteStatus.COMPLETED,
      response
    })
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.COMPLETED, response })
  })

  test('when a completed response omits body, should omit the field in Mongo and replay undefined', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const responseWithoutBody = { ...response, body: undefined }

    await expect(service.complete({ ...completeInput(input, owner), response: responseWithoutBody })).resolves.toEqual({
      status: IdempotencyCompleteStatus.COMPLETED,
      response: responseWithoutBody
    })

    const stored = await idempotencyRepository.findOne({
      scope: input.scope,
      namespace: input.namespace,
      key: input.key
    })
    expect(stored?.responseBody).toEqual({ v: 1, headers: responseWithoutBody.headers })
    expect(stored?.responseBody).not.toHaveProperty('body')
    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.COMPLETED,
      response: responseWithoutBody
    })
  })

  test('when complete receives a null body, should reject it under the response schema', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const invalid = {
      ...completeInput(input, owner),
      response: { ...response, body: null }
    } as never

    await TestUtils.expectZodError(
      () => service.complete(invalid),
      (issues) => expect(issues.map(({ path }) => path)).toContain('response')
    )
  })

  test('filters disallowed response headers before storing and replaying', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const complete = {
      ...completeInput(input, owner),
      response: {
        ...response,
        headers: {
          'Content-Type': 'application/json',
          Location: '/orders/order-1',
          ETag: 'order-v1',
          'Set-Cookie': 'session=secret',
          Authorization: 'Bearer secret'
        }
      }
    }
    const safeResponse = {
      ...response,
      headers: { 'content-type': 'application/json', location: '/orders/order-1', etag: 'order-v1' }
    }
    await expect(service.complete(complete)).resolves.toEqual({
      status: IdempotencyCompleteStatus.COMPLETED,
      response: safeResponse
    })
    const stored = await idempotencyRepository.findOne({
      scope: input.scope,
      namespace: input.namespace,
      key: input.key
    })
    expect(stored?.responseBody).toEqual({ v: 1, headers: safeResponse.headers, body: safeResponse.body })
    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.COMPLETED,
      response: safeResponse
    })
  })

  test('returns NOT_PROCESSING when completing a missing key', async () => {
    await expect(service.complete(completeInput(createInput(), MockUtils.UUID()))).resolves.toEqual({
      status: IdempotencyCompleteStatus.NOT_PROCESSING
    })
  })

  test('returns NOT_OWNER when another owner tries to complete', async () => {
    const input = createInput()
    await acquireOwner(input)
    await expect(service.complete(completeInput(input, MockUtils.UUID()))).resolves.toEqual({
      status: IdempotencyCompleteStatus.NOT_OWNER
    })
  })

  test('returns EXPIRED when the processing owner completes after expiration', async () => {
    const input = createInput({ ttlSeconds: 1 })
    const owner = await acquireOwner(input)
    await waitPastTtl()
    await expect(service.complete(completeInput(input, owner))).resolves.toEqual({
      status: IdempotencyCompleteStatus.EXPIRED
    })
  })

  test('does not complete a record twice', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const complete = completeInput(input, owner)
    await service.complete(complete)
    await expect(service.complete(complete)).resolves.toEqual({ status: IdempotencyCompleteStatus.NOT_PROCESSING })
  })

  test('replays a failed response', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const error = failResponse()
    await expect(service.fail({ ...ownership(input, owner), ttlSeconds, error })).resolves.toBe(true)
    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.FAILED,
      response: error
    })
  })

  test('returns FAILED without a response when failure has no error metadata', async () => {
    const input = createInput()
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

  test('when a failed response omits body, should omit the field in Mongo and replay undefined', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const error = failResponse({ statusCode: 422, body: undefined })

    await expect(service.fail({ ...ownership(input, owner), ttlSeconds, error })).resolves.toBe(true)

    const stored = await idempotencyRepository.findOne({
      scope: input.scope,
      namespace: input.namespace,
      key: input.key
    })
    expect(stored?.responseBody).toEqual({ v: 1, headers: error.headers })
    expect(stored?.responseBody).not.toHaveProperty('body')
    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.FAILED,
      response: error
    })
  })

  test('when fail receives a null body, should reject it under the response schema', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const error = { ...failResponse(), body: null }

    await TestUtils.expectZodError(
      () => service.fail({ ...ownership(input, owner), ttlSeconds, error } as never),
      (issues) => expect(issues.map(({ path }) => path)).toContain('error')
    )
  })

  test('does not allow another owner to fail a key', async () => {
    const input = createInput()
    await acquireOwner(input)
    await expect(
      service.fail({ ...ownership(input, MockUtils.UUID()), ttlSeconds, error: failResponse() })
    ).resolves.toBe(false)
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('does not fail an expired key', async () => {
    const input = createInput({ ttlSeconds: 1 })
    const owner = await acquireOwner(input)
    await waitPastTtl()
    await expect(service.fail({ ...ownership(input, owner), ttlSeconds, error: failResponse() })).resolves.toBe(false)
  })

  test('releases a key so another request can acquire it', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    await expect(service.release(ownership(input, owner))).resolves.toBe(true)
    await expect(service.acquire(input)).resolves.toMatchObject({ status: IdempotencyAcquireStatusEnum.ACQUIRED })
  })

  test('does not allow another owner to release a key', async () => {
    const input = createInput()
    await acquireOwner(input)
    await expect(service.release(ownership(input, MockUtils.UUID()))).resolves.toBe(false)
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('does not release a completed key', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    await service.complete(completeInput(input, owner))
    await expect(service.release(ownership(input, owner))).resolves.toBe(false)
    await expect(service.acquire(input)).resolves.toMatchObject({ status: IdempotencyAcquireStatusEnum.COMPLETED })
  })

  test('allows only one of many concurrent acquisitions for a missing key', async () => {
    const input = createInput()
    const results = await Promise.all(Array.from({ length: 10 }, () => service.acquire(input)))
    expect(results.filter(({ status }) => status === IdempotencyAcquireStatusEnum.ACQUIRED)).toHaveLength(1)
    expect(results.filter(({ status }) => status === IdempotencyAcquireStatusEnum.PROCESSING)).toHaveLength(9)
  })

  test('allows only one concurrent acquisition after expiration', async () => {
    const input = createInput({ ttlSeconds: 1 })
    await acquireOwner(input)
    await waitPastTtl()
    const results = await Promise.all(Array.from({ length: 10 }, () => service.acquire(input)))
    expect(results.filter(({ status }) => status === IdempotencyAcquireStatusEnum.ACQUIRED)).toHaveLength(1)
    expect(results.filter(({ status }) => status === IdempotencyAcquireStatusEnum.PROCESSING)).toHaveLength(9)
  })

  test('does not allow a previous owner to complete or fail after another owner reacquires an expired key', async () => {
    const input = createInput({ ttlSeconds: 1 })
    const oldOwner = await acquireOwner(input)
    await waitPastTtl()

    const reacquired = await service.acquire(input)
    if (reacquired.status !== IdempotencyAcquireStatusEnum.ACQUIRED)
      throw TestUtils.thirdPartyError('Expected reacquisition')
    expect(reacquired.owner).not.toBe(oldOwner)

    await expect(service.complete(completeInput(input, oldOwner))).resolves.toEqual({
      status: IdempotencyCompleteStatus.NOT_OWNER
    })
    await expect(service.fail({ ...ownership(input, oldOwner), ttlSeconds, error: failResponse() })).resolves.toBe(
      false
    )
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('allows a different payload after the prior record expires', async () => {
    const input = createInput({ ttlSeconds: 1 })
    await acquireOwner(input)
    await waitPastTtl()
    await expect(service.acquire(createInput({ ...input, payload: { new: true } }))).resolves.toMatchObject({
      status: IdempotencyAcquireStatusEnum.ACQUIRED
    })
  })

  test('keeps the record id independent from owner across expiration', async () => {
    const input = createInput({ ttlSeconds: 1 })
    const first = await service.acquire(input)
    if (first.status !== IdempotencyAcquireStatusEnum.ACQUIRED)
      throw TestUtils.thirdPartyError('Expected initial acquisition')
    const before = await idempotencyRepository.findOne({
      scope: input.scope,
      namespace: input.namespace,
      key: input.key
    })
    expect(before?.id).toEqual(expect.any(String))
    expect(before?.id).not.toBe(first.owner)

    await waitPastTtl()
    const second = await service.acquire(input)
    if (second.status !== IdempotencyAcquireStatusEnum.ACQUIRED)
      throw TestUtils.thirdPartyError('Expected reacquisition')
    const after = await idempotencyRepository.findOne({
      scope: input.scope,
      namespace: input.namespace,
      key: input.key
    })
    expect(after?.id).toBe(before?.id)
    expect(after?.owner).toBe(second.owner)
  })

  test('reacquires an expired completed record without replaying its old response', async () => {
    const input = createInput({ ttlSeconds: 1 })
    const owner = await acquireOwner(input)
    await service.complete({ ...completeInput(input, owner), ttlSeconds: 1 })
    await waitPastTtl()
    await expect(service.acquire(input)).resolves.toMatchObject({ status: IdempotencyAcquireStatusEnum.ACQUIRED })
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('reacquires an expired failed record without replaying its old error', async () => {
    const input = createInput({ ttlSeconds: 1 })
    const owner = await acquireOwner(input)
    await service.fail({ ...ownership(input, owner), ttlSeconds: 1, error: failResponse() })
    await waitPastTtl()
    await expect(service.acquire(input)).resolves.toMatchObject({ status: IdempotencyAcquireStatusEnum.ACQUIRED })
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('starts completed and failed replay TTLs from their terminal transitions', async () => {
    const completedKey = createInput({ ttlSeconds: 2 })
    const completedOwner = await acquireOwner(completedKey)
    const failedKey = createInput({ ttlSeconds: 2 })
    const failedOwner = await acquireOwner(failedKey)
    const error = failResponse()

    await waitPastTtl()
    await service.complete({ ...completeInput(completedKey, completedOwner), ttlSeconds: 2 })
    await expect(service.fail({ ...ownership(failedKey, failedOwner), ttlSeconds: 2, error })).resolves.toBe(true)
    await waitPastTtl()

    await expect(service.acquire(completedKey)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.COMPLETED,
      response
    })
    await expect(service.acquire(failedKey)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.FAILED,
      response: error
    })
  })

  test('returns EXPIRED rather than deleting an expired record', async () => {
    const input = createInput({ ttlSeconds: 1 })
    const owner = await acquireOwner(input)
    await waitPastTtl()
    await expect(service.complete(completeInput(input, owner))).resolves.toEqual({
      status: IdempotencyCompleteStatus.EXPIRED
    })
  })

  test('allows only one transition when complete and fail race', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const [complete, failed] = await Promise.all([
      service.complete(completeInput(input, owner)),
      service.fail({ ...ownership(input, owner), ttlSeconds, error: failResponse() })
    ])
    expect(Number(complete.status === IdempotencyCompleteStatus.COMPLETED) + Number(failed)).toBe(1)
    const final = await service.acquire(input)
    expect([IdempotencyAcquireStatusEnum.COMPLETED, IdempotencyAcquireStatusEnum.FAILED]).toContain(final.status)
  })

  test('allows only one transition when complete and release race', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const [complete, released] = await Promise.all([
      service.complete(completeInput(input, owner)),
      service.release(ownership(input, owner))
    ])
    expect(Number(complete.status === IdempotencyCompleteStatus.COMPLETED) + Number(released)).toBe(1)
    const final = await service.acquire(input)
    expect([IdempotencyAcquireStatusEnum.ACQUIRED, IdempotencyAcquireStatusEnum.COMPLETED]).toContain(final.status)
  })

  test('commits acquire and complete when passed a caller-owned session', async () => {
    const input = createInput()
    const session = await mongo.getConnection().startSession()
    try {
      session.startTransaction()
      const acquired = await transactionalService.acquire(input, session)
      if (acquired.status !== IdempotencyAcquireStatusEnum.ACQUIRED)
        throw TestUtils.thirdPartyError('Expected ACQUIRED in transaction')
      await transactionalService.complete(completeInput(input, acquired.owner), session)
      await session.commitTransaction()
    } finally {
      await session.endSession()
    }
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.COMPLETED, response })
  })

  test('rolls back acquire when the caller aborts its session', async () => {
    const input = createInput()
    const session = await mongo.getConnection().startSession()
    try {
      session.startTransaction()
      await transactionalService.acquire(input, session)
      await session.abortTransaction()
    } finally {
      await session.endSession()
    }
    await expect(service.acquire(input)).resolves.toMatchObject({ status: IdempotencyAcquireStatusEnum.ACQUIRED })
  })

  test('does not release an expired key', async () => {
    const input = createInput({ ttlSeconds: 1 })
    const owner = await acquireOwner(input)
    await waitPastTtl()
    await expect(service.release(ownership(input, owner))).resolves.toBe(false)
  })

  test('does not release a failed key', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    await service.fail({ ...ownership(input, owner), ttlSeconds, error: failResponse() })
    await expect(service.release(ownership(input, owner))).resolves.toBe(false)
  })

  test('recognizes expirations before the server timestamp', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    await idempotencyRepository.updateOne(
      { scope: input.scope, namespace: input.namespace, key: input.key },
      [{ $set: { expiresAt: { $add: ['$$NOW', -10] } } }],
      { updatePipeline: true }
    )
    await expect(service.complete(completeInput(input, owner))).resolves.toEqual({
      status: IdempotencyCompleteStatus.EXPIRED
    })
  })

  test('treats an expiration at the server timestamp as expired', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    await idempotencyRepository.updateOne(
      { scope: input.scope, namespace: input.namespace, key: input.key },
      [{ $set: { expiresAt: '$$NOW' } }],
      { updatePipeline: true }
    )
    await expect(service.complete(completeInput(input, owner))).resolves.toEqual({
      status: IdempotencyCompleteStatus.EXPIRED
    })
  })

  test('accepts an expiration after the server timestamp', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    await idempotencyRepository.updateOne(
      { scope: input.scope, namespace: input.namespace, key: input.key },
      [{ $set: { expiresAt: { $add: ['$$NOW', 5_000] } } }],
      { updatePipeline: true }
    )
    await expect(service.complete(completeInput(input, owner))).resolves.toMatchObject({
      status: IdempotencyCompleteStatus.COMPLETED
    })
  })

  test('allows only one concurrent completion by the same owner', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const results = await Promise.all(Array.from({ length: 8 }, () => service.complete(completeInput(input, owner))))
    expect(results.filter(({ status }) => status === IdempotencyCompleteStatus.COMPLETED)).toHaveLength(1)
    expect(results.filter(({ status }) => status === IdempotencyCompleteStatus.NOT_PROCESSING)).toHaveLength(7)
  })

  test('keeps the state consistent when release races with acquire', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const [released, acquired] = await Promise.all([service.release(ownership(input, owner)), service.acquire(input)])
    expect(released).toBe(true)
    if (acquired.status === IdempotencyAcquireStatusEnum.ACQUIRED) {
      await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
    } else {
      expect(acquired).toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
      await expect(service.acquire(input)).resolves.toMatchObject({ status: IdempotencyAcquireStatusEnum.ACQUIRED })
    }
  })

  test('allows only one operation when fail races with release', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const [failed, released] = await Promise.all([
      service.fail({ ...ownership(input, owner), ttlSeconds, error: failResponse() }),
      service.release(ownership(input, owner))
    ])
    expect(Number(failed) + Number(released)).toBe(1)
    const next = await service.acquire(input)
    if (failed) {
      expect(next).toMatchObject({ status: IdempotencyAcquireStatusEnum.FAILED })
    } else {
      expect(next).toMatchObject({ status: IdempotencyAcquireStatusEnum.ACQUIRED })
    }
  })

  test('commits fail when passed a caller-owned session', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    const error = failResponse()
    const session = await mongo.getConnection().startSession()
    try {
      session.startTransaction()
      await transactionalService.fail({ ...ownership(input, owner), ttlSeconds, error }, session)
      await session.commitTransaction()
    } finally {
      await session.endSession()
    }
    await expect(service.acquire(input)).resolves.toEqual({
      status: IdempotencyAcquireStatusEnum.FAILED,
      response: error
    })
  })

  test('rolls back complete and fail when the caller aborts its session', async () => {
    const completeKey = createInput()
    const completeOwner = await acquireOwner(completeKey)
    const failKey = createInput()
    const failOwner = await acquireOwner(failKey)
    const session = await mongo.getConnection().startSession()
    try {
      session.startTransaction()
      await transactionalService.complete(completeInput(completeKey, completeOwner), session)
      await transactionalService.fail({ ...ownership(failKey, failOwner), ttlSeconds, error: failResponse() }, session)
      await session.abortTransaction()
    } finally {
      await session.endSession()
    }
    await expect(service.acquire(completeKey)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
    await expect(service.acquire(failKey)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('propagates transaction conflicts instead of retrying an external session', async () => {
    const input = createInput()
    const winnerSession = await mongo.getConnection().startSession()
    const competingSession = await mongo.getConnection().startSession()
    try {
      winnerSession.startTransaction()
      competingSession.startTransaction()
      const winner = await transactionalService.acquire(input, winnerSession)
      if (winner.status !== IdempotencyAcquireStatusEnum.ACQUIRED)
        throw TestUtils.thirdPartyError('Expected first transaction to acquire')

      const competingAcquisition = transactionalService.acquire(input, competingSession).then(
        (result) => ({ result }),
        (error: unknown) => ({ error })
      )
      await winnerSession.commitTransaction()
      const outcome = await competingAcquisition
      if ('error' in outcome) {
        const conflict = outcome.error as { code?: number; codeName?: string }
        expect([11000, 112, 251].includes(conflict.code ?? -1) || conflict.codeName === 'WriteConflict').toBe(true)
      } else {
        expect(outcome.result).toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
      }
    } finally {
      if (competingSession.inTransaction()) await competingSession.abortTransaction()
      await Promise.all([winnerSession.endSession(), competingSession.endSession()])
    }
    await expect(service.acquire(input)).resolves.toEqual({ status: IdempotencyAcquireStatusEnum.PROCESSING })
  })

  test('rejects a completed record with a corrupted stored response', async () => {
    const input = createInput()
    const owner = await acquireOwner(input)
    await service.complete(completeInput(input, owner))
    await idempotencyRepository.updateOne(
      { scope: input.scope, namespace: input.namespace, key: input.key },
      { $set: { responseBody: { v: 2, headers: {}, body: {} } } }
    )
    await expect(service.acquire(input)).rejects.toBeInstanceOf(ApiInternalServerException)
  })

  test('uses the unique index to enforce the full scope-namespace-key identity', async () => {
    const input = createInput()
    await acquireOwner(input)
    await expect(service.acquire(createInput({ ...input, scope: IdempotencyScopeEnum.EVENT }))).resolves.toMatchObject({
      status: IdempotencyAcquireStatusEnum.ACQUIRED
    })
    await expect(service.acquire(createInput({ ...input, namespace: 'payments' }))).resolves.toMatchObject({
      status: IdempotencyAcquireStatusEnum.ACQUIRED
    })
    expect(
      await idempotencyRepository.countDocuments({ scope: input.scope, namespace: input.namespace, key: input.key })
    ).toBe(1)
    expect(await idempotencyRepository.countDocuments({ status: IdempotencyStatusEnum.PROCESSING })).toBe(3)
  })

  describe('RetryPolicy integration', () => {
    const retryPolicyTestUtils = new RetryPolicyTestUtils({
      channelName: 'nestjs:resilience:retry',
      policyName: IdempotencyMongoRepository.TRY_ACQUIRED_RETRY_POLICY
    })

    test('retries when a concurrent upsert raises a duplicate-key error (E11000)', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = {
        ...IdempotencyUtils.createTryAcquireInput(input, owner),
        owner: MockUtils.UUID()
      }
      const error = new MongoServerError({ message: 'E11000 duplicate key error' })
      error.code = 11000

      // Force one duplicate-key conflict, then use the real Mongo model on retry.
      TestUtils.spyOn(idempotencyRepository, 'updateOne').mockRejectedValueOnce(error)
      const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })

      await retryPolicyTestUtils.captureRetryEvents(async (events) => {
        await expect(repository.tryAcquire(tryAcquireInput)).resolves.toEqual({
          status: IdempotencyAcquireStatusEnum.PROCESSING
        })
        expect(events.map(({ attempt }) => attempt)).toEqual([1])
      })
    })

    test('retries when a WriteConflict error code occurs', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = IdempotencyUtils.createTryAcquireInput(input, owner)
      const error = new MongoServerError({ message: 'WriteConflict' })
      error.code = 112

      TestUtils.spyOn(idempotencyRepository, 'updateOne')
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce({ matchedCount: 1 })
      const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })

      await retryPolicyTestUtils.captureRetryEvents(async (events) => {
        await expect(repository.tryAcquire(tryAcquireInput)).resolves.toEqual({
          status: IdempotencyAcquireStatusEnum.ACQUIRED
        })
        expect(events.map(({ attempt }) => attempt)).toEqual([1])
      })
    })

    test('retries when a TransientTransactionError label is present', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = IdempotencyUtils.createTryAcquireInput(input, owner)
      const error = new MongoServerError({ message: 'Transient transaction error' })
      error.addErrorLabel('TransientTransactionError')
      TestUtils.spyOn(idempotencyRepository, 'updateOne')
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce({ matchedCount: 1 })
      const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })

      await retryPolicyTestUtils.captureRetryEvents(async (events) => {
        await expect(repository.tryAcquire(tryAcquireInput)).resolves.toEqual({
          status: IdempotencyAcquireStatusEnum.ACQUIRED
        })
        expect(events.map(({ attempt }) => attempt)).toEqual([1])
      })
    })

    test('retries when the Mongo error code name is WriteConflict', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = IdempotencyUtils.createTryAcquireInput(input, owner)
      const error = new MongoServerError({ message: 'WriteConflict' })
      error.code = 12345
      error.codeName = 'WriteConflict'
      TestUtils.spyOn(idempotencyRepository, 'updateOne')
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce({ matchedCount: 1 })
      const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })

      await retryPolicyTestUtils.captureRetryEvents(async (events) => {
        await expect(repository.tryAcquire(tryAcquireInput)).resolves.toEqual({
          status: IdempotencyAcquireStatusEnum.ACQUIRED
        })
        expect(events.map(({ attempt }) => attempt)).toEqual([1])
      })
    })

    test('does not retry when a non-retryable MongoServerError occurs', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = IdempotencyUtils.createTryAcquireInput(input, owner)
      const error = new MongoServerError({ message: 'SomeOtherError' })
      error.code = 12345 // Not retryable

      TestUtils.spyOn(idempotencyRepository, 'updateOne').mockRejectedValue(error)
      const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })

      await retryPolicyTestUtils.captureRetryEvents(async (events) => {
        await expect(repository.tryAcquire(tryAcquireInput)).rejects.toBe(error)
        expect(events).toHaveLength(0)
      })
    })

    test('does not retry when a non-Mongo error occurs', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = IdempotencyUtils.createTryAcquireInput(input, owner)
      const error = TestUtils.thirdPartyError('Non-Mongo database failure')
      TestUtils.spyOn(idempotencyRepository, 'updateOne').mockRejectedValue(error)
      const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })

      await retryPolicyTestUtils.captureRetryEvents(async (events) => {
        await expect(repository.tryAcquire(tryAcquireInput)).rejects.toBe(error)
        expect(events).toHaveLength(0)
      })
    })

    test('rejects with the last retryable error after exhausting attempts', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = IdempotencyUtils.createTryAcquireInput(input, owner)
      const error = new MongoServerError({ message: 'Persistent duplicate-key conflict' })
      error.code = 11000
      TestUtils.spyOn(idempotencyRepository, 'updateOne').mockRejectedValue(error)
      const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })

      await retryPolicyTestUtils.captureRetryEvents(async (events) => {
        await expect(repository.tryAcquire(tryAcquireInput)).rejects.toBe(error)
        expect(events.map(({ attempt }) => attempt)).toEqual([1, 2, 3, 4])
      })
    })

    test('does not retry when a caller-owned session is provided', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = IdempotencyUtils.createTryAcquireInput(input, owner)
      const session = await idempotencyRepository.startSession()
      try {
        session.startTransaction()

        // Mock to simulate a conflict, but retry shouldn't happen
        const error = new MongoServerError({ message: 'WriteConflict' })
        error.code = 112
        error.codeName = 'WriteConflict'

        TestUtils.spyOn(idempotencyRepository, 'updateOne').mockRejectedValue(error)
        const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })

        await retryPolicyTestUtils.captureRetryEvents(async (events) => {
          await expect(repository.tryAcquire(tryAcquireInput, session)).rejects.toBe(error)
          expect(events).toHaveLength(0)
        })
      } finally {
        await session.endSession()
      }
    })

    test('uses exponential backoff before succeeding on retry', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = IdempotencyUtils.createTryAcquireInput(input, owner)
      const errors = Array.from({ length: 4 }, (_, i) => {
        const error = new MongoServerError({ message: `Conflict ${i}` })
        error.code = 11000
        return error
      })

      let callCount = 0
      const mock = TestUtils.mockImplementation<Promise<{ matchedCount: number }>>(() => {
        if (callCount < 4) {
          callCount++
          return Promise.reject(errors[callCount - 1])
        }
        return Promise.resolve({ matchedCount: 1 })
      })

      TestUtils.spyOn(idempotencyRepository, 'updateOne').mockImplementation(mock)
      const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })

      await retryPolicyTestUtils.captureRetryEvents(async (events) => {
        await expect(repository.tryAcquire(tryAcquireInput)).resolves.toEqual({
          status: IdempotencyAcquireStatusEnum.ACQUIRED
        })

        expect(events.map(({ attempt }) => attempt)).toEqual([1, 2, 3, 4])
        expect(events.map(({ error }) => error)).toEqual(errors)
        const maxDelays = [5, 10, 20, 40]
        events.forEach(({ delayMs }, index) => {
          expect(delayMs).toBeGreaterThanOrEqual(0)
          expect(delayMs).toBeLessThan(maxDelays[index])
        })
      })
    })

    test('retries when the record disappears between upsert and read', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = {
        ...IdempotencyUtils.createTryAcquireInput(input, owner),
        owner: MockUtils.UUID()
      }
      const emptyAggregate = {
        session: TestUtils.mockReturnValue<unknown>(),
        exec: TestUtils.mockResolvedValue<unknown[]>([])
      }
      emptyAggregate.session.mockReturnValue(emptyAggregate)
      TestUtils.spyOn(idempotencyRepository, 'aggregate').mockReturnValueOnce(emptyAggregate as never)
      const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })

      await retryPolicyTestUtils.captureRetryEvents(async (events) => {
        await expect(repository.tryAcquire(tryAcquireInput)).resolves.toEqual({
          status: IdempotencyAcquireStatusEnum.PROCESSING
        })
        expect(events.map(({ attempt }) => attempt)).toEqual([1])
      })
    })

    test('does not retry RETRY results when a caller-owned session is provided', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = {
        ...IdempotencyUtils.createTryAcquireInput(input, owner),
        owner: MockUtils.UUID()
      }
      const emptyAggregate = {
        session: TestUtils.mockReturnValue<unknown>(),
        exec: TestUtils.mockResolvedValue<unknown[]>([])
      }
      emptyAggregate.session.mockReturnValue(emptyAggregate)
      TestUtils.spyOn(idempotencyRepository, 'aggregate').mockReturnValue(emptyAggregate as never)
      const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })
      const session = await idempotencyRepository.startSession()

      try {
        session.startTransaction()
        await retryPolicyTestUtils.captureRetryEvents(async (events) => {
          await expect(repository.tryAcquire(tryAcquireInput, session)).rejects.toMatchObject({
            metadata: { code: 'MONGO_IDEMPOTENCY_ACQUIRE_CONTENTION' }
          })
          expect(events).toHaveLength(0)
        })
      } finally {
        if (session.inTransaction()) await session.abortTransaction()
        await session.endSession()
      }
    })

    test('throws contention error after exhausting RETRY results', async () => {
      const input = createInput()
      const owner = await acquireOwner(input)
      const tryAcquireInput = {
        ...IdempotencyUtils.createTryAcquireInput(input, owner),
        owner: MockUtils.UUID()
      }
      const emptyAggregate = {
        session: TestUtils.mockReturnValue<unknown>(),
        exec: TestUtils.mockResolvedValue<unknown[]>([])
      }
      emptyAggregate.session.mockReturnValue(emptyAggregate)
      TestUtils.spyOn(idempotencyRepository, 'aggregate').mockReturnValue(emptyAggregate as never)
      const repository = new IdempotencyMongoRepository({ repository: idempotencyRepository })

      await retryPolicyTestUtils.captureRetryEvents(async (events) => {
        await expect(repository.tryAcquire(tryAcquireInput)).rejects.toMatchObject({
          metadata: { code: 'MONGO_IDEMPOTENCY_ACQUIRE_CONTENTION' }
        })
        expect(events.map(({ attempt }) => attempt)).toEqual([1, 2, 3, 4])
      })
    })
  })
})
