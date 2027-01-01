/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/repository.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import { BaseEntity as TypeOrmBaseEntity,EntityManager, EntitySchema } from 'typeorm'

import { CreateFencingTokenSequence1796270452742 } from '@/infra/database/postgres/migrations/1796270452742-createFencingTokenSequence'
import type { IEntity } from '@/utils/domain'
import { ApiBadRequestException, ApiInternalServerException, ApiNotFoundException } from '@/utils/exception'
import { SortEnum } from '@/utils/sort'
import { MockUtils, TestUtils } from '@/utils/test'
import { TestPostgresContainer } from '@/utils/test/e2e'

import type { DatabaseOperationCommand, WithFencingTokenInput } from '../../types'
import { ApiFencingTokenRejectedError, ApiOptimisticLockRejectedError, DatabaseOperationEnum } from '../../types'
import { PostgresRepository } from '../repository'

const TABLE_NAME = 'fencing_token_repository_test'
class FencingResourceEntity extends TypeOrmBaseEntity implements IEntity {
  id!: string

  fencingToken!: bigint | null

  version!: number

  value!: string

  deletedAt!: Date | null

  constructor(resource?: Partial<FencingResourceEntity>) {
    super()
    Object.assign(this, resource)
  }

  createdAt!: Date
  updatedAt!: Date

  toData() {
    return {
      id: this.id,
      fencingToken: this.fencingToken,
      version: this.version,
      value: this.value,
      deletedAt: this.deletedAt
    }
  }
}

const FencingResourceSchema = new EntitySchema<FencingResourceEntity>({
  name: 'FencingResourceEntity',
  target: FencingResourceEntity,
  tableName: TABLE_NAME,
  columns: {
    id: { type: 'uuid', primary: true },
    fencingToken: {
      name: 'fencing_token',
      type: 'bigint',
      nullable: true,
      transformer: {
        to: (value: bigint | null | undefined) => value?.toString() ?? null,
        from: (value: string | null) => (value !== null ? BigInt(value) : null)
      }
    },
    version: { type: 'integer', default: 0 },
    value: { type: 'text' },
    deletedAt: { name: 'deleted_at', type: 'timestamptz', nullable: true, deleteDate: true }
  }
})

