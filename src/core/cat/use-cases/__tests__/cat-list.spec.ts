/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import type { CatListOutput } from '@/core/cat/use-cases/cat-list'
import { CatListSchema, CatListUsecase } from '@/core/cat/use-cases/cat-list'
import { ICatList } from '@/modules/cat/interfaces'
import { Schema } from '@/utils/schema'
import { TestUtils } from '@/utils/test/utils'

import { CatEntity, CatEntitySchema } from '../../entity/cat'
import { ICatRepository } from '../../repository/cat'

describe(CatListUsecase.name, () => {
  let usecase: ICatList
  let repository: ICatRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      imports: [],
      providers: [
        TestUtils.mockProvider(ICatRepository),
        {
          provide: ICatList,
          useFactory: (catRepository: ICatRepository) => {
            return new CatListUsecase(catRepository)
          },
          inject: [ICatRepository]
        }
      ]
    }).compile()

    usecase = app.get(ICatList)
    repository = app.get(ICatRepository)
  })

  const docs = Schema.mock(CatEntitySchema).generateMany(2, {
    overrides: {
      deletedAt: null
    },
    factory: (data) => new CatEntity(data)
  })

  const input = Schema.mock(CatListSchema).generate()
  test('when cats are found, should expect a cat list', async () => {
    const output = { docs, page: 1, limit: 1, total: 1, totalPages: 1 }
    repository.paginate = TestUtils.mockResolvedValue<CatListOutput>(output)

    await expect(usecase.execute(input)).resolves.toEqual({
      docs: output.docs,
      page: 1,
      limit: 1,
      total: 1,
      totalPages: 1
    })
  })

  test('when cats not found, should expect an empty list', async () => {
    const output = { docs, page: 1, limit: 1, total: 1, totalPages: 1 }
    repository.paginate = TestUtils.mockResolvedValue<CatListOutput>(output)

    await expect(usecase.execute(input)).resolves.toEqual(output)
  })
})
