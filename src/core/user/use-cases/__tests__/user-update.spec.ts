/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import { RoleEntity, RoleEntitySchema, RoleEnum, RoleNotFoundException } from '@/core/role/entity/role'
import { IRoleRepository } from '@/core/role/repository/role'
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import type { CreatedModel } from '@/infra/repository'
import { IUserUpdate } from '@/modules/user/interfaces'
import { ApiConflictException, ApiNotFoundException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'

import { UserEntity, UserEntitySchema } from '../../entity/user'
import { IUserRepository } from '../../repository/user'
import type { UserUpdateInput, UserUpdateParamsInput } from '../user-update'
import { UserUpdateParamsSchema, UserUpdateSchema, UserUpdateUsecase } from '../user-update'

describe(UserUpdateUsecase.name, () => {
  let usecase: IUserUpdate
  let repository: IUserRepository
  let roleRepository: IRoleRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        MockUtils.mockProvider(IUserRepository),
        MockUtils.mockProvider(IRoleRepository),
        MockUtils.mockProvider(ICacheAsideAdapter, {
          invalidate: MockUtils.mockResolvedValue()
        }),
        {
          provide: IUserUpdate,
          useFactory: (
            repository: IUserRepository,
            logger: ILoggerAdapter,
            roleRepository: IRoleRepository,
            cacheAside: ICacheAsideAdapter
          ) => {
            return new UserUpdateUsecase({ repository, logger, roleRepository, cacheAside })
          },
          inject: [IUserRepository, ILoggerAdapter, IRoleRepository, ICacheAsideAdapter]
        }
      ]
    }).compile()

    usecase = app.get(IUserUpdate)
    repository = app.get(IUserRepository)
    roleRepository = app.get(IRoleRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as UserUpdateInput, {} as UserUpdateParamsInput),
      (issues) => {
        expect(issues).toMatchEmptyInputIssues(UserUpdateSchema, UserUpdateParamsSchema)
      }
    )
  })

  const roles = Schema.mock(RoleEntitySchema).generateMany(3, {
    overrides: {
      permissions: []
    },
    factory: (data) => new RoleEntity(data)
  })

  const user = Schema.mock(UserEntitySchema).generate({
    overrides: {
      roles
    },
    factory: (data) => new UserEntity(data)
  })

  const input = Schema.mock(UserUpdateSchema).generate({
    overrides: {
      roles: [RoleEnum.USER] as RoleEnum[]
    }
  })

  const params = Schema.mock(UserUpdateParamsSchema).generate()

  test('when user not found, should expect an error', async () => {
    repository.findOneWithRelation = MockUtils.mockResolvedValue<UserEntity>(null)

    await expect(usecase.execute(input, params)).rejects.toThrow(ApiNotFoundException)
  })

  const role = new RoleEntity({ id: MockUtils.UUID(), name: RoleEnum.USER })

  test('when database role is less than input role, should expect an error', async () => {
    repository.findOneWithRelation = MockUtils.mockResolvedValue<UserEntity>(user.clone())
    repository.existsOnUpdate = MockUtils.mockResolvedValue<boolean>(true)
    roleRepository.findIn = MockUtils.mockResolvedValue<RoleEntity[]>([role])

    await expect(usecase.execute({ ...input, roles: Object.values(RoleEnum) }, params)).rejects.toThrow(
      RoleNotFoundException
    )
  })

  test('when user already exists, should expect an error', async () => {
    repository.findOneWithRelation = MockUtils.mockResolvedValue<UserEntity>(user.clone())
    repository.existsOnUpdate = MockUtils.mockResolvedValue<boolean>(true)
    roleRepository.findIn = MockUtils.mockResolvedValue<RoleEntity[]>([role])

    await expect(usecase.execute(input, params)).rejects.toThrow(ApiConflictException)
  })

  test('when role not found, should expect an error', async () => {
    repository.findOneWithRelation = MockUtils.mockResolvedValue<UserEntity>(user.clone())
    roleRepository.findIn = MockUtils.mockResolvedValue<RoleEntity[]>([])

    await expect(usecase.execute(input, params)).rejects.toThrow(ApiNotFoundException)
  })

  test('when user updated successfully, should expect a user updated', async () => {
    repository.findOneWithRelation = MockUtils.mockResolvedValue<UserEntity>(user.clone())
    repository.existsOnUpdate = MockUtils.mockResolvedValue<boolean>(false)
    roleRepository.findIn = MockUtils.mockResolvedValue<RoleEntity[]>([role])
    repository.create = MockUtils.mockResolvedValue<CreatedModel>()
    repository.findOne = MockUtils.mockResolvedValue<UserEntity>(user.clone())

    await expect(usecase.execute(input, params)).resolves.toEqual(user.toData())
  })

  test('when user role not provided, should use user role, then should expect a user updated', async () => {
    repository.findOneWithRelation = MockUtils.mockResolvedValue<UserEntity>(user.clone())
    repository.existsOnUpdate = MockUtils.mockResolvedValue<boolean>(false)
    roleRepository.findIn = MockUtils.mockResolvedValue<RoleEntity[]>([role])
    repository.create = MockUtils.mockResolvedValue<CreatedModel>()
    repository.findOne = MockUtils.mockResolvedValue<UserEntity>(user.clone())

    await expect(usecase.execute({}, { id: user.id })).resolves.toEqual(user.toData())
  })
})