describe(PostgresRepository.name, () => {
  describe('repository operations', () => {
    const postgres = new TestPostgresContainer((container) => ({
      type: 'postgres',
      url: container.getConnectionUri(),
      entities: [FencingResourceSchema],
      migrations: [CreateFencingTokenSequence1796270452742],
      migrationsRun: true,
      synchronize: true,
      logging: false
    }))

    let repository: PostgresRepository<FencingResourceEntity, FencingResourceEntity> | null = null

    const getManager = (
      transaction: WithFencingTokenInput<FencingResourceEntity, 'fencingToken'>['transaction']
    ): EntityManager => {
      if (transaction instanceof EntityManager) return transaction

      throw TestUtils.thirdPartyError('Expected a PostgreSQL EntityManager')
    }

    const getRepository = (): PostgresRepository<FencingResourceEntity, FencingResourceEntity> => {
      if (!repository) throw TestUtils.thirdPartyError('Expected the fencing resource repository to be initialized')
      return repository
    }

    const getNativeRepository = () => postgres.getNativeRepository(FencingResourceEntity)

    const insertRecord = async (
      transaction: WithFencingTokenInput<FencingResourceEntity, 'fencingToken'>['transaction'],
      id: string,
      token: bigint,
      value = 'saved'
    ) => {
      await getManager(transaction).getRepository(FencingResourceEntity).insert({
        id,
        fencingToken: token,
        value,
        deletedAt: null
      })
    }

    const withFencingToken = () =>
      getRepository().updateWithFencingToken('fencingToken', (context) => Promise.resolve(context.fencingToken))

    beforeAll(async () => {
      await postgres.start()
      repository = postgres.getDomainRepository(FencingResourceEntity, FencingResourceEntity, PostgresRepository)
    })

    afterEach(async () => {
      await getNativeRepository().clear()
    })

    afterAll(async () => {
      await postgres.close()
    })

    describe('updateWithOptimisticLock', () => {
      test('when the version property is not mapped, should reject with a bad request', async () => {
        await expect(
          getRepository().updateWithOptimisticLock('missing' as 'version', ({ applyOptimisticUpdate }) =>
            applyOptimisticUpdate({ criteria: { id: MockUtils.UUID() }, expectedVersion: 0, patch: {} })
          )
        ).rejects.toThrow(ApiBadRequestException)
      })

      test('when the version property is a primary key, should reject with a bad request', async () => {
        await expect(
          getRepository().updateWithOptimisticLock('id' as 'version', ({ applyOptimisticUpdate }) =>
            applyOptimisticUpdate({ criteria: { id: MockUtils.UUID() }, expectedVersion: 0, patch: {} })
          )
        ).rejects.toThrow(ApiBadRequestException)
      })

      test('when the version property is not numeric, should reject with a bad request', async () => {
        await expect(
          getRepository().updateWithOptimisticLock('value' as 'version', ({ applyOptimisticUpdate }) =>
            applyOptimisticUpdate({ criteria: { id: MockUtils.UUID() }, expectedVersion: 0, patch: {} })
          )
        ).rejects.toThrow(ApiBadRequestException)
      })

      test('when update criteria are empty, should reject with a bad request', async () => {
        await expect(
          getRepository().updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
            applyOptimisticUpdate({ criteria: {}, expectedVersion: 0, patch: { value: 'unsafe' } })
          )
        ).rejects.toThrow(ApiBadRequestException)
      })

      test('when the expected version matches, should update the record and increment its version', async () => {
        const id = MockUtils.UUID()
        await getNativeRepository().insert({ id, fencingToken: 0n, version: 2, value: 'before', deletedAt: null })

        await getRepository().updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
          applyOptimisticUpdate({ criteria: { id }, expectedVersion: 2, patch: { value: 'updated' } })
        )

        await expect(getNativeRepository().findOneByOrFail({ id })).resolves.toMatchObject({
          version: 3,
          value: 'updated'
        })
      })

      test('when the expected version is stale, should reject without changing the record', async () => {
        const id = MockUtils.UUID()
        await getNativeRepository().insert({ id, fencingToken: 0n, version: 2, value: 'before', deletedAt: null })

        await expect(
          getRepository().updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
            applyOptimisticUpdate({ criteria: { id }, expectedVersion: 1, patch: { value: 'stale' } })
          )
        ).rejects.toThrow(ApiOptimisticLockRejectedError)

        await expect(getNativeRepository().findOneByOrFail({ id })).resolves.toMatchObject({
          version: 2,
          value: 'before'
        })
      })

      test('when the expected version is not an integer, should reject with a bad request', async () => {
        const id = MockUtils.UUID()
        await getNativeRepository().insert({ id, fencingToken: 0n, version: 0, value: 'before', deletedAt: null })

        await expect(
          getRepository().updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
            applyOptimisticUpdate({ criteria: { id }, expectedVersion: 0.5, patch: { value: 'invalid version' } })
          )
        ).rejects.toThrow(ApiBadRequestException)

        await expect(getNativeRepository().findOneByOrFail({ id })).resolves.toMatchObject({
          version: 0,
          value: 'before'
        })
      })

      test('when the expected version is negative, should reject with a bad request', async () => {
        await expect(
          getRepository().updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
            applyOptimisticUpdate({ criteria: { id: MockUtils.UUID() }, expectedVersion: -1, patch: {} })
          )
        ).rejects.toThrow(ApiBadRequestException)
      })

      test('when the criteria match no record, should reject without creating one', async () => {
        const id = MockUtils.UUID()

        await expect(
          getRepository().updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
            applyOptimisticUpdate({ criteria: { id }, expectedVersion: 0, patch: { value: 'missing' } })
          )
        ).rejects.toThrow(ApiOptimisticLockRejectedError)

        await expect(getNativeRepository().findOneBy({ id })).resolves.toBeNull()
      })

      test('when the version is a BigInt column, should increment it exactly', async () => {
        const id = MockUtils.UUID()
        await getNativeRepository().insert({ id, fencingToken: 4n, version: 0, value: 'before', deletedAt: null })

        await getRepository().updateWithOptimisticLock('fencingToken', ({ applyOptimisticUpdate }) =>
          applyOptimisticUpdate({ criteria: { id }, expectedVersion: 4n, patch: { value: 'updated' } })
        )

        await expect(getNativeRepository().findOneByOrFail({ id })).resolves.toMatchObject({
          fencingToken: 5n,
          value: 'updated'
        })
      })

      test('when a number expected version is unsafe for a BigInt column, should reject with a bad request', async () => {
        const id = MockUtils.UUID()
        const expectedVersion = Number.MAX_SAFE_INTEGER + 1
        await getNativeRepository().insert({
          id,
          fencingToken: BigInt(expectedVersion),
          version: 0,
          value: 'before',
          deletedAt: null
        })

        await expect(
          getRepository().updateWithOptimisticLock('fencingToken', ({ applyOptimisticUpdate }) =>
            applyOptimisticUpdate({ criteria: { id }, expectedVersion, patch: { value: 'invalid version' } })
          )
        ).rejects.toThrow(ApiBadRequestException)

        await expect(getNativeRepository().findOneByOrFail({ id })).resolves.toMatchObject({
          fencingToken: BigInt(expectedVersion),
          value: 'before'
        })
      })

      test('when two updates use the same expected version, should apply only one', async () => {
        const id = MockUtils.UUID()
        await getNativeRepository().insert({ id, fencingToken: 0n, version: 0, value: 'before', deletedAt: null })

        const updates = ['first', 'second'].map((value) =>
          getRepository().updateWithOptimisticLock('version', ({ applyOptimisticUpdate }) =>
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

        const record = await getNativeRepository().findOneByOrFail({ id })
        expect(record.version).toBe(1)
        expect(['first', 'second']).toContain(record.value)
      })
    })

    describe('updateWithFencingToken with an external token', () => {
      test('when an external token is newer, should update the record and persist that token', async () => {
        const id = MockUtils.UUID()
        await getNativeRepository().insert({ id, fencingToken: 0n, version: 0, value: 'before', deletedAt: null })

        const result = await getRepository().updateWithFencingToken(
          'fencingToken',
          async ({ fencingToken, applyFencedUpdate }) => {
            expect(fencingToken).toBe(42n)
            await applyFencedUpdate({ criteria: { id }, patch: { value: 'updated' } })
            return fencingToken
          },
          42n
        )

        expect(result).toBe(42n)
        await expect(getNativeRepository().findOneByOrFail({ id })).resolves.toMatchObject({
          fencingToken: 42n,
          value: 'updated'
        })
      })

      test('when an external token is stale, should reject without changing the record', async () => {
        const id = MockUtils.UUID()
        await getNativeRepository().insert({ id, fencingToken: 42n, version: 0, value: 'before', deletedAt: null })

        await expect(
          getRepository().updateWithFencingToken(
            'fencingToken',
            ({ applyFencedUpdate }) => applyFencedUpdate({ criteria: { id }, patch: { value: 'stale' } }),
            41n
          )
        ).rejects.toThrow(ApiFencingTokenRejectedError)

        await expect(getNativeRepository().findOneByOrFail({ id })).resolves.toMatchObject({
          fencingToken: 42n,
          value: 'before'
        })
      })

      test('when an external token is not positive, should reject with a bad request', async () => {
        await expect(getRepository().updateWithFencingToken('fencingToken', async () => undefined, 0n)).rejects.toThrow(
          ApiBadRequestException
        )
      })
    })

    test('when the fencing property is not mapped, should reject with a bad request', async () => {
      await expect(
        getRepository().updateWithFencingToken('missing' as 'fencingToken', async () => undefined)
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when the fencing property is a primary key, should reject with a bad request', async () => {
      await expect(
        getRepository().updateWithFencingToken('id' as 'fencingToken', async () => undefined)
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when the fencing property is not numeric, should reject with a bad request', async () => {
      await expect(
        getRepository().updateWithFencingToken('value' as 'fencingToken', async () => undefined)
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when applyFencedUpdate receives empty criteria, should reject with a bad request', async () => {
      await expect(
        getRepository().updateWithFencingToken('fencingToken', ({ applyFencedUpdate }) =>
          applyFencedUpdate({ criteria: {}, patch: { value: 'empty criteria' } })
        )
      ).rejects.toThrow(ApiBadRequestException)
    })

    test('when applyFencedUpdate criteria match no record, should throw not found', async () => {
      await expect(
        getRepository().updateWithFencingToken('fencingToken', ({ applyFencedUpdate }) =>
          applyFencedUpdate({ criteria: { id: MockUtils.UUID() }, patch: { value: 'missing record' } })
        )
      ).rejects.toThrow(ApiNotFoundException)
    })

    test('when callback writes through its transaction, should commit the manual update', async () => {
      const id = MockUtils.UUID()
      await getNativeRepository().insert({
        id,
        fencingToken: 0n,
        value: 'before',
        deletedAt: null
      })

      await getRepository().updateWithFencingToken('fencingToken', async ({ transaction, fencingToken }) => {
        await getManager(transaction)
          .createQueryBuilder()
          .update(FencingResourceEntity)
          .set({ value: 'guarded', fencingToken })
          .where({ id })
          .execute()
      })

      const record = await getNativeRepository().findOneByOrFail({ id })
      expect(record.value).toBe('guarded')
    })

    test('when called sequentially, should return increasing bigint fencing tokens', async () => {
      const first = await withFencingToken()
      const second = await withFencingToken()

      expect(typeof first).toBe('bigint')
      expect(second).toBeGreaterThan(first)
    })

    test('when the callback succeeds, should commit writes made with the provided transaction', async () => {
      const id = MockUtils.UUID()
      let fencingToken = 0n

      await getRepository().updateWithFencingToken('fencingToken', async (context) => {
        fencingToken = context.fencingToken
        await insertRecord(context.transaction, id, context.fencingToken)
      })

      const record = await getNativeRepository().findOneByOrFail({ id })

      TestUtils.toMatchObject(record, { fencingToken, value: 'saved' })
    })

    test('when the stored fencing token is null, should accept and persist the new token', async () => {
      const id = MockUtils.UUID()
      await getNativeRepository().insert({ id, fencingToken: null, value: 'before', deletedAt: null })

      const fencingToken = await getRepository().updateWithFencingToken('fencingToken', async (context) => {
        await context.applyFencedUpdate({ criteria: { id }, patch: { value: 'updated' } })
        return context.fencingToken
      })

      const record = await getNativeRepository().findOneByOrFail({ id })
      TestUtils.toMatchObject(record, { fencingToken, value: 'updated' })
    })

    test('when an older writer resumes after a newer write, should reject the stale write', async () => {
      const id = MockUtils.UUID()
      await getNativeRepository().insert({
        id,
        fencingToken: 0n,
        value: 'initial',
        deletedAt: null
      })

      let notifyTokenAllocated!: () => void
      const tokenAllocated = new Promise<void>((resolve) => {
        notifyTokenAllocated = resolve
      })
      let resumeStaleWriter!: () => void
      const waitForNewerWrite = new Promise<void>((resolve) => {
        resumeStaleWriter = resolve
      })
      let staleToken: bigint | null = null

      const staleWrite = getRepository().updateWithFencingToken('fencingToken', async (context) => {
        staleToken = context.fencingToken
        notifyTokenAllocated()
        await waitForNewerWrite

        await context.applyFencedUpdate({ criteria: { id }, patch: { value: 'stale' } })
      })

      await tokenAllocated

      const freshWrite = (async () => {
        try {
          return await getRepository().updateWithFencingToken('fencingToken', async (context) => {
            await context.applyFencedUpdate({
              criteria: { id },
              patch: { value: 'fresh' }
            })
            return context.fencingToken
          })
        } finally {
          resumeStaleWriter()
        }
      })()

      const [freshResult, staleResult] = await Promise.allSettled([freshWrite, staleWrite])
      if (freshResult.status === 'rejected') throw freshResult.reason
      if (staleToken === null) throw TestUtils.thirdPartyError('Expected the stale writer to receive a fencing token')

      expect(freshResult.value).toBeGreaterThan(staleToken)
      expect(staleResult).toMatchObject({
        status: 'rejected',
        reason: expect.any(ApiFencingTokenRejectedError)
      })

      const record = await getNativeRepository().findOneByOrFail({ id })
      expect(record).toMatchObject({
        fencingToken: freshResult.value,
        value: 'fresh'
      })
    })

    test('when the callback fails, should roll back its writes without reusing the token', async () => {
      const id = MockUtils.UUID()
      let rolledBackToken: bigint | null = null

      await expect(
        getRepository().updateWithFencingToken('fencingToken', async (context) => {
          rolledBackToken = context.fencingToken
          await insertRecord(context.transaction, id, context.fencingToken)
          throw TestUtils.thirdPartyError('rollback callback')
        })
      ).rejects.toBeInstanceOf(Error)

      const record = await getNativeRepository().findOneBy({ id })
      expect(record).toBeNull()
      expect(rolledBackToken).not.toBeNull()

      if (rolledBackToken === null) throw TestUtils.thirdPartyError('Expected the callback to receive a fencing token')

      const nextToken = await withFencingToken()
      expect(nextToken).toBeGreaterThan(rolledBackToken)
    })

    test('when NOT_CONTAINS receives multiple values, should exclude every matching record', async () => {
      const recordRepository = getNativeRepository()
      const excludedId = MockUtils.UUID()
      const keptId = MockUtils.UUID()
      await recordRepository.insert([
        { id: excludedId, fencingToken: 0n, value: "O'Reilly shop", deletedAt: null },
        { id: keptId, fencingToken: 0n, value: 'ordinary shop', deletedAt: null }
      ])

      const matches = await getRepository().findByCommands([
        { property: 'value', value: ["O'Reilly", 'missing'], command: DatabaseOperationEnum.NOT_CONTAINS }
      ] as DatabaseOperationCommand<FencingResourceEntity>[])

      expect(matches.map(({ id }) => id)).toEqual([keptId])
    })

    test('when EQUAL receives quotes and wildcard characters, should match values literally', async () => {
      const id = MockUtils.UUID()
      const repository = getNativeRepository()
      await repository.insert([
        { id, fencingToken: 0n, value: "O'Reilly 100%_real", deletedAt: null },
        { id: MockUtils.UUID(), fencingToken: 0n, value: "O'Reilly 100xYreal", deletedAt: null }
      ])

      const matches = await getRepository().findByCommands([
        {
          property: 'value',
          value: ["O'Reilly 100%_real"],
          command: DatabaseOperationEnum.EQUAL
        }
      ] as DatabaseOperationCommand<FencingResourceEntity>[])

      expect(matches.map(({ id }) => id)).toEqual([id])
    })

    test('when CONTAINS receives a quote, should safely return the matching record', async () => {
      const id = MockUtils.UUID()
      await getNativeRepository().insert({
        id,
        fencingToken: 0n,
        value: "O'Reilly",
        deletedAt: null
      })

      const match = await getRepository().findOneByCommands([
        { property: 'value', value: ["O'Reilly"], command: DatabaseOperationEnum.CONTAINS }
      ] as DatabaseOperationCommand<FencingResourceEntity>[])

      expect(match?.id).toBe(id)
    })

    test('when createOrUpdate receives an entity without an ID, should reject with an internal error', async () => {
      await expect(getRepository().createOrUpdate({ value: 'missing ID' } as never)).rejects.toThrow(
        ApiInternalServerException
      )
    })

    test('when createOrUpdate receives a missing then existing record, should create and update it', async () => {
      const id = MockUtils.UUID()
      const created = await getRepository().createOrUpdate(
        new FencingResourceEntity({ id, fencingToken: 0n, value: 'created', deletedAt: null })
      )
      const updated = await getRepository().createOrUpdate({ id, value: 'updated' })

      TestUtils.toMatchObject(created, { id, created: true, updated: false })
      TestUtils.toMatchObject(updated, { id, created: false, updated: true })
      await expect(getNativeRepository().findOneByOrFail({ id })).resolves.toMatchObject({
        value: 'updated'
      })
    })

    test('when findIn receives multiple values, should return matching records', async () => {
      const recordRepository = getNativeRepository()
      const firstId = MockUtils.UUID()
      const secondId = MockUtils.UUID()
      await recordRepository.insert([
        { id: firstId, fencingToken: 0n, value: 'first', deletedAt: null },
        { id: secondId, fencingToken: 0n, value: 'second', deletedAt: null },
        { id: MockUtils.UUID(), fencingToken: 0n, value: 'excluded', deletedAt: null }
      ])

      const matches = await getRepository().findIn({ value: ['first', 'second'] })
      expect(matches.map(({ id }) => id).sort()).toEqual([firstId, secondId].sort())
    })

    test('when findOr receives a matching value, should return the matching record', async () => {
      const id = MockUtils.UUID()
      await getNativeRepository().insert({
        id,
        fencingToken: 0n,
        value: 'find-or',
        deletedAt: null
      })

      await expect(getRepository().findOr(['value'], 'find-or')).resolves.toMatchObject([{ id, value: 'find-or' }])
    })

    test('when pagination receives a page and limit, should return matching page metadata', async () => {
      const recordRepository = getNativeRepository()
      await recordRepository.insert(
        ['first', 'second', 'third'].map((value) => ({
          id: MockUtils.UUID(),
          fencingToken: 0n,
          value,
          deletedAt: null
        }))
      )

      const page = await getRepository().applyPagination({
        page: 2,
        limit: 1,
        sort: { value: SortEnum.asc },
        search: {}
      })

      TestUtils.toMatchObject(page, { page: 2, limit: 1, total: 3, totalPages: 3 })
      expect(page.docs).toHaveLength(1)
    })

    test('when selecting or excluding fields, should return the requested projection', async () => {
      const id = MockUtils.UUID()
      await getNativeRepository().insert({
        id,
        fencingToken: 0n,
        value: 'projected',
        deletedAt: null
      })

      const selected = await getRepository().findOneWithSelectFields({ id }, ['value'])
      const excluded = await getRepository().findOneWithExcludeFields({ id }, ['value'])

      TestUtils.toMatchObject(selected, { value: 'projected' })
      TestUtils.toMatchObject(excluded, { id })
      expect(excluded?.value).toBeUndefined()
    })

    test('when exists finds a matching record, should return true', async () => {
      const id = MockUtils.UUID()
      await getNativeRepository().insert({
        id,
        fencingToken: 0n,
        value: 'exists',
        deletedAt: null
      })

      await expect(getRepository().exists({ id })).resolves.toBe(true)
    })

    test('when existsOnUpdate finds only the current record, should return false', async () => {
      const id = MockUtils.UUID()
      await getNativeRepository().insert({
        id,
        fencingToken: 0n,
        value: 'unique',
        deletedAt: null
      })

      await expect(getRepository().existsOnUpdate({ value: 'unique' }, id)).resolves.toBe(false)
    })

    test('when removing an existing record, should report the deleted row', async () => {
      const id = MockUtils.UUID()
      await getNativeRepository().insert({
        id,
        fencingToken: 0n,
        value: 'remove',
        deletedAt: null
      })

      await expect(getRepository().remove({ id })).resolves.toMatchObject({ deleted: true, deletedCount: 1 })
    })

    test('when soft-removing a missing record, should throw an internal error', async () => {
      await expect(getRepository().softRemove({ id: MockUtils.UUID() })).rejects.toThrow(ApiInternalServerException)
    })

    test('when soft-removing an existing record, should set its deletion date', async () => {
      const id = MockUtils.UUID()
      await getNativeRepository().insert({
        id,
        fencingToken: 0n,
        value: 'soft remove',
        deletedAt: null
      })

      const removed = await getRepository().softRemove({ id })
      expect(removed.deletedAt).toBeInstanceOf(Date)
    })

    test('when runInTransaction callback fails, should roll back its writes', async () => {
      const id = MockUtils.UUID()

      await expect(
        getRepository().runInTransaction(async (manager) => {
          await manager.getRepository(FencingResourceEntity).insert({
            id,
            fencingToken: 0n,
            value: 'rolled back',
            deletedAt: null
          })
          throw TestUtils.thirdPartyError('rollback transaction')
        })
      ).rejects.toThrow('rollback transaction')

      await expect(getNativeRepository().findOneBy({ id })).resolves.toBeNull()
    })

    test('when called concurrently, should issue unique fencing tokens', async () => {
      const tokens = await Promise.all(Array.from({ length: 8 }, () => withFencingToken()))

      expect(new Set(tokens).size).toBe(tokens.length)
    })
  })
})
