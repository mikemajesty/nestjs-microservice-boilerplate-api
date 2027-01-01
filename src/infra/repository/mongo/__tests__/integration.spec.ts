/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/repository.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import type { Document, PaginateModel } from 'mongoose'
import mongoose from 'mongoose'
import paginate from 'mongoose-paginate-v2'

import { CatEntity, CatEntitySchema } from '@/core/cat/entity/cat'
import type { ICatRepository } from '@/core/cat/repository/cat'
import { CreateFencingTokenSequence } from '@/infra/database/mongo/migrations/20261205044352767_createFencingTokenSequence'
import { CatMongoSchema } from '@/infra/database/mongo/schemas/cat'
import { MongoRepository } from '@/infra/repository/mongo/repository'
import type { DatabaseOperationCommand, WithFencingTokenInput } from '@/infra/repository/types'
import {
  ApiFencingTokenRejectedError,
  ApiOptimisticLockRejectedError,
  DatabaseOperationEnum
} from '@/infra/repository/types'
import { CatRepository } from '@/modules/cat/repository'
import type { IEntity } from '@/utils/domain'
import { ApiBadRequestException, ApiNotFoundException } from '@/utils/exception'
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'
import { TestMongoContainer } from '@/utils/test/e2e'

type FencingResourceDocument = Document & {
  _id: mongoose.Types.ObjectId
  fencingToken?: bigint | null
  version?: number | null
  value: string
}

class FencingResourceEntity implements IEntity {
  readonly id!: string
  fencingToken?: bigint | null
  version?: number | null
  value!: string

  constructor(entity: FencingResourceEntity) {
    Object.assign(this, entity)
  }
  createdAt!: Date
  updatedAt!: Date
  deletedAt?: Date | null | undefined

  toData() {
    return { id: this.id, fencingToken: this.fencingToken, version: this.version, value: this.value }
  }
}

const FencingResourceSchema = new mongoose.Schema<FencingResourceDocument>(
  {
    fencingToken: { type: mongoose.Schema.Types.BigInt },
    version: { type: Number },
    value: { type: String, required: true }
  },
  { toJSON: { virtuals: true }, toObject: { virtuals: true } }
)
FencingResourceSchema.plugin(paginate)

type CatData = InferSchema<typeof CatEntitySchema>

