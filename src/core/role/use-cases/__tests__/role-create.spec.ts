/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { ZodMockSchema } from '@mikemajesty/zod-mock-schema'
import { Test } from '@nestjs/testing'

import { ILoggerAdapter } from '@/infra/logger'
import { IRoleCreate } from '@/modules/role/interfaces'
import type { ZodExceptionIssue } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'

import type { RoleEntity} from '../../entity/role';
import { RoleEntitySchema, RoleExistsException } from '../../entity/role'
import { IRoleRepository } from '../../repository/role'
import type { RoleCreateInput, RoleCreateOutput} from '../role-create';
import { RoleCreateSchema, RoleCreateUsecase } from '../role-create'

describe(RoleCreateUsecase.name, () => {
  let usecase: IRoleCreate
  let repository: IRoleRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      providers: [
        TestUtils.mockProvider(IRoleRepository),
        TestUtils.mockProvider(ILoggerAdapter, {
          info: TestUtils.mockReturnValue()
        }),
        {
          provide: IRoleCreate,
          useFactory: (roleRepository: IRoleRepository, logger: ILoggerAdapter) => {
            return new RoleCreateUsecase(roleRepository, logger)
          },
          inject: [IRoleRepository, ILoggerAdapter]
        }
      ]
    }).compile()

    usecase = app.get(IRoleCreate)
    repository = app.get(IRoleRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as RoleCreateInput),
      (issues: ZodExceptionIssue[]) => {
        expect(issues).toEqual([
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<RoleCreateInput>('name')
          }
        ])
      }
    )
  })

  const mock = new ZodMockSchema(RoleCreateSchema)
  const input = mock.generate()

  test('when role exists, should expect an error', async () => {
    const mock = new ZodMockSchema(RoleEntitySchema)
    const role = mock.generate<RoleEntity>({
      overrides: {
        permissions: []
      }
    })
    repository.findOne = TestUtils.mockResolvedValue<RoleEntity>(role)
    await expect(usecase.execute(input)).rejects.toThrow(RoleExistsException)
  })

  test('when role created successfully, should expect a role created', async () => {
    const output: RoleCreateOutput = { created: true, id: MockUtils.UUID() }
    repository.findOne = TestUtils.mockResolvedValue<RoleEntity>(null)
    repository.create = TestUtils.mockResolvedValue<RoleCreateOutput>(output)

    await expect(usecase.execute(input)).resolves.toEqual(output)
  })
})
