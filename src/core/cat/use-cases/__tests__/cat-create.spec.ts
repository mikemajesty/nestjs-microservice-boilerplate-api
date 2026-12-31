/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import type { CreatedModel } from '@/infra/repository'
import { ICatCreate } from '@/modules/cat/interfaces'
import { ApiInternalServerException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'

import { CatEntity, CatEntitySchema } from '../../entity/cat'
import { ICatRepository } from '../../repository/cat'
import type { CatCreateInput } from '../cat-create'
import { CatCreateSchema, CatCreateUsecase } from '../cat-create'

describe(CatCreateUsecase.name, () => {
  let usecase: ICatCreate
  let repository: ICatRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      imports: [],
      providers: [
        MockUtils.mockProvider(ICatRepository),
        {
          provide: ICatCreate,
          useFactory: (repository: ICatRepository) => {
            return new CatCreateUsecase({ repository })
          },
          inject: [ICatRepository]
        }
      ]
    }).compile()

    usecase = app.get(ICatCreate)
    repository = app.get(ICatRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as CatCreateInput),
      (issues) => {
        expect(issues).toMatchEmptyInputIssues(CatCreateSchema)
      }
    )
  })

  const input = Schema.mock(CatEntitySchema).generate({ factory: (data) => new CatEntity(data) })

  test('when cat created successfully, should expect a cat created', async () => {
    repository.create = MockUtils.mockResolvedValue<CreatedModel>(input)

    await expect(usecase.execute(input)).resolves.toEqual(input)
  })

  test('when transaction throw an error, should expect an error', async () => {
    repository.create = MockUtils.mockRejectedValue(new ApiInternalServerException())

    await expect(usecase.execute(input)).rejects.toThrow(ApiInternalServerException)
  })
})