describe(MongoRepository.name, () => {
  const mongoContainer = new TestMongoContainer('repository_integration')

  let repository: ICatRepository
  let fencingModel: PaginateModel<FencingResourceDocument>
  let fencingRepository: MongoRepository<FencingResourceDocument, FencingResourceEntity>

  const getSession = (transaction: WithFencingTokenInput<FencingResourceEntity, 'fencingToken'>['transaction']) => {
    if ('inTransaction' in transaction) return transaction

    throw TestUtils.thirdPartyError('Expected a MongoDB session')
  }

  beforeAll(async () => {
    await mongoContainer.start()
    repository = new CatRepository({ repository: new CatMongoSchema().repository(mongoContainer.getConnection()) })

    fencingModel = mongoContainer.getNativeRepository(FencingResourceSchema, FencingResourceEntity.name)

    fencingRepository = new MongoRepository<FencingResourceDocument, FencingResourceEntity>({
      repository: fencingModel,
      entity: FencingResourceEntity
    })

    const db = mongoContainer.getConnection().db
    if (!db) throw TestUtils.thirdPartyError('Expected the MongoDB test database to be available')
    await new CreateFencingTokenSequence().up(db)
  })

  afterEach(async () => {
    const cats = await repository.findAll()
    await Promise.all(
      cats.map(async ({ id }) => {
        await repository.createOrUpdate({ id, deletedAt: null })
        await repository.remove({ id })
      })
    )
    await fencingModel.deleteMany({})
  })

  afterAll(async () => {
    await mongoContainer.close()
  })

  test('when searching by alternative fields, should return active matches only', async () => {
    const cat1 = Schema.mock(CatEntitySchema).generate({
      overrides: { name: 'needle', deletedAt: null },
      factory: (data) => new CatEntity(data)
    })
    const cat2 = Schema.mock(CatEntitySchema).generate({
      overrides: { name: 'needle', deletedAt: MockUtils.Date() },
      factory: (data) => new CatEntity(data)
    })
    await Promise.all([cat1, cat2].map((cat) => repository.create(cat)))

    const results = await repository.findOr(
      [TestUtils.nameOf<CatData>('name'), TestUtils.nameOf<CatData>('breed')],
      'needle'
    )

    expect(results.map(({ id }) => id)).toEqual([cat1.id])
  })

  test('when soft-deleting a document, should keep it stored but hide it from active searches', async () => {
    const cat = Schema.mock(CatEntitySchema).generate({
      overrides: { deletedAt: null },
      factory: (data) => new CatEntity(data)
    })
    await repository.create(cat)

    const result = await repository.softRemove({ id: cat.id })

    expect(result.id).toBe(cat.id)
    expect(result.deletedAt).toBeInstanceOf(Date)
    await expect(repository.findById(cat.id)).resolves.toMatchObject({ id: cat.id, deletedAt: expect.any(Date) })
    await expect(repository.findOr([TestUtils.nameOf<CatData>('id')], cat.id)).resolves.toEqual([])
  })

  test('when updating by entity ID, should return the updated document', async () => {
    const cat = Schema.mock(CatEntitySchema).generate({
      overrides: { deletedAt: null },
      factory: (data) => new CatEntity(data)
    })
    await repository.create(cat)

    const updated = await repository.findOneAndUpdate({ id: cat.id }, { age: 4 })

    TestUtils.toMatchObject(updated, { id: cat.id, age: 4 })
    const found = await repository.findById(cat.id)
    TestUtils.toMatchObject(found, { age: 4 })
  })

  test('when createOrUpdate receives no ID, should reject with a bad request', async () => {
    await expect(repository.createOrUpdate({ name: 'Missing ID' } as never)).rejects.toThrow(ApiBadRequestException)
  })

  test('when createOrUpdate receives a missing then existing document, should create and update it', async () => {
    const cat = Schema.mock(CatEntitySchema).generate({
      factory: (data) => new CatEntity(data)
    })
    const created = await repository.createOrUpdate(cat.toData())
    const updatedCat = Schema.mock(CatEntitySchema).generate({
      overrides: { id: cat.id, name: 'Updated' },
      factory: (data) => new CatEntity(data)
    })
    const updated = await repository.createOrUpdate(updatedCat.toData())

    TestUtils.toMatchObject(created, { id: cat.id, created: true, updated: false })
    TestUtils.toMatchObject(updated, { id: cat.id, created: false, updated: true })
    await expect(repository.findById(cat.id)).resolves.toMatchObject({ name: 'Updated' })
  })

  test('when findIn receives IDs and active documents, should return only matching active documents', async () => {
    const cat = Schema.mock(CatEntitySchema).generate({
      overrides: { deletedAt: null },
      factory: (data) => new CatEntity(data)
    })
    const deletedCat = Schema.mock(CatEntitySchema).generate({
      overrides: { deletedAt: MockUtils.Date() },
      factory: (data) => new CatEntity(data)
    })
    await Promise.all([cat, deletedCat].map((entity) => repository.create(entity)))

    const matches = await repository.findIn({ id: [cat.id, deletedCat.id] } as never)
    expect(matches.map(({ id }) => id)).toEqual([cat.id])
  })

  test('when existsOnUpdate finds no other matching document, should return false', async () => {
    const cat = Schema.mock(CatEntitySchema).generate({
      overrides: { name: 'Unique' },
      factory: (data) => new CatEntity(data)
    })
    await repository.create(cat)

    await expect(repository.existsOnUpdate({ name: 'Unique' }, cat.id)).resolves.toBe(false)
  })

  test('when removing an existing document, should report the deleted document', async () => {
    const cat = Schema.mock(CatEntitySchema).generate({
      overrides: { deletedAt: null },
      factory: (data) => new CatEntity(data)
    })
    await repository.create(cat)

    await expect(repository.remove({ id: cat.id })).resolves.toMatchObject({ deleted: true, deletedCount: 1 })
    await expect(repository.findById(cat.id)).resolves.toBeNull()
  })

  test('when updating many documents, should modify every match', async () => {
    const cats = Array.from({ length: 2 }, () =>
      Schema.mock(CatEntitySchema).generate({
        overrides: { name: 'Before', deletedAt: null },
        factory: (data) => new CatEntity(data)
      })
    )
    await Promise.all(cats.map((cat) => repository.create(cat)))

    const result = await repository.updateMany({ name: 'Before' }, { name: 'After' })
    expect(result.modifiedCount).toBe(2)
    const updatedCats = await repository.findIn({ id: cats.map(({ id }) => id) } as never)
    expect(updatedCats.map(({ name }) => name)).toEqual(['After', 'After'])
  })

  test('when reading documents without relation joins, should return matching entities', async () => {
    const cat = Schema.mock(CatEntitySchema).generate({
      overrides: { name: 'Milo', deletedAt: null },
      factory: (data) => new CatEntity(data)
    })
    await repository.create(cat)

    await expect(repository.findOneWithRelation({ id: cat.id })).resolves.toMatchObject({ id: cat.id, name: 'Milo' })
    await expect(repository.findAllWithRelation({ id: cat.id })).resolves.toMatchObject([{ id: cat.id, name: 'Milo' }])
  })

  describe('updateWithOptimisticLock', () => {
    test('when the version property is not mapped in the schema, should reject with a bad request', async () => {
      await expect(
        fencingRepository.updateWithOptimisticLock('missing' as 'version', async () => undefined)
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when the version property is a primary key, should reject with a bad request', async () => {
      await expect(
        fencingRepository.updateWithOptimisticLock('id' as 'version', async () => undefined)
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when the version property is not numeric, should reject with a bad request', async () => {
      await expect(
        fencingRepository.updateWithOptimisticLock('value' as 'version', async () => undefined)
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when update criteria are empty, should reject with a bad request', async () => {
      await expect(
        fencingRepository.updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
          applyOptimisticUpdate({ criteria: {}, expectedVersion: 0, patch: { value: 'unsafe' } })
        )
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when the expected version matches, should update the document and increment its version', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), version: 2, value: 'before' })

      await fencingRepository.updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
        applyOptimisticUpdate({ criteria: { id }, expectedVersion: 2, patch: { value: 'updated' } })
      )

      await expect(fencingModel.findById(id).lean()).resolves.toMatchObject({ version: 3, value: 'updated' })
    })

    test('when the expected version is stale, should reject without changing the document', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), version: 2, value: 'before' })

      await expect(
        fencingRepository.updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
          applyOptimisticUpdate({ criteria: { id }, expectedVersion: 1, patch: { value: 'stale' } })
        )
      ).rejects.toThrow(ApiOptimisticLockRejectedError)

      await expect(fencingModel.findById(id).lean()).resolves.toMatchObject({ version: 2, value: 'before' })
    })

    test('when the expected version matches no document, should reject without creating one', async () => {
      const id = MockUtils.ObjectId()

      await expect(
        fencingRepository.updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
          applyOptimisticUpdate({ criteria: { id }, expectedVersion: 0, patch: { value: 'missing' } })
        )
      ).rejects.toThrow(ApiOptimisticLockRejectedError)

      await expect(fencingModel.findById(id).lean()).resolves.toBeNull()
    })

    test('when the expected version is not a safe integer, should reject with a bad request', async () => {
      const id = MockUtils.ObjectId()
      const expectedVersion = Number.MAX_SAFE_INTEGER + 1
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), version: expectedVersion, value: 'before' })

      await expect(
        fencingRepository.updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
          applyOptimisticUpdate({ criteria: { id }, expectedVersion, patch: { value: 'invalid version' } })
        )
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when the expected version is negative, should reject with a bad request', async () => {
      await expect(
        fencingRepository.updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
          applyOptimisticUpdate({
            criteria: { id: MockUtils.ObjectId() },
            expectedVersion: -1,
            patch: { value: 'invalid version' }
          })
        )
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when the version is a BigInt column, should increment it exactly', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), fencingToken: 4n, value: 'before' })

      await fencingRepository.updateWithOptimisticLock('fencingToken', ({ applyOptimisticUpdate }) =>
        applyOptimisticUpdate({ criteria: { id }, expectedVersion: 4n, patch: { value: 'updated' } })
      )

      await expect(fencingModel.findById(id).lean()).resolves.toMatchObject({ fencingToken: 5, value: 'updated' })
    })

    test('when two updates use the same expected version, should apply only one', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), version: 0, value: 'before' })

      const updates = ['first', 'second'].map((value) =>
        fencingRepository.updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
          applyOptimisticUpdate({ criteria: { id }, expectedVersion: 0, patch: { value } })
        )
      )
      const results = await Promise.allSettled(updates)
      const rejected = results.find((result) => result.status === 'rejected')

      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
      expect(rejected?.status).toBe('rejected')
      if (rejected?.status !== 'rejected')
        throw TestUtils.thirdPartyError('Expected one optimistic update to be rejected')
      expect(rejected.reason).toBeInstanceOf(ApiOptimisticLockRejectedError)

      const record = await fencingModel.findById(id).lean()
      expect(record?.version).toBe(1)
      expect(['first', 'second']).toContain(record?.value)
    })
  })

  describe('updateWithFencingToken with an external token', () => {
    test('when an external token is newer, should update the document and persist that token', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), fencingToken: 0n, value: 'before' })

      const result = await fencingRepository.updateWithFencingToken(
        'fencingToken',
        async ({ fencingToken, applyFencedUpdate }) => {
          expect(fencingToken).toBe(42n)
          await applyFencedUpdate({ criteria: { id }, patch: { value: 'updated' } })
          return fencingToken
        },
        42n
      )

      expect(result).toBe(42n)
      await expect(fencingModel.findById(id).lean()).resolves.toMatchObject({
        fencingToken: 42,
        value: 'updated'
      })
    })

    test('when an external token is stale, should reject without changing the document', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), fencingToken: 42n, value: 'before' })

      await expect(
        fencingRepository.updateWithFencingToken(
          'fencingToken',
          ({ applyFencedUpdate }) => applyFencedUpdate({ criteria: { id }, patch: { value: 'stale' } }),
          41n
        )
      ).rejects.toThrow(ApiFencingTokenRejectedError)

      await expect(fencingModel.findById(id).lean()).resolves.toMatchObject({ fencingToken: 42, value: 'before' })
    })

    test('when an external token is not positive, should reject with a bad request', async () => {
      await expect(fencingRepository.updateWithFencingToken('fencingToken', async () => undefined, 0n)).rejects.toThrow(
        ApiBadRequestException
      )
    })
  })

  describe('withFencingToken', () => {
    test('when the fencing property is not mapped in the schema, should reject with a bad request', async () => {
      await expect(
        fencingRepository.updateWithFencingToken('missing' as 'fencingToken', async () => undefined)
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when the fencing property is a primary key, should reject with a bad request', async () => {
      await expect(
        fencingRepository.updateWithFencingToken('id' as 'fencingToken', async () => undefined)
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when the fencing property is not numeric, should reject with a bad request', async () => {
      await expect(
        fencingRepository.updateWithFencingToken('value' as 'fencingToken', async () => undefined)
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when called, should return an increasing bigint and a Mongo filter', async () => {
      const first = await fencingRepository.updateWithFencingToken(
        'fencingToken',
        async ({ transaction, fencingToken }) => {
          expect(getSession(transaction)).toBeDefined()
          return fencingToken
        }
      )
      const second = await fencingRepository.updateWithFencingToken('fencingToken', ({ fencingToken }) =>
        Promise.resolve(fencingToken)
      )

      expect(typeof first).toBe('bigint')
      expect(second).toBeGreaterThan(first)
    })

    test('when callback writes through its transaction, should commit the update', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), fencingToken: 0n, value: 'before' })

      const token = await fencingRepository.updateWithFencingToken(
        'fencingToken',
        async ({ transaction, fencingToken }) => {
          await fencingModel.updateOne(
            { _id: new mongoose.Types.ObjectId(id) } as never,
            { $set: { value: 'guarded', fencingToken } },
            { session: getSession(transaction) }
          )
          return fencingToken
        }
      )

      await expect(fencingModel.findById(id).lean()).resolves.toMatchObject({
        value: 'guarded',
        fencingToken: Number(token)
      })
    })

    test('when applyFencedUpdate receives empty criteria, should reject with a bad request', async () => {
      await expect(
        fencingRepository.updateWithFencingToken('fencingToken', ({ applyFencedUpdate }) =>
          applyFencedUpdate({ criteria: {}, patch: { value: 'empty criteria' } })
        )
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when applyFencedUpdate criteria match no document, should throw not found', async () => {
      await expect(
        fencingRepository.updateWithFencingToken('fencingToken', ({ applyFencedUpdate }) =>
          applyFencedUpdate({ criteria: { id: MockUtils.ObjectId() }, patch: { value: 'missing' } })
        )
      ).rejects.toThrow(ApiNotFoundException)
    })

    test('when a document has no fencing token, should accept and persist the allocated token', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), value: 'before' })

      const fencingToken = await fencingRepository.updateWithFencingToken('fencingToken', async (context) => {
        await context.applyFencedUpdate({ criteria: { id }, patch: { value: 'updated' } })
        return context.fencingToken
      })

      await expect(fencingModel.findById(id).lean()).resolves.toMatchObject({
        value: 'updated',
        fencingToken: Number(fencingToken)
      })
    })

    test('when a document has a null fencing token, should accept and persist the allocated token', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), fencingToken: null, value: 'before' })

      const fencingToken = await fencingRepository.updateWithFencingToken('fencingToken', async (context) => {
        await context.applyFencedUpdate({ criteria: { id }, patch: { value: 'updated' } })
        return context.fencingToken
      })

      await expect(fencingModel.findById(id).lean()).resolves.toMatchObject({
        value: 'updated',
        fencingToken: Number(fencingToken)
      })
    })

    test('when applyFencedUpdate receives a newer token, should update the document and persist the token', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), fencingToken: 0n, value: 'before' })

      const fencingToken = await fencingRepository.updateWithFencingToken('fencingToken', async (context) => {
        await context.applyFencedUpdate({ criteria: { id }, patch: { value: 'fenced' } })
        return context.fencingToken
      })

      const updated = await fencingModel.findById(id).lean()
      expect(updated).toMatchObject({ value: 'fenced', fencingToken: Number(fencingToken) })
    })

    test('when applyFencedUpdate receives a stale token, should reject without changing the document', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), fencingToken: 0n, value: 'before' })

      let signalStaleWriterStarted: () => void = () => undefined
      const staleWriterStarted = new Promise<void>((resolve) => {
        signalStaleWriterStarted = resolve
      })
      let resumeStaleWriter: () => void = () => undefined
      const staleWriterGate = new Promise<void>((resolve) => {
        resumeStaleWriter = resolve
      })

      const staleWriter = fencingRepository.updateWithFencingToken('fencingToken', async (context) => {
        signalStaleWriterStarted()
        await staleWriterGate
        await context.applyFencedUpdate({ criteria: { id }, patch: { value: 'stale' } })
      })

      await staleWriterStarted
      const freshToken = await fencingRepository.updateWithFencingToken('fencingToken', async (context) => {
        await context.applyFencedUpdate({ criteria: { id }, patch: { value: 'fresh' } })
        return context.fencingToken
      })
      resumeStaleWriter()

      await expect(staleWriter).rejects.toThrow(ApiFencingTokenRejectedError)
      const persisted = await fencingModel.findById(id).lean()
      expect(persisted).toMatchObject({ value: 'fresh', fencingToken: Number(freshToken) })
    })

    test('when the transaction snapshot predates a newer update, should reject the stale writer', async () => {
      const id = MockUtils.ObjectId()
      await fencingModel.create({ _id: new mongoose.Types.ObjectId(id), fencingToken: 0n, value: 'before' })

      let signalSnapshotRead: () => void = () => undefined
      const snapshotRead = new Promise<void>((resolve) => {
        signalSnapshotRead = resolve
      })
      let resumeStaleWriter: () => void = () => undefined
      const staleWriterGate = new Promise<void>((resolve) => {
        resumeStaleWriter = resolve
      })

      const staleWriter = fencingRepository.updateWithFencingToken('fencingToken', async (context) => {
        const session = getSession(context.transaction)
        const snapshot = await fencingModel.findById(id).session(session).lean()
        expect(snapshot?.value).toBe('before')
        signalSnapshotRead()
        await staleWriterGate
        await context.applyFencedUpdate({ criteria: { id }, patch: { value: 'stale' } })
      })

      await snapshotRead
      const freshToken = await fencingRepository.updateWithFencingToken('fencingToken', async (context) => {
        await context.applyFencedUpdate({ criteria: { id }, patch: { value: 'fresh' } })
        return context.fencingToken
      })
      resumeStaleWriter()

      await expect(staleWriter).rejects.toThrow(ApiFencingTokenRejectedError)
      await expect(fencingModel.findById(id).lean()).resolves.toMatchObject({
        value: 'fresh',
        fencingToken: Number(freshToken)
      })
    })

    test('when the callback rolls back, should keep the allocated token consumed', async () => {
      const id = MockUtils.ObjectId()
      let rolledBackToken: bigint | null = null

      await expect(
        fencingRepository.updateWithFencingToken('fencingToken', async ({ transaction, fencingToken }) => {
          rolledBackToken = fencingToken
          const session = getSession(transaction)
          await fencingModel.create([{ _id: new mongoose.Types.ObjectId(id), fencingToken, value: 'rolled back' }], {
            session
          })
          throw TestUtils.thirdPartyError('rollback callback')
        })
      ).rejects.toBeInstanceOf(Error)

      await expect(fencingModel.findById(id)).resolves.toBeNull()
      expect(rolledBackToken).not.toBeNull()

      if (rolledBackToken === null) throw TestUtils.thirdPartyError('Expected the callback to receive a fencing token')

      const nextToken = await fencingRepository.updateWithFencingToken('fencingToken', ({ fencingToken }) =>
        Promise.resolve(fencingToken)
      )
      expect(nextToken).toBeGreaterThan(rolledBackToken)
    })

    test('when called concurrently, should issue unique fencing tokens', async () => {
      const tokens = await Promise.all(
        Array.from({ length: 8 }, () =>
          fencingRepository.updateWithFencingToken('fencingToken', ({ fencingToken }) => Promise.resolve(fencingToken))
        )
      )

      expect(new Set(tokens).size).toBe(tokens.length)
    })
  })

  describe('commands', () => {
    let commandCats: CatEntity[]
    const idsOf = (cats: { id: string }[]) => cats.map(({ id }) => id).sort()

    beforeEach(async () => {
      commandCats = [
        Schema.mock(CatEntitySchema).generate({
          overrides: { name: 'Siamese needle mix', breed: 'Domestic', deletedAt: null },
          factory: (data) => new CatEntity(data)
        }),
        Schema.mock(CatEntitySchema).generate({
          overrides: { name: 'Needle point', breed: 'Siamese', deletedAt: null },
          factory: (data) => new CatEntity(data)
        }),
        Schema.mock(CatEntitySchema).generate({
          overrides: { name: 'Domestic shorthair', breed: 'Domestic', deletedAt: null },
          factory: (data) => new CatEntity(data)
        }),
        Schema.mock(CatEntitySchema).generate({
          overrides: { name: 'Needle archived', breed: 'Domestic', deletedAt: MockUtils.Date() },
          factory: (data) => new CatEntity(data)
        }),
        Schema.mock(CatEntitySchema).generate({
          overrides: { name: 'Persian cat', breed: 'Persian', deletedAt: null },
          factory: (data) => new CatEntity(data)
        })
      ]
      await Promise.all(commandCats.map((cat) => repository.create(cat)))
    })

    test('when using CONTAINS with multiple values, should return active documents matching any of them', async () => {
      const cats = await repository.findByCommands([
        {
          property: TestUtils.nameOf<CatData>('name'),
          value: ['needle', 'persian'],
          command: DatabaseOperationEnum.CONTAINS
        }
      ])

      expect(idsOf(cats)).toEqual([commandCats[0].id, commandCats[1].id, commandCats[4].id].sort())
    })

    test('when using NOT_CONTAINS with multiple values, should return active documents matching none of them', async () => {
      const cats = await repository.findByCommands([
        {
          property: TestUtils.nameOf<CatData>('name'),
          value: ['needle', 'persian'],
          command: DatabaseOperationEnum.NOT_CONTAINS
        }
      ])

      expect(idsOf(cats)).toEqual([commandCats[2].id])
    })

    test('when using CONTAINS with regex metacharacters, should match them literally', async () => {
      const cat = Schema.mock(CatEntitySchema).generate({
        overrides: { name: 'Milo (literal).*', deletedAt: null },
        factory: (data) => new CatEntity(data)
      })
      await repository.create(cat)

      const cats = await repository.findByCommands([
        {
          property: TestUtils.nameOf<CatData>('name'),
          value: ['(literal).*'],
          command: DatabaseOperationEnum.CONTAINS
        }
      ])

      expect(idsOf(cats)).toEqual([cat.id])
    })

    test('when using CONTAINS with an unmatched regex delimiter, should treat it as text', async () => {
      const cat = Schema.mock(CatEntitySchema).generate({
        overrides: { name: 'Milo (parenthesis', deletedAt: null },
        factory: (data) => new CatEntity(data)
      })
      await repository.create(cat)

      const cats = await repository.findByCommands([
        { property: TestUtils.nameOf<CatData>('name'), value: ['('], command: DatabaseOperationEnum.CONTAINS }
      ])

      expect(idsOf(cats)).toEqual([cat.id])
    })

    test('when using EQUAL with multiple values, should return active documents equal to any of them', async () => {
      const cats = await repository.findByCommands([
        {
          property: TestUtils.nameOf<CatData>('breed'),
          value: ['Siamese', 'Persian'],
          command: DatabaseOperationEnum.EQUAL
        }
      ])

      expect(idsOf(cats)).toEqual([commandCats[1].id, commandCats[4].id].sort())
    })

    test('when using NOT_EQUAL with multiple values, should return active documents equal to none of them', async () => {
      const cats = await repository.findByCommands([
        {
          property: TestUtils.nameOf<CatData>('breed'),
          value: ['Siamese', 'Persian'],
          command: DatabaseOperationEnum.NOT_EQUAL
        }
      ])

      expect(idsOf(cats)).toEqual([commandCats[0].id, commandCats[2].id].sort())
    })

    test('when finding one by command, should return the matching document', async () => {
      const cat = await repository.findOneByCommands([
        { property: TestUtils.nameOf<CatData>('breed'), value: ['Siamese'], command: DatabaseOperationEnum.EQUAL }
      ])

      expect(cat?.id).toBe(commandCats[1].id)
    })

    test('when combining commands on different fields, should return documents matching all of them', async () => {
      const cats = await repository.findByCommands([
        { property: TestUtils.nameOf<CatData>('name'), value: ['needle'], command: DatabaseOperationEnum.CONTAINS },
        { property: TestUtils.nameOf<CatData>('breed'), value: ['Domestic'], command: DatabaseOperationEnum.EQUAL }
      ])

      expect(idsOf(cats)).toEqual([commandCats[0].id])
    })

    test('when filtering by id, should map it to the document _id', async () => {
      const cats = await repository.findByCommands([
        { property: TestUtils.nameOf<CatData>('id'), value: [commandCats[2].id], command: DatabaseOperationEnum.EQUAL }
      ])

      expect(idsOf(cats)).toEqual([commandCats[2].id])
    })

    test('when combining conflicting commands on the same field, should expect an error', async () => {
      await expect(
        repository.findByCommands([
          { property: TestUtils.nameOf<CatData>('name'), value: ['needle'], command: DatabaseOperationEnum.CONTAINS },
          {
            property: TestUtils.nameOf<CatData>('name'),
            value: ['Siamese'],
            command: DatabaseOperationEnum.NOT_CONTAINS
          }
        ] as DatabaseOperationCommand<CatEntity>[])
      ).rejects.toThrow(ApiBadRequestException)
    })
  })

  test('when paginating active documents, should apply requested ordering across pages', async () => {
    const pageGroup = MockUtils.UUID()
    const cats = [
      Schema.mock(CatEntitySchema).generate({
        overrides: { name: pageGroup, age: 3, deletedAt: null },
        factory: (data) => new CatEntity(data)
      }),
      Schema.mock(CatEntitySchema).generate({
        overrides: { name: pageGroup, age: 1, deletedAt: null },
        factory: (data) => new CatEntity(data)
      }),
      Schema.mock(CatEntitySchema).generate({
        overrides: { name: pageGroup, age: 2, deletedAt: null },
        factory: (data) => new CatEntity(data)
      })
    ]
    await Promise.all(cats.map((cat) => repository.create(cat)))
    await repository.softRemove({ id: cats[2].id })

    const result = await repository.applyPagination({
      page: 1,
      limit: 1,
      sort: { age: 1 },
      search: { name: pageGroup }
    })

    TestUtils.toMatchObject(result, { total: 2, totalPages: 2, page: 1, limit: 1 })
    expect(result.docs.map(({ id }) => id)).toEqual([cats[1].id])

    const secondPage = await repository.applyPagination({
      page: 2,
      limit: 1,
      sort: { age: 1 },
      search: { name: pageGroup }
    })
    expect(secondPage.docs.map(({ id }) => id)).toEqual([cats[0].id])
  })

  test('when selecting or excluding fields, should return the requested projection', async () => {
    const cat = Schema.mock(CatEntitySchema).generate({
      overrides: { name: 'Milo', breed: 'Siamese', age: 2, deletedAt: null },
      factory: (data) => new CatEntity(data)
    })
    await repository.create(cat)

    const selected = await repository.findOneWithSelectFields({ id: cat.id }, [
      TestUtils.nameOf<CatData>('id'),
      TestUtils.nameOf<CatData>('name'),
      TestUtils.nameOf<CatData>('breed'),
      TestUtils.nameOf<CatData>('age')
    ])
    const selectedMany = await repository.findAllWithSelectFields(
      [
        TestUtils.nameOf<CatData>('id'),
        TestUtils.nameOf<CatData>('name'),
        TestUtils.nameOf<CatData>('breed'),
        TestUtils.nameOf<CatData>('age')
      ],
      { id: cat.id }
    )
    const excluded = await repository.findOneWithExcludeFields({ id: cat.id }, [TestUtils.nameOf<CatData>('createdAt')])
    const excludedMany = await repository.findAllWithExcludeFields([TestUtils.nameOf<CatData>('createdAt')], {
      id: cat.id
    })

    TestUtils.toMatchObject(selected, { id: cat.id, name: 'Milo', breed: 'Siamese', age: 2 })
    expect(selectedMany).toHaveLength(1)
    TestUtils.toMatchObject(selectedMany[0], { id: cat.id, name: 'Milo', breed: 'Siamese', age: 2 })
    TestUtils.toMatchObject(excluded, { id: cat.id, name: 'Milo', breed: 'Siamese', age: 2 })
    expect(excluded?.createdAt).toBeUndefined()
    expect(excludedMany[0]?.createdAt).toBeUndefined()
  })
})
