/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ISessionAdapter } from '@/libs/session'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { ApiBadRequestException } from '@/utils/exception'
import { InferSchema, Schema } from '@/utils/schema'

import { UserEntitySchema, UserNotFoundException } from '../entity/user'
import { UserPasswordEntity } from '../entity/user-password'
import { IUserRepository } from '../repository/user'

export const UserChangePasswordSchema = Schema.object({
  password: Schema.string(),
  newPassword: Schema.string(),
  confirmPassword: Schema.string()
})

export const UserChangePasswordParamsSchema = UserEntitySchema.pick({
  id: true
})

export type UserChangePasswordUsecaseArgs = {
  readonly repository: IUserRepository
  readonly session: ISessionAdapter
}

@WithErrorOperation()
export class UserChangePasswordUsecase implements IUsecase {
  private readonly args: UserChangePasswordUsecaseArgs

  constructor(args: UserChangePasswordUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(UserChangePasswordSchema, UserChangePasswordParamsSchema)
  async execute(
    input: UserChangePasswordInput,
    params: UserChangePasswordParamsInput
  ): Promise<UserChangePasswordOutput> {
    const user = await this.args.repository.findOneWithRelation({ id: params.id }, { password: true })

    if (!user) {
      throw new UserNotFoundException({ identifier: params.id })
    }

    const password = new UserPasswordEntity(user.password)

    await password.verifyPassword(input.password)

    if (input.newPassword !== input.confirmPassword) {
      throw new ApiBadRequestException({
        message: 'Passwords do not match',
        metadata: { code: 'PASSWORDS_DO_NOT_MATCH' }
      })
    }

    await password.changePassword(input.newPassword)

    user.set(`password`, password)

    await this.args.repository.create(user)

    await this.args.session.revokeAll(user.id)
  }
}

export type UserChangePasswordInput = InferSchema<typeof UserChangePasswordSchema>
export type UserChangePasswordParamsInput = InferSchema<typeof UserChangePasswordParamsSchema>

export type UserChangePasswordOutput = void
