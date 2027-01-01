/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import { RoleEntity, RoleEntitySchema } from '@/core/role/entity/role'
import { LoggerModule } from '@/infra/logger'
import type { CreatedModel } from '@/infra/repository'
import { ISessionAdapter } from '@/libs/session'
import { IUserChangePassword } from '@/modules/user/interfaces'
import { ApiBadRequestException, ApiNotFoundException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'
import { PasswordFixture } from '@/utils/test/e2e'

import { UserEntity, UserEntitySchema } from '../../entity/user'
import { UserPasswordEntity, UserPasswordEntitySchema } from '../../entity/user-password'
import { IUserRepository } from '../../repository/user'
import type { UserChangePasswordInput, UserChangePasswordParamsInput } from '../user-change-password'
import {
  UserChangePasswordParamsSchema,
  UserChangePasswordSchema,
  UserChangePasswordUsecase
} from '../user-change-password'

describe(UserChangePasswordUsecase.name, () => {
  let usecase: IUserChangePassword
  let repository: IUserRepository
  let session: ISessionAdapter

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        MockUtils.mockProvider(IUserRepository),
        MockUtils.mockProvider(ISessionAdapter, { revokeAll: MockUtils.mockResolvedValue() }),
        {
          provide: IUserChangePassword,
          useFactory: (repository: IUserRepository, session: ISessionAdapter) => {
            return new UserChangePasswordUsecase({ repository, session })
          },
          inject: [IUserRepository, ISessionAdapter]
        }
      ]
    }).compile()

    usecase = app.get(IUserChangePassword)
    repository = app.get(IUserRepository)
    session = app.get(ISessionAdapter)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as UserChangePasswordInput, {} as UserChangePasswordParamsInput),
      (issues) => {
        expect(issues).toMatchEmptyInputIssues(UserChangePasswordSchema, UserChangePasswordParamsSchema)
      }
    )
  })

  const input = Schema.mock(UserChangePasswordSchema).generate({
    overrides: {
      password: '****',
      newPassword: '****',
      confirmPassword: '****'
    }
  })

  const params = Schema.mock(UserChangePasswordParamsSchema).generate()

  test('when user not found, should expect an error', async () => {
    repository.findOneWithRelation = MockUtils.mockResolvedValue<UserEntity>(null)

    await expect(usecase.execute(input, params)).rejects.toThrow(ApiNotFoundException)
  })

  const password = Schema.mock(UserPasswordEntitySchema).generate({
    overrides: {
      password: PasswordFixture.MASKED.hash
    },
    factory: (data) => new UserPasswordEntity(data)
  })

  const role = Schema.mock(RoleEntitySchema).generate({
    overrides: {
      permissions: []
    },
    factory: (data) => new RoleEntity(data)
  })

  const user = Schema.mock(UserEntitySchema).generate({
    overrides: {
      password,
      roles: [role]
    },
    factory: (data) => new UserEntity(data)
  })

  test('when user password is incorrect, should expect an error', async () => {
    repository.findOneWithRelation = MockUtils.mockResolvedValue<UserEntity>(user.clone())

    await expect(usecase.execute({ ...input, password: 'wrongPassword' }, params)).rejects.toThrow(
      ApiBadRequestException
    )
  })

  test('when user passwords are not equal, should expect an error', async () => {
    repository.findOneWithRelation = MockUtils.mockResolvedValue<UserEntity>(user.clone())

    await expect(usecase.execute({ ...input, confirmPassword: 'wrongPassword' }, params)).rejects.toThrow(
      ApiBadRequestException
    )
  })

  test('when change password successfully, should change password', async () => {
    repository.findOneWithRelation = MockUtils.mockResolvedValue<UserEntity>(user.clone())
    repository.create = MockUtils.mockResolvedValue<CreatedModel>()

    await expect(usecase.execute(input, params)).resolves.toBeUndefined()
    expect(repository.create).toHaveBeenCalled()
    TestUtils.expectToHaveBeenCalledWith(session.revokeAll, user.id)
  })
})
