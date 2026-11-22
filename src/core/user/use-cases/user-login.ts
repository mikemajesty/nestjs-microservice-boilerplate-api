/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ISessionAdapter } from '@/libs/session'
import { ValidateSchema } from '@/utils/decorators'
import { ApiUnauthorizedException } from '@/utils/exception'
import { ObjectUtils } from '@/utils/object'
import { PasswordUtils } from '@/utils/password'
import { InferSchema } from '@/utils/schema'
import { IUsecase } from '@/utils/usecase'

import { UserEntitySchema } from '../entity/user'
import { UserPasswordEntitySchema } from '../entity/user-password'
import { IUserRepository } from '../repository/user'

export const LoginSchema = UserEntitySchema.pick({
  email: true
}).and(UserPasswordEntitySchema.pick({ password: true }))

export class LoginUsecase implements IUsecase {
  constructor(
    private readonly userRepository: IUserRepository,
    private readonly session: ISessionAdapter
  ) {}

  @ValidateSchema(LoginSchema)
  async execute(input: LoginInput): Promise<LoginOutput> {
    const user = await this.userRepository.findOneWithRelation(
      {
        email: input.email
      },
      { password: true }
    )

    const password = ObjectUtils.reach(user, (u) => u.password.password)
    const passwordMatches = await PasswordUtils.compare(input.password, password)

    if (!user || !passwordMatches) {
      throw new ApiUnauthorizedException({ message: 'Invalid credentials', metadata: { code: 'INVALID_CREDENTIALS' } })
    }

    return this.session.start(user)
  }
}

export type LoginInput = InferSchema<typeof LoginSchema>
export type LoginOutput = { accessToken: string; refreshToken: string }
