/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import {
  PermissionEntity,
  PermissionEntitySchema,
  PermissionHasAssociationException
} from '@/core/permission/entity/permission'
import { IPermissionRepository } from '@/core/permission/repository/permission'
import { ICacheAsideAdapter } from '@/infra/cache/aside/adapter'
import type { CreatedModel } from '@/infra/repository'
import { IRoleAddPermission } from '@/modules/role/interfaces'
import { ApiNotFoundException } from '@/utils/exception'
import { Schema, type ZodExceptionIssue } from '@/utils/schema'
import { TestUtils } from '@/utils/test/utils'

import { RoleEntity, RoleEntitySchema } from '../../entity/role'
import { IRoleRepository } from '../../repository/role'
import { RoleAddPermissionUsecase } from '../role-add-permission'
import type { RoleAddPermissionInput } from './../role-add-permission'
import { RoleAddPermissionSchema } from './../role-add-permission'

describe(RoleAddPermissionUsecase.name, () => {
  let usecase: IRoleAddPermission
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
          provide: IRoleAddPermission,
          useFactory: (
            roleRepository: IRoleRepository,
            permissionRepository: IPermissionRepository,
            cacheAsideAdapter: ICacheAsideAdapter
          ) => {
            return new RoleAddPermissionUsecase(roleRepository, permissionRepository, cacheAsideAdapter)
          },
          inject: [IRoleRepository, IPermissionRepository, ICacheAsideAdapter]
        }
      ]
    }).compile()

    usecase = app.get(IRoleAddPermission)
    repository = app.get(IRoleRepository)
    permissionRepository = app.get(IPermissionRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as RoleAddPermissionInput),
      (issues: ZodExceptionIssue[]) => {
        expect(issues).toEqual([
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<RoleAddPermissionInput>('id')
          },
          {
            message: 'Invalid input: expected array, received undefined',
            path: TestUtils.nameOf<RoleAddPermissionInput>('permissions')
          }
        ])
      }
    )
  })

  test('when permission name does not contain ":", should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({ ...input, permissions: ['usercreate'] }),
      (issues: ZodExceptionIssue[]) => {
        expect(issues).toEqual([
          {
            message: expect.any(String),
            path: TestUtils.nameOf<RoleAddPermissionInput>('permissions')
          }
        ])
      }
    )
  })

  const defaulPermissionName = Schema.mock(PermissionEntitySchema.pick({ name: true })).generate().name
  const input = Schema.mock(RoleAddPermissionSchema).generate({
    overrides: { permissions: [defaulPermissionName, 'user:update'] }
  })

  test('when role not exists, should expect an error', async () => {
    repository.findOne = TestUtils.mockResolvedValue<RoleEntity>(null)

    await expect(usecase.execute(input)).rejects.toThrow(ApiNotFoundException)
  })

  test('when adding permission with associated permission successfully, should expect an error', async () => {
    const role = Schema.mock(RoleEntitySchema).generate({
      overrides: {
        permissions: Schema.mock(PermissionEntitySchema).generateMany(1, {
          overrides: {
            name: defaulPermissionName
          },
          factory: (permission) => new PermissionEntity(permission)
        })
      },
      factory: (data) => new RoleEntity(data)
    })
    repository.findOne = TestUtils.mockResolvedValue<RoleEntity>(role.clone())
    permissionRepository.findIn = TestUtils.mockResolvedValue<PermissionEntity[]>(
      Schema.mock(PermissionEntitySchema).generateMany(1, {
        factory: (permission) => new PermissionEntity(permission)
      })
    )

    await expect(usecase.execute(input)).rejects.toThrow(PermissionHasAssociationException)
  })

  test('when adding permission without associated permission successfully, should expect an updated permission', async () => {
    const role = Schema.mock(RoleEntitySchema).generate({
      overrides: {
        permissions: []
      },
      factory: (data) => new RoleEntity(data)
    })
    repository.findOne = TestUtils.mockResolvedValue<RoleEntity>(role.clone())
    permissionRepository.findIn = TestUtils.mockResolvedValue<PermissionEntity[]>(
      Schema.mock(PermissionEntitySchema).generateMany(1, {
        factory: (permission) => new PermissionEntity(permission)
      })
    )
    repository.create = TestUtils.mockResolvedValue<CreatedModel>()

    await expect(usecase.execute({ ...input, permissions: [defaulPermissionName] })).resolves.toBeUndefined()
    expect(repository.create).toHaveBeenCalled()
  })

  test('when permission does not exist in database, should create new permission', async () => {
    const role = Schema.mock(RoleEntitySchema).generate({
      overrides: {
        permissions: []
      },
      factory: (data) => new RoleEntity(data)
    })
    role.set(`permissions`, [])
    repository.findOne = TestUtils.mockResolvedValue<RoleEntity>(role)
    permissionRepository.findIn = TestUtils.mockResolvedValue<PermissionEntity[]>([])
    repository.create = TestUtils.mockResolvedValue<CreatedModel>()

    await expect(usecase.execute({ ...input, permissions: [defaulPermissionName] })).resolves.toBeUndefined()
    expect(repository.create).toHaveBeenCalled()
  })
})
