/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ISessionAdapter } from '@/libs/session'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { ApiNotFoundException, ApiUnauthorizedException } from '@/utils/exception'
import { ObjectUtils } from '@/utils/object'
import { InferSchema } from '@/utils/schema'

import { UserEntitySchema } from '../entity/user'
import { UserPasswordEntity, UserPasswordEntitySchema } from '../entity/user-password'
import { IUserRepository } from '../repository/user'

export const LoginSchema = UserEntitySchema.pick({
  email: true
}).and(UserPasswordEntitySchema.pick({ password: true }))

export type LoginUsecaseArgs = {
  readonly repository: IUserRepository
  readonly session: ISessionAdapter
}

@WithErrorOperation()
export class LoginUsecase implements IUsecase {
  private readonly args: LoginUsecaseArgs

  constructor(args: LoginUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(LoginSchema)
  async execute(input: LoginInput): Promise<LoginOutput> {
    const user = await this.args.repository.findOneWithRelation({ email: input.email }, { password: true })

    if (!user) {
      throw new ApiUnauthorizedException({
        message: 'Invalid credentials',
        metadata: { code: 'INVALID_CREDENTIALS' }
      })
    }

    const password = ObjectUtils.reach(user, (u) => u.password)

    if (!password) {
      throw new ApiNotFoundException({
        message: 'Password not available',
        metadata: { code: 'PASSWORD_NOT_AVAILABLE' }
      })
    }

    const passwordEntity = new UserPasswordEntity(password)
    const matches = await passwordEntity.matchesPassword(input.password)

    if (!matches) {
      throw new ApiUnauthorizedException({
        message: 'Invalid credentials',
        metadata: { code: 'INVALID_CREDENTIALS' }
      })
    }

    const session = await this.args.session.start({
      email: user.email,
      id: user.id,
      name: user.name,
      roles: user.getRoleNames()
    })

    return session
  }
}

export type LoginInput = InferSchema<typeof LoginSchema>
export type LoginOutput = { accessToken: string; refreshToken: string }
