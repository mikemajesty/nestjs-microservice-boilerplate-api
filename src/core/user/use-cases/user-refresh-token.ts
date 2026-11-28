/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { RoleNotFoundException } from '@/core/role/entity/role'
import { ISessionAdapter } from '@/libs/session'
import { ValidateSchema } from '@/utils/decorators'
import { InferSchema, Schema } from '@/utils/schema'
import { IUsecase } from '@/utils/usecase'

import { UserEntity, UserNotFoundException } from '../entity/user'
import { IUserRepository } from '../repository/user'

export const RefreshTokenSchema = Schema.object({ refreshToken: Schema.string().trim().min(1) })

export class RefreshTokenUsecase implements IUsecase {
  constructor(
    private readonly userRepository: IUserRepository,
    private readonly sessionService: ISessionAdapter
  ) {}

  @ValidateSchema(RefreshTokenSchema)
  async execute(input: RefreshTokenInput): Promise<RefreshTokenOutput> {
    return this.sessionService.rotate({ refreshToken: input.refreshToken, loadUser: (userId) => this.loadUser(userId) })
  }

  private async loadUser(userId: string): Promise<UserEntity> {
    const user = await this.userRepository.findOneWithRelation({ id: userId }, { roles: true })

    if (!user) {
      throw new UserNotFoundException({ identifier: userId })
    }

    if (!user.roles.length) {
      throw new RoleNotFoundException()
    }

    return user
  }
}

export type RefreshTokenInput = InferSchema<typeof RefreshTokenSchema>
export type RefreshTokenOutput = { accessToken: string; refreshToken: string }
