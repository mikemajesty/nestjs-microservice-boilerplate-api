/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import { PermissionEntity, PermissionEntitySchema } from '@/core/permission/entity/permission'
import { IPermissionRepository } from '@/core/permission/repository/permission'
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import type { CreatedModel } from '@/infra/repository'
import { IRoleDeletePermission } from '@/modules/role/interfaces'
import { ApiNotFoundException } from '@/utils/exception'
import { Schema, type ZodExceptionIssue } from '@/utils/schema'
import { TestUtils } from '@/utils/test/utils'

import { RoleEntity, RoleEntitySchema } from '../../entity/role'
import { IRoleRepository } from '../../repository/role'
import type { RoleDeletePermissionInput } from '../role-delete-permission'
import { RoleDeletePermissionSchema, RoleDeletePermissionUsecase } from '../role-delete-permission'

describe(RoleDeletePermissionUsecase.name, () => {
  let usecase: IRoleDeletePermission
  let repository: IRoleRepository
  let permissionRepository: IPermissionRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      providers: [
        TestUtils.mockProvider(IRoleRepository),
        TestUtils.mockProvider(IPermissionRepository),
        TestUtils.mockProvider(ICacheAsideAdapter, {
          invalidate: TestUtils.mockResolvedValue()
        }),
        {
          provide: IRoleDeletePermission,
          useFactory: (
            roleRepository: IRoleRepository,
            permissionRepository: IPermissionRepository,
            cacheAside: ICacheAsideAdapter
          ) => {
            return new RoleDeletePermissionUsecase(roleRepository, permissionRepository, cacheAside)
          },
          inject: [IRoleRepository, IPermissionRepository, ICacheAsideAdapter]
        }
      ]
    }).compile()

    usecase = app.get(IRoleDeletePermission)
    repository = app.get(IRoleRepository)
    permissionRepository = app.get(IPermissionRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as RoleDeletePermissionInput),
      (issues: ZodExceptionIssue[]) => {
        expect(issues).toEqual([
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<RoleDeletePermissionInput>('id')
          },
          {
            message: 'Invalid input: expected array, received undefined',
            path: TestUtils.nameOf<RoleDeletePermissionInput>('permissions')
          }
        ])
      }
    )
  })

  const permissionsName = Schema.mock(PermissionEntitySchema.pick({ name: true }))
    .generateMany(2)
    .map(({ name }) => name)

  const input = Schema.mock(RoleDeletePermissionSchema).generate({
    overrides: {
      permissions: permissionsName
    }
  })

  test('when role not exists, should expect an error', async () => {
    repository.findOne = TestUtils.mockResolvedValue<RoleEntity>(null)

    await expect(usecase.execute(input)).rejects.toThrow(ApiNotFoundException)
  })

  const permissions = Schema.mock(PermissionEntitySchema).generateMany(10, {
    overrides: {
      name: permissionsName.at(1)
    },
    factory: (data) => new PermissionEntity(data)
  })

  const role = Schema.mock(RoleEntitySchema).generate({
    overrides: {
      permissions
    },
    factory: (role) => new RoleEntity(role)
  })

  test('when some permission does not exist, should expect an error', async () => {
    repository.findOne = TestUtils.mockResolvedValue<RoleEntity>(role.clone())
    permissionRepository.findIn = TestUtils.mockResolvedValue<PermissionEntity[]>(permissions)
    repository.create = TestUtils.mockResolvedValue<CreatedModel>(null)

    await expect(
      usecase.execute({ ...input, permissions: input.permissions.concat('user:getbyid') })
    ).resolves.toBeUndefined()
    expect(repository.create).toHaveBeenCalled()
  })

  test('when permission exists but is not associated with role, should not remove it', async () => {
    const otherPermission = Schema.mock(PermissionEntitySchema).generate({
      factory: (data) => new PermissionEntity(data)
    })
    const permissionInDb = Schema.mock(PermissionEntitySchema).generate({
      factory: (data) => new PermissionEntity(data)
    })

    repository.findOne = TestUtils.mockResolvedValue<RoleEntity>(
      new RoleEntity({
        ...role,
        permissions: [otherPermission]
      })
    )
    permissionRepository.findIn = TestUtils.mockResolvedValue<PermissionEntity[]>([permissionInDb])
    repository.create = TestUtils.mockResolvedValue<CreatedModel>(null)

    await expect(usecase.execute({ ...input, permissions: permissionsName })).resolves.toBeUndefined()
    expect(repository.create).toHaveBeenCalled()
  })
})
