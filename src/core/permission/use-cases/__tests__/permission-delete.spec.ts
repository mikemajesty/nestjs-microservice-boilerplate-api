/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { ZodMockSchema } from '@mikemajesty/zod-mock-schema'
import { Test } from '@nestjs/testing'

import type {
  PermissionDeleteInput} from '@/core/permission/use-cases/permission-delete';
import {
  PermissionDeleteSchema,
  PermissionDeleteUsecase
} from '@/core/permission/use-cases/permission-delete'
import type { CreatedModel } from '@/infra/repository'
import { IPermissionDelete } from '@/modules/permission/interfaces'
import { ApiConflictException, ApiNotFoundException } from '@/utils/exception'
import type { ZodExceptionIssue } from '@/utils/schema'
import { MockUtils } from '@/utils/test'
import { TestUtils } from '@/utils/test/utils'

import { IPermissionRepository } from '../../repository/permission'
import { PermissionEntity, PermissionEntitySchema } from './../../entity/permission'

describe(PermissionDeleteUsecase.name, () => {
  let usecase: IPermissionDelete
  let repository: IPermissionRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      providers: [
        TestUtils.mockProvider(IPermissionRepository),
        {
          provide: IPermissionDelete,
          useFactory: (permissionRepository: IPermissionRepository) => {
            return new PermissionDeleteUsecase(permissionRepository)
          },
          inject: [IPermissionRepository]
        }
      ]
    }).compile()

    usecase = app.get(IPermissionDelete)
    repository = app.get(IPermissionRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as PermissionDeleteInput),
      (issues: ZodExceptionIssue[]) => {
        expect(issues).toEqual([
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<PermissionDeleteInput>('id')
          }
        ])
      }
    )
  })

  const permissionDeleteSchemaMock = new ZodMockSchema(PermissionDeleteSchema)
  const input: PermissionDeleteInput = permissionDeleteSchemaMock.generate()

  test('when permission not found, should expect an error', async () => {
    repository.findOneWithRelation = TestUtils.mockResolvedValue<PermissionEntity>(null)

    await expect(usecase.execute(input)).rejects.toThrow(ApiNotFoundException)
  })

  test('when permission has association with role, should expect an error', async () => {
    const permission = new ZodMockSchema(PermissionEntitySchema)
    repository.findOneWithRelation = TestUtils.mockResolvedValue<PermissionEntity>(
      permission.generate({
        overrides: {
          name: MockUtils.PermissionName()
        },
        factory: (data) => new PermissionEntity(data)
      })
    )

    await expect(usecase.execute(input)).rejects.toThrow(ApiConflictException)
  })

  test('when permission has no roles property, should delete successfully', async () => {
    const permissionWithoutRoles = new ZodMockSchema(PermissionEntitySchema).generate({
      overrides: {
        name: MockUtils.PermissionName(),
        roles: undefined
      },
      factory: (data) => new PermissionEntity(data)
    })

    repository.findOneWithRelation = TestUtils.mockResolvedValue<PermissionEntity>(permissionWithoutRoles.clone())
    repository.create = TestUtils.mockResolvedValue<CreatedModel>()

    await expect(usecase.execute(input)).resolves.toEqual({
      ...permissionWithoutRoles.toData(),
      deletedAt: expect.any(Date),
      updatedAt: expect.any(Date)
    })
  })

  const mock = new ZodMockSchema(PermissionEntitySchema)
  const permission = mock.generate({
    overrides: {
      name: MockUtils.PermissionName(),
      roles: []
    },
    factory: (data) => new PermissionEntity(data)
  })

  test('when permission deleted successfully, should expect a permission deleted', async () => {
    repository.findOneWithRelation = TestUtils.mockResolvedValue<PermissionEntity>(permission.clone())
    repository.create = TestUtils.mockResolvedValue<CreatedModel>()

    await expect(usecase.execute(input)).resolves.toEqual({
      ...permission.toData(),
      deletedAt: expect.any(Date),
      updatedAt: expect.any(Date)
    })
  })
})
