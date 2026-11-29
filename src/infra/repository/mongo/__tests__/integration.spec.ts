/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/repository.md
 */
import { CatEntity } from '@/core/cat/entity/cat'
import type { CatDocument } from '@/infra/database/mongo/schemas/cat';
import { Cat } from '@/infra/database/mongo/schemas/cat'
import { MongoRepository } from '@/infra/repository/mongo/repository'
import type { DatabaseOperationCommand} from '@/infra/repository/types';
import { DatabaseOperationEnum } from '@/infra/repository/types'
import { ApiBadRequestException } from '@/utils/exception'
import { MockUtils } from '@/utils/test'
import { TestMongoContainer } from '@/utils/test/e2e'

describe(MongoRepository.name, () => {
  const container = new TestMongoContainer('repository_integration')
  let model: ReturnType<Cat['repository']>
  let repository: MongoRepository<CatDocument, CatEntity>

  beforeAll(async () => {
    await container.start()
    model = new Cat().repository(container.getConnection())
    repository = new MongoRepository<CatDocument, CatEntity>(model, CatEntity)
  })

  afterEach(async () => {
    await model.deleteMany({})
  })

  afterAll(async () => {
    await container.close()
  })

  test('when searching by alternative fields, should return active matches only', async () => {
    const activeId = MockUtils.UUID()
    const deletedId = MockUtils.UUID()
    await model.create([
      { _id: activeId, name: 'Milo', breed: 'needle', age: 2, deletedAt: null },
      { _id: deletedId, name: 'needle', breed: 'Siamese', age: 3, deletedAt: MockUtils.Date() }
    ])

    const results = await repository.findOr(['name', 'breed'], 'needle')

    expect(results.map(({ id }) => id)).toEqual([activeId])
  })

  test('when soft-deleting a document, should keep it stored but hide it from active searches', async () => {
    const id = MockUtils.UUID()
    await model.create({ _id: id, name: 'Milo', breed: 'Siamese', age: 2, deletedAt: null })

    const result = await repository.softRemove({ id })

    expect(result.id).toBe(id)
    expect(result.deletedAt).toBeInstanceOf(Date)
    await expect(model.exists({ _id: id })).resolves.not.toBeNull()
    await expect(repository.findOr(['id'], id)).resolves.toEqual([])
  })

  test('when updating by entity ID, should return the updated document', async () => {
    const id = MockUtils.UUID()
    await model.create({ _id: id, name: 'Milo', breed: 'Siamese', age: 2, deletedAt: null })

    const updated = await repository.findOneAndUpdate({ id }, { age: 4 })

    expect(updated).toMatchObject({ id, age: 4 })
    await expect(model.findById(id).lean()).resolves.toMatchObject({ age: 4 })
  })

  describe('commands', () => {
    const ids = Array.from({ length: 5 }, () => MockUtils.UUID())
    const idsOf = (cats: { id: string }[]) => cats.map(({ id }) => id).sort()

    beforeEach(async () => {
      await model.create([
        { _id: ids[0], name: 'Siamese needle mix', breed: 'Domestic', age: 2, deletedAt: null },
        { _id: ids[1], name: 'Needle point', breed: 'Siamese', age: 3, deletedAt: null },
        { _id: ids[2], name: 'Domestic shorthair', breed: 'Domestic', age: 4, deletedAt: null },
        { _id: ids[3], name: 'Needle archived', breed: 'Domestic', age: 5, deletedAt: MockUtils.Date() },
        { _id: ids[4], name: 'Persian cat', breed: 'Persian', age: 6, deletedAt: null }
      ])
    })

    test('when using CONTAINS with multiple values, should return active documents matching any of them', async () => {
      const cats = await repository.findByCommands([
        { property: 'name', value: ['needle', 'persian'], command: DatabaseOperationEnum.CONTAINS }
      ])

      expect(idsOf(cats)).toEqual([ids[0], ids[1], ids[4]].sort())
    })

    test('when using NOT_CONTAINS with multiple values, should return active documents matching none of them', async () => {
      const cats = await repository.findByCommands([
        { property: 'name', value: ['needle', 'persian'], command: DatabaseOperationEnum.NOT_CONTAINS }
      ])

      expect(idsOf(cats)).toEqual([ids[2]])
    })

    test('when using EQUAL with multiple values, should return active documents equal to any of them', async () => {
      const cats = await repository.findByCommands([
        { property: 'breed', value: ['Siamese', 'Persian'], command: DatabaseOperationEnum.EQUAL }
      ])

      expect(idsOf(cats)).toEqual([ids[1], ids[4]].sort())
    })

    test('when using NOT_EQUAL with multiple values, should return active documents equal to none of them', async () => {
      const cats = await repository.findByCommands([
        { property: 'breed', value: ['Siamese', 'Persian'], command: DatabaseOperationEnum.NOT_EQUAL }
      ])

      expect(idsOf(cats)).toEqual([ids[0], ids[2]].sort())
    })

    test('when finding one by command, should return the matching document', async () => {
      const cat = await repository.findOneByCommands([
        { property: 'breed', value: ['Siamese'], command: DatabaseOperationEnum.EQUAL }
      ])

      expect(cat?.id).toBe(ids[1])
    })

    test('when combining commands on different fields, should return documents matching all of them', async () => {
      const cats = await repository.findByCommands([
        { property: 'name', value: ['needle'], command: DatabaseOperationEnum.CONTAINS },
        { property: 'breed', value: ['Domestic'], command: DatabaseOperationEnum.EQUAL }
      ])

      expect(idsOf(cats)).toEqual([ids[0]])
    })

    test('when filtering by id, should map it to the document _id', async () => {
      const cats = await repository.findByCommands([
        { property: 'id', value: [ids[2]], command: DatabaseOperationEnum.EQUAL }
      ])

      expect(idsOf(cats)).toEqual([ids[2]])
    })

    test('when combining conflicting commands on the same field, should expect an error', async () => {
      await expect(
        repository.findByCommands([
          { property: 'name', value: ['needle'], command: DatabaseOperationEnum.CONTAINS },
          { property: 'name', value: ['Siamese'], command: DatabaseOperationEnum.NOT_CONTAINS }
        ] as DatabaseOperationCommand<CatEntity>[])
      ).rejects.toThrow(ApiBadRequestException)
    })
  })

  test('when paginating active documents, should apply requested ordering across pages', async () => {
    const ids = Array.from({ length: 3 }, () => MockUtils.UUID())
    const pageGroup = MockUtils.UUID()
    await model.create([
      { _id: ids[0], name: pageGroup, breed: 'Domestic', age: 3, deletedAt: null },
      { _id: ids[1], name: pageGroup, breed: 'Domestic', age: 1, deletedAt: null },
      { _id: ids[2], name: pageGroup, breed: 'Domestic', age: 2, deletedAt: null }
    ])
    await repository.softRemove({ id: ids[2] })

    const result = await repository.applyPagination({
      page: 1,
      limit: 1,
      sort: { age: 1 },
      search: { name: pageGroup }
    })

    expect(result).toMatchObject({ total: 2, totalPages: 2, page: 1, limit: 1 })
    expect(result.docs.map(({ id }) => id)).toEqual([ids[1]])

    const secondPage = await repository.applyPagination({
      page: 2,
      limit: 1,
      sort: { age: 1 },
      search: { name: pageGroup }
    })
    expect(secondPage.docs.map(({ id }) => id)).toEqual([ids[0]])
  })

  test('when selecting or excluding fields, should return the requested projection', async () => {
    const id = MockUtils.UUID()
    await model.create({ _id: id, name: 'Milo', breed: 'Siamese', age: 2, deletedAt: null })

    const selected = await repository.findOneWithSelectFields({ id }, ['id', 'name', 'breed', 'age'])
    const selectedMany = await repository.findAllWithSelectFields(['id', 'name', 'breed', 'age'], { id })
    const rawExcluded = await model.findById(id).select('-createdAt').lean()
    const excluded = await repository.findOneWithExcludeFields({ id }, ['createdAt'])
    const excludedMany = await repository.findAllWithExcludeFields(['createdAt'], { id })

    expect(selected).toMatchObject({ id, name: 'Milo', breed: 'Siamese', age: 2 })
    expect(selectedMany).toHaveLength(1)
    expect(selectedMany[0]).toMatchObject({ id, name: 'Milo', breed: 'Siamese', age: 2 })
    expect(excluded).toMatchObject({ id, name: 'Milo', breed: 'Siamese', age: 2 })
    expect(rawExcluded?.createdAt).toBeUndefined()
    expect(excluded?.createdAt).toBeUndefined()
    expect(excludedMany[0]?.createdAt).toBeUndefined()
  })
})
