/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/distributed-lock.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import type { Document, PaginateModel } from 'mongoose'
import mongoose from 'mongoose'
import paginate from 'mongoose-paginate-v2'
import { BaseEntity as TypeOrmBaseEntity,EntitySchema } from 'typeorm'

import { MongoRepository } from '@/infra/repository/mongo/repository'
import { PostgresRepository } from '@/infra/repository/postgres/repository'
import { ApiFencingTokenRejectedError } from '@/infra/repository/types'
import type { IEntity } from '@/utils/domain'
import { Schema } from '@/utils/schema'
import { MockInfraUtils, MockUtils, TestUtils } from '@/utils/test'
import { TestMongoContainer, TestPostgresContainer, TestRedisContainer } from '@/utils/test/e2e'

import type { IDistributedLockAdapter } from '../adapter'
import { DistributedLockService } from '../service'
import { DistributedLockTryAcquireLockSchema } from '../types'

type LockProtectedResourceDocument = Document & {
  _id: mongoose.Types.ObjectId
  fencingToken: bigint
  value: string
}

class LockProtectedResourceEntity implements IEntity {
  readonly id!: string
  fencingToken!: bigint
  value!: string

  constructor(resource: LockProtectedResourceEntity) {
    Object.assign(this, resource)
  }
  createdAt!: Date
  updatedAt!: Date
  deletedAt?: Date | null | undefined

  toData() {
    return { id: this.id, fencingToken: this.fencingToken, value: this.value }
  }
}

const LockProtectedResourceSchema = new mongoose.Schema<LockProtectedResourceDocument>(
  {
    fencingToken: { type: mongoose.Schema.Types.BigInt, required: true },
    value: { type: String, required: true }
  },
  { toJSON: { virtuals: true }, toObject: { virtuals: true } }
)
LockProtectedResourceSchema.plugin(paginate)

class PostgresLockProtectedResourceEntity extends TypeOrmBaseEntity implements IEntity {
  id!: string
  fencingToken!: bigint | null
  value!: string

  constructor(resource?: Partial<PostgresLockProtectedResourceEntity>) {
    super()
    Object.assign(this, resource)
  }
  createdAt!: Date
  updatedAt!: Date
  deletedAt?: Date | null | undefined

  toData() {
    return { id: this.id, fencingToken: this.fencingToken, value: this.value }
  }
}

const PostgresLockProtectedResourceSchema = new EntitySchema<PostgresLockProtectedResourceEntity>({
  name: 'PostgresLockProtectedResourceEntity',
  target: PostgresLockProtectedResourceEntity,
  tableName: 'distributed_lock_protected_resource_test',
  columns: {
    id: { type: 'uuid', primary: true },
    fencingToken: {
      type: 'bigint',
      name: 'fencing_token',
      nullable: true,
      transformer: {
        to: (value: bigint | null | undefined) => value?.toString() ?? null,
        from: (value: string | null) => (value === null ? null : BigInt(value))
      }
    },
    value: { type: 'text' }
  }
})

