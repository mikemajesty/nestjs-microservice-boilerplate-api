/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { ZodMockSchema } from '@mikemajesty/zod-mock-schema'
import { Test } from '@nestjs/testing'

import { IPermissionGetById } from '@/modules/permission/interfaces'
import { ApiNotFoundException } from '@/utils/exception'
import type { ZodExceptionIssue } from '@/utils/schema'
import { MockUtils } from '@/utils/test'
import { TestUtils } from '@/utils/test/utils'

import { IPermissionRepository } from '../../repository/permission'
import type { PermissionGetByIdInput} from '../permission-get-by-id';
import { PermissionGetByIdSchema, PermissionGetByIdUsecase } from '../permission-get-by-id'
import { PermissionEntity, PermissionEntitySchema } from './../../entity/permission'

describe(PermissionGetByIdUsecase.name, () => {
  let usecase: IPermissionGetById
  let repository: IPermissionRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      providers: [
        TestUtils.mockProvider(IPermissionRepository),
        {
          provide: IPermissionGetById,
          useFactory: (permissionRepository: IPermissionRepository) => {
            return new PermissionGetByIdUsecase(permissionRepository)
          },
          inject: [IPermissionRepository]
        }
      ]
    }).compile()

    usecase = app.get(IPermissionGetById)
    repository = app.get(IPermissionRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as PermissionGetByIdInput),
      (issues: ZodExceptionIssue[]) => {
        expect(issues).toEqual([
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<PermissionGetByIdInput>('id')
          }
        ])
      }
    )
  })

  const permissionGetByIdSchemaMock = new ZodMockSchema(PermissionGetByIdSchema)
  const input: PermissionGetByIdInput = permissionGetByIdSchemaMock.generate()

  test('when permission not found, should expect an error', async () => {
    repository.findById = TestUtils.mockResolvedValue<PermissionEntity>(null)

    await expect(usecase.execute(input)).rejects.toThrow(ApiNotFoundException)
  })

  const mock = new ZodMockSchema(PermissionEntitySchema)
  const permission = mock.generate({
    overrides: {
      name: MockUtils.PermissionName(),
      roles: []
    },
    factory: (data) => new PermissionEntity(data)
  })

  test('when permission found, should expect a permission found', async () => {
    repository.findById = TestUtils.mockResolvedValue<PermissionEntity>(permission.clone())

    await expect(usecase.execute(input)).resolves.toEqual(permission.toData())
  })
})
