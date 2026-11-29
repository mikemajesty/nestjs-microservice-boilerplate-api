/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { ZodMockSchema } from '@mikemajesty/zod-mock-schema'
import { Test } from '@nestjs/testing'

import { ICatGetById } from '@/modules/cat/interfaces'
import type { ZodExceptionIssue } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'

import { CatEntity, CatEntitySchema, CatNotFoundException } from '../../entity/cat'
import { ICatRepository } from '../../repository/cat'
import type { CatGetByIdInput} from '../cat-get-by-id';
import { CatGetByIdUsecase } from '../cat-get-by-id'

describe(CatGetByIdUsecase.name, () => {
  let usecase: ICatGetById
  let repository: ICatRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      imports: [],
      providers: [
        TestUtils.mockProvider(ICatRepository),
        {
          provide: ICatGetById,
          useFactory: (catRepository: ICatRepository) => {
            return new CatGetByIdUsecase(catRepository)
          },
          inject: [ICatRepository]
        }
      ]
    }).compile()

    usecase = app.get(ICatGetById)
    repository = app.get(ICatRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as CatGetByIdInput),
      (issues: ZodExceptionIssue[]) => {
        expect(issues).toEqual([
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<CatGetByIdInput>('id')
          }
        ])
      }
    )
  })

  test('when cat not found, should expect an error', async () => {
    repository.findById = TestUtils.mockResolvedValue<CatEntity>(null)

    await expect(usecase.execute({ id: MockUtils.UUID() })).rejects.toThrow(CatNotFoundException)
  })

  const mock = new ZodMockSchema(CatEntitySchema)
  const input = mock.generate({ factory: (data) => new CatEntity(data) })

  test('when cat found, should expect a cat found', async () => {
    repository.findById = TestUtils.mockResolvedValue<CatEntity>(input.clone())

    await expect(usecase.execute({ id: MockUtils.UUID() })).resolves.toEqual(input.toData())
  })
})