describe(DistributedLockService.name, () => {
  const redisContainer = new TestRedisContainer()
  const mongoContainer = new TestMongoContainer('distributed_lock_repository_integration')
  const postgresContainer = new TestPostgresContainer((container) => ({
    type: 'postgres',
    url: container.getConnectionUri(),
    entities: [PostgresLockProtectedResourceSchema],
    synchronize: true,
    logging: false
  }))

  let service: IDistributedLockAdapter

  let resourceModel: PaginateModel<LockProtectedResourceDocument>
  let resourceRepository: MongoRepository<LockProtectedResourceDocument, LockProtectedResourceEntity>
  let postgresRepository: PostgresRepository<PostgresLockProtectedResourceEntity, PostgresLockProtectedResourceEntity>

  const lockInput = (key: string, ttlSeconds = 30) =>
    Schema.mock(DistributedLockTryAcquireLockSchema).generate({ overrides: { key, ttlSeconds } })

  beforeAll(async () => {
    await Promise.all([redisContainer.start(), mongoContainer.start(), postgresContainer.start()])
    service = new DistributedLockService({ cache: redisContainer.getCache(), logger: MockInfraUtils.Logger() })
    resourceModel = mongoContainer
      .getConnection()
      .model<LockProtectedResourceDocument, PaginateModel<LockProtectedResourceDocument>>(
        PostgresLockProtectedResourceEntity.name,
        LockProtectedResourceSchema
      )
    resourceRepository = new MongoRepository({ repository: resourceModel, entity: LockProtectedResourceEntity })
    postgresRepository = postgresContainer.getDomainRepository(
      PostgresLockProtectedResourceEntity,
      PostgresLockProtectedResourceEntity,
      PostgresRepository
    )
  })

  afterEach(async () => {
    await Promise.all([
      redisContainer.getClient().flushdb(),
      resourceModel.deleteMany({}),
      postgresContainer.getNativeRepository(PostgresLockProtectedResourceEntity).clear()
    ])
  })

  afterAll(async () => {
    await Promise.all([redisContainer.close(), mongoContainer.close(), postgresContainer.close()])
  })

  test('when releasing and reacquiring a lock, should return an increasing fencing token', async () => {
    const input = lockInput('job:integration')
    const acquired = await service.tryAcquireLock(input)

    expect(acquired).toMatchObject({
      fencingToken: expect.anything(),
      release: expect.any(Function)
    })
    expect(typeof acquired!.fencingToken).toBe('bigint')
    await expect(service.tryAcquireLock(input)).resolves.toBeNull()

    await expect(acquired!.release()).resolves.toBeUndefined()

    const reacquired = await service.tryAcquireLock(input)
    expect(reacquired).toMatchObject({
      fencingToken: expect.anything(),
      release: expect.any(Function)
    })
    expect(typeof reacquired!.fencingToken).toBe('bigint')
    expect(reacquired!.fencingToken).toBeGreaterThan(acquired!.fencingToken)
    await reacquired!.release()
  })

  test('when another owner replaces the lock token, should not release that lock', async () => {
    const acquired = await service.tryAcquireLock(lockInput('job:ownership'))
    // The lock key is derived from a hash of the input key, so it is read back from Redis.
    const [lockKey] = await redisContainer.getClient().keys('distributed-lock:*:lock')
    await redisContainer.getClient().set(lockKey, 'another-owner', 'EX', 30)

    await acquired!.release()

    await expect(redisContainer.getClient().get(lockKey)).resolves.toBe('another-owner')
  })

  describe('Mongo protected resource', () => {
    test('when an expired lock holder writes after reacquisition, should reject its stale Redis token', async () => {
      const id = MockUtils.ObjectId()
      const key = `resource:${id}`
      await resourceModel.create({ _id: new mongoose.Types.ObjectId(id), fencingToken: 0n, value: 'before' })

      const oldLock = await service.tryAcquireLock(lockInput(key, 1))
      if (!oldLock) throw TestUtils.thirdPartyError('Expected the first lock acquisition to succeed')

      let newLock = await service.tryAcquireLock(lockInput(key))
      const expiresAt = Date.now() + 5000
      while (!newLock && Date.now() < expiresAt) {
        await new Promise<void>((resolve) => setTimeout(resolve, 50))
        newLock = await service.tryAcquireLock(lockInput(key))
      }
      if (!newLock) throw TestUtils.thirdPartyError('Expected the lock to be available after its lease expired')

      try {
        expect(newLock.fencingToken).toBeGreaterThan(oldLock.fencingToken)

        await resourceRepository.updateWithFencingToken(
          'fencingToken',
          ({ applyFencedUpdate }) => applyFencedUpdate({ criteria: { id }, patch: { value: 'new owner' } }),
          newLock.fencingToken
        )

        await oldLock.release()
        await expect(service.tryAcquireLock(lockInput(key))).resolves.toBeNull()

        await expect(
          resourceRepository.updateWithFencingToken(
            'fencingToken',
            ({ applyFencedUpdate }) => applyFencedUpdate({ criteria: { id }, patch: { value: 'old owner' } }),
            oldLock.fencingToken
          )
        ).rejects.toThrow(ApiFencingTokenRejectedError)

        const persisted = await resourceModel.findById(id).lean()
        expect(persisted?.value).toBe('new owner')
        expect(BigInt(persisted!.fencingToken.toString())).toBe(newLock.fencingToken)
      } finally {
        await newLock.release()
      }
    })
  })

  describe('PostgreSQL protected resource', () => {
    test('when an expired lock holder writes after reacquisition, should reject its stale Redis token', async () => {
      const id = MockUtils.UUID()
      const key = `resource:${id}`
      await postgresContainer.getNativeRepository(PostgresLockProtectedResourceEntity).insert({
        id,
        fencingToken: 0n,
        value: 'before'
      })

      const oldLock = await service.tryAcquireLock(lockInput(key, 1))
      if (!oldLock) throw TestUtils.thirdPartyError('Expected the first lock acquisition to succeed')

      let newLock = await service.tryAcquireLock(lockInput(key))
      const expiresAt = Date.now() + 5000
      while (!newLock && Date.now() < expiresAt) {
        await new Promise<void>((resolve) => setTimeout(resolve, 50))
        newLock = await service.tryAcquireLock(lockInput(key))
      }
      if (!newLock) throw TestUtils.thirdPartyError('Expected the lock to be available after its lease expired')

      try {
        expect(newLock.fencingToken).toBeGreaterThan(oldLock.fencingToken)

        await postgresRepository.updateWithFencingToken(
          'fencingToken',
          ({ applyFencedUpdate }) => applyFencedUpdate({ criteria: { id }, patch: { value: 'new owner' } }),
          newLock.fencingToken
        )

        await oldLock.release()
        await expect(service.tryAcquireLock(lockInput(key))).resolves.toBeNull()

        await expect(
          postgresRepository.updateWithFencingToken(
            'fencingToken',
            ({ applyFencedUpdate }) => applyFencedUpdate({ criteria: { id }, patch: { value: 'old owner' } }),
            oldLock.fencingToken
          )
        ).rejects.toThrow(ApiFencingTokenRejectedError)

        await expect(
          postgresContainer.getNativeRepository(PostgresLockProtectedResourceEntity).findOneByOrFail({ id })
        ).resolves.toMatchObject({ fencingToken: newLock.fencingToken, value: 'new owner' })
      } finally {
        await newLock.release()
      }
    })
  })

  test('when callers acquire the same lock concurrently, should allow only one to acquire it', async () => {
    const input = lockInput('job:concurrent')
    const attempts = await Promise.all(
      MockUtils.Array(10, () => input).map((lockInput) => service.tryAcquireLock(lockInput))
    )
    const acquired = attempts.filter((attempt) => attempt !== null)

    expect(acquired).toHaveLength(1)
    await acquired[0]!.release()
  })
})
