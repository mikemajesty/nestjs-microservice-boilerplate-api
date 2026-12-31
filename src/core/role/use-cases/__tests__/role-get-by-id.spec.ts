/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import { IRoleGetById } from '@/modules/role/interfaces'
import { ApiNotFoundException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'

import { IRoleRepository } from '../../repository/role'
import type { RoleGetByIdInput } from '../role-get-by-id'
import { RoleGetByIdSchema, RoleGetByIdUsecase } from '../role-get-by-id'
import { RoleEntity, RoleEntitySchema } from './../../entity/role'

describe(RoleGetByIdUsecase.name, () => {
  let usecase: IRoleGetById
  let repository: IRoleRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      providers: [
        MockUtils.mockProvider(IRoleRepository),
        {
          provide: IRoleGetById,
          useFactory: (repository: IRoleRepository) => {
            return new RoleGetByIdUsecase({ repository })
          },
          inject: [IRoleRepository]
        }
      ]
    }).compile()

    usecase = app.get(IRoleGetById)
    repository = app.get(IRoleRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as RoleGetByIdInput),
      (issues) => {
        expect(issues).toMatchEmptyInputIssues(RoleGetByIdSchema)
      }
    )
  })

  const input: RoleGetByIdInput = Schema.mock(RoleGetByIdSchema).generate()

  test('when role not found, should expect an error', async () => {
    repository.findById = MockUtils.mockResolvedValue<RoleEntity>(null)

    await expect(usecase.execute(input)).rejects.toThrow(ApiNotFoundException)
  })

  const role: RoleEntity = Schema.mock(RoleEntitySchema).generate({
    overrides: {
      permissions: []
    },
    factory: (data) => new RoleEntity(data)
  })

  test('when role found, should expect a role found', async () => {
    repository.findById = MockUtils.mockResolvedValue<RoleEntity>(role.clone())

    await expect(usecase.execute(input)).resolves.toEqual(role.toData())
  })
})
