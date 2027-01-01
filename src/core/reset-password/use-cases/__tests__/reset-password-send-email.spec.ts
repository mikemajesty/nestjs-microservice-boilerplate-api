/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import { RoleEntity, RoleEnum } from '@/core/role/entity/role'
import { UserEntity, UserEntitySchema } from '@/core/user/entity/user'
import { IUserRepository } from '@/core/user/repository/user'
import type { CreatedModel } from '@/infra/repository'
import { ISecretsAdapter } from '@/infra/secrets'
import type { InProcessEventEmitterOutput } from '@/libs/event-emitter'
import { IInProcessEventEmitterAdapter } from '@/libs/event-emitter'
import type { TokenSignOutput } from '@/libs/token'
import { ITokenAdapter } from '@/libs/token'
import { ISendEmailResetPassword } from '@/modules/reset-password/interfaces'
import { ApiNotFoundException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'

import { ResetPasswordEntity, ResetPasswordEntitySchema } from '../../entity/reset-password'
import { IResetPasswordRepository } from '../../repository/reset-password'
import type { ResetPasswordSendEmailInput } from '../reset-password-send-email'
import { ResetPasswordSendEmailSchema, ResetPasswordSendEmailUsecase } from '../reset-password-send-email'

describe(ResetPasswordSendEmailUsecase.name, () => {
  let usecase: ISendEmailResetPassword
  let repository: IResetPasswordRepository
  let userRepository: IUserRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      imports: [],
      providers: [
        MockUtils.mockProvider(IUserRepository),
        MockUtils.mockProvider(IResetPasswordRepository),
        MockUtils.mockProvider(ITokenAdapter, {
          sign: MockUtils.mockReturnValue<TokenSignOutput>({ token: 'token' })
        }),
        MockUtils.mockProvider(IInProcessEventEmitterAdapter, {
          emit: MockUtils.mockReturnValue<InProcessEventEmitterOutput>()
        }),
        MockUtils.mockProvider(ISecretsAdapter, {
          HOST: 'localhost'
        }),
        {
          provide: ISendEmailResetPassword,
          useFactory: (
            repository: IResetPasswordRepository,
            userRepository: IUserRepository,
            token: ITokenAdapter,
            event: IInProcessEventEmitterAdapter,
            secret: ISecretsAdapter
          ) => {
            return new ResetPasswordSendEmailUsecase({
              resetPasswordRepository: repository,
              userRepository,
              token,
              event,
              secret
            })
          },
          inject: [
            IResetPasswordRepository,
            IUserRepository,
            ITokenAdapter,
            IInProcessEventEmitterAdapter,
            ISecretsAdapter
          ]
        }
      ]
    }).compile()

    usecase = app.get(ISendEmailResetPassword)
    repository = app.get(IResetPasswordRepository)
    userRepository = app.get(IUserRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as ResetPasswordSendEmailInput),
      (issues) => {
        expect(issues).toMatchEmptyInputIssues(ResetPasswordSendEmailSchema)
      }
    )
  })

  const input: ResetPasswordSendEmailInput = { email: 'admin@admin.com' }

  test('when user not found, should expect an error', async () => {
    userRepository.findOne = MockUtils.mockResolvedValue<UserEntity>(null)

    await expect(usecase.execute(input)).rejects.toThrow(ApiNotFoundException)
  })

  const user = Schema.mock(UserEntitySchema).generate({
    overrides: {
      roles: [new RoleEntity({ id: MockUtils.UUID(), name: RoleEnum.USER })]
    },
    factory: (data) => new UserEntity(data)
  })

  const resetPassword = Schema.mock(ResetPasswordEntitySchema).generate({
    overrides: {
      user
    },
    factory: (data) => new ResetPasswordEntity(data)
  })

  test('when token was found, should expect void', async () => {
    userRepository.findOne = MockUtils.mockResolvedValue<UserEntity>(user.clone())
    repository.findByIdUserId = MockUtils.mockResolvedValue<ResetPasswordEntity>(resetPassword.clone())

    await expect(usecase.execute(input)).resolves.toBeUndefined()
  })

  test('when token was not found, should expect void', async () => {
    userRepository.findOne = MockUtils.mockResolvedValue<UserEntity>(user.clone())
    repository.findByIdUserId = MockUtils.mockResolvedValue<ResetPasswordEntity>(null)
    repository.create = MockUtils.mockResolvedValue<CreatedModel>()

    await expect(usecase.execute(input)).resolves.toBeUndefined()
  })
})
