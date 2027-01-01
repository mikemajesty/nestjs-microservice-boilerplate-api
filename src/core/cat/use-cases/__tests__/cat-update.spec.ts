/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import type { UpdatedModel } from '@/infra/repository'
import { ICatUpdate } from '@/modules/cat/interfaces'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'

import { CatEntity, CatEntitySchema, CatNotFoundException } from '../../entity/cat'
import { ICatRepository } from '../../repository/cat'
import type { CatUpdateInput, CatUpdateParamsInput } from '../cat-update'
import { CatUpdateParamsSchema, CatUpdateSchema, CatUpdateUsecase } from '../cat-update'

describe(CatUpdateUsecase.name, () => {
  let usecase: ICatUpdate
  let repository: ICatRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        MockUtils.mockProvider(ICatRepository),
        {
          provide: ICatUpdate,
          useFactory: (repository: ICatRepository, logger: ILoggerAdapter) => {
            return new CatUpdateUsecase({ repository, logger })
          },
          inject: [ICatRepository, ILoggerAdapter]
        }
      ]
    }).compile()

    usecase = app.get(ICatUpdate)
    repository = app.get(ICatRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as CatUpdateInput, {} as CatUpdateParamsInput),
      (issues) => {
        expect(issues).toMatchEmptyInputIssues(CatUpdateSchema, CatUpdateParamsSchema)
      }
    )
  })

  const input = Schema.mock(CatUpdateSchema).generate()
  const cat = Schema.mock(CatEntitySchema).generate({
    overrides: {
      ...input,
      deletedAt: null
    },
    factory: (cat) => new CatEntity(cat)
  })
  const params = Schema.mock(CatEntitySchema).generate()

  test('when cat not found, should expect an error', async () => {
    repository.findById = MockUtils.mockResolvedValue<CatEntity>(null)

    await expect(usecase.execute(input, params)).rejects.toThrow(CatNotFoundException)
  })

  test('when cat updated successfully, should expect a cat updated', async () => {
    repository.findById = MockUtils.mockResolvedValueOnce<CatEntity>(cat.clone()).mockResolvedValue(cat.clone())
    repository.updateOne = MockUtils.mockResolvedValue<UpdatedModel>()

    await expect(usecase.execute(input, params)).resolves.toEqual(cat.toData())
  })
})
