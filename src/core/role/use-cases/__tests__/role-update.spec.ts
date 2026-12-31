/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import { ILoggerAdapter } from '@/infra/logger'
import type { CreatedModel } from '@/infra/repository'
import { IRoleUpdate } from '@/modules/role/interfaces'
import { ApiNotFoundException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'

import { IRoleRepository } from '../../repository/role'
import type { RoleUpdateInput, RoleUpdateParamsInput } from '../role-update'
import { RoleUpdateParamsSchema, RoleUpdateSchema, RoleUpdateUsecase } from '../role-update'
import { RoleEntity, RoleEntitySchema, RoleExistsException } from './../../entity/role'

describe(RoleUpdateUsecase.name, () => {
  let usecase: IRoleUpdate
  let repository: IRoleRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      providers: [
        MockUtils.mockProvider(IRoleRepository),
        MockUtils.mockProvider(ILoggerAdapter, {
          info: MockUtils.mockReturnValue<void>()
        }),
        {
          provide: IRoleUpdate,
          useFactory: (repository: IRoleRepository, logger: ILoggerAdapter) => {
            return new RoleUpdateUsecase({ repository, logger })
          },
          inject: [IRoleRepository, ILoggerAdapter]
        }
      ]
    }).compile()

    usecase = app.get(IRoleUpdate)
    repository = app.get(IRoleRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as RoleUpdateInput, {} as RoleUpdateParamsInput),
      (issues) => {
        expect(issues).toMatchEmptyInputIssues(RoleUpdateSchema, RoleUpdateParamsSchema)
      }
    )
  })

  const input = Schema.mock(RoleUpdateSchema).generate()
  const params = Schema.mock(RoleUpdateParamsSchema).generate()

  test('when role not found, should expect an error', async () => {
    repository.findById = MockUtils.mockResolvedValue<RoleEntity>(null)

    await expect(usecase.execute(input, params)).rejects.toThrow(ApiNotFoundException)
  })

  const role: RoleEntity = Schema.mock(RoleEntitySchema).generate({
    overrides: {
      permissions: []
    },
    factory: (data) => new RoleEntity(data)
  })

  test('when role already exists, should expect an exception', async () => {
    repository.findById = MockUtils.mockResolvedValueOnce<RoleEntity>(role.clone()).mockResolvedValue(role.clone())
    repository.existsOnUpdate = MockUtils.mockResolvedValue<boolean>(true)

    await expect(usecase.execute(input, params)).rejects.toThrow(RoleExistsException)
  })

  test('when role updated successfully, should expect a role updated', async () => {
    repository.findById = MockUtils.mockResolvedValueOnce<RoleEntity>(role.clone()).mockResolvedValue(role.clone())
    repository.create = MockUtils.mockResolvedValue<CreatedModel>(null)
    repository.existsOnUpdate = MockUtils.mockResolvedValue<boolean>(null)

    await expect(usecase.execute(input, params)).resolves.toEqual(role.toData())
  })
})
