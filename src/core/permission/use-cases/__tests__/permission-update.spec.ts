/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import { RoleEntity } from '@/core/role/entity/role'
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { ILoggerAdapter } from '@/infra/logger'
import type { UpdatedModel } from '@/infra/repository'
import { IPermissionUpdate } from '@/modules/permission/interfaces'
import { ApiConflictException, ApiNotFoundException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils } from '@/utils/test'
import { TestUtils } from '@/utils/test/utils'

import { IPermissionRepository } from '../../repository/permission'
import type { PermissionUpdateInput, PermissionUpdateParamsInput } from '../permission-update'
import { PermissionUpdateParamsSchema, PermissionUpdateSchema, PermissionUpdateUsecase } from '../permission-update'
import { PermissionEntity, PermissionEntitySchema } from './../../entity/permission'

describe(PermissionUpdateUsecase.name, () => {
  let usecase: IPermissionUpdate
  let repository: IPermissionRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      providers: [
        TestUtils.mockProvider(IPermissionRepository),
        TestUtils.mockProvider(ILoggerAdapter, {
          info: TestUtils.mockReturnValue()
        }),
        TestUtils.mockProvider(ICacheAsideAdapter, {
          invalidateMany: TestUtils.mockResolvedValue()
        }),
        {
          provide: IPermissionUpdate,
          useFactory: (repository: IPermissionRepository, logger: ILoggerAdapter, cacheAside: ICacheAsideAdapter) => {
            return new PermissionUpdateUsecase({ repository, logger, cacheAside })
          },
          inject: [IPermissionRepository, ILoggerAdapter, ICacheAsideAdapter]
        }
      ]
    }).compile()

    usecase = app.get(IPermissionUpdate)
    repository = app.get(IPermissionRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as PermissionUpdateInput, {} as PermissionUpdateParamsInput),
      (issues) => {
        expect(issues).toMatchEmptyInputIssues(PermissionUpdateSchema, PermissionUpdateParamsSchema)
      }
    )
  })

  const input: PermissionUpdateInput = Schema.mock(PermissionUpdateSchema).generate()
  const params = Schema.mock(PermissionUpdateParamsSchema).generate()

  test('when permission not found, should expect an error', async () => {
    repository.findOneWithRelation = TestUtils.mockResolvedValue<PermissionEntity>(null)

    await expect(usecase.execute(input, params)).rejects.toThrow(ApiNotFoundException)
  })

  const permission = Schema.mock(PermissionEntitySchema).generate({
    overrides: {
      roles: [new RoleEntity({ id: MockUtils.UUID(), name: 'role:name' })]
    },
    factory: (data) => new PermissionEntity(data)
  })
  test('when permission exists, should expect an error', async () => {
    repository.findOneWithRelation = TestUtils.mockResolvedValue<PermissionEntity>(permission.clone())
    repository.existsOnUpdate = TestUtils.mockResolvedValue<boolean>(true)

    await expect(
      usecase.execute(
        { ...input, name: Schema.mock(PermissionEntitySchema.pick({ name: true })).generate().name },
        params
      )
    ).rejects.toThrow(ApiConflictException)
  })

  test('when permission updated successfully, should expect a permission updated', async () => {
    repository.findOneWithRelation = TestUtils.mockResolvedValue<PermissionEntity>(permission.clone())
    repository.updateOne = TestUtils.mockResolvedValue<UpdatedModel>(null)
    repository.existsOnUpdate = TestUtils.mockResolvedValue<boolean>(false)

    await expect(usecase.execute(input, params)).resolves.toBeDefined()
  })

  test('when name is not provided, should update without checking for duplicates', async () => {
    const inputWithoutName = Schema.mock(PermissionUpdateSchema).generate({
      overrides: {
        name: undefined
      }
    })
    repository.findOneWithRelation = TestUtils.mockResolvedValue<PermissionEntity>(permission.clone())
    repository.updateOne = TestUtils.mockResolvedValue<UpdatedModel>(null)

    await expect(usecase.execute(inputWithoutName, params)).resolves.toBeDefined()
  })
})
