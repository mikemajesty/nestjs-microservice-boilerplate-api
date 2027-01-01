/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { RoleNotFoundException } from '@/core/role/entity/role'
import { ISessionAdapter, SessionUserInput } from '@/libs/session'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema, Schema } from '@/utils/schema'

import { UserNotFoundException } from '../entity/user'
import { IUserRepository } from '../repository/user'

export const RefreshTokenSchema = Schema.object({ refreshToken: Schema.string().trim().min(1) })

export type RefreshTokenUsecaseArgs = {
  readonly repository: IUserRepository
  readonly session: ISessionAdapter
}
@WithErrorOperation()
export class RefreshTokenUsecase implements IUsecase {
  private readonly args: RefreshTokenUsecaseArgs

  constructor(args: RefreshTokenUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(RefreshTokenSchema)
  async execute(input: RefreshTokenInput): Promise<RefreshTokenOutput> {
    return this.args.session.rotate({ refreshToken: input.refreshToken, loadUser: (userId) => this.loadUser(userId) })
  }

  private async loadUser(userId: string): Promise<SessionUserInput> {
    const user = await this.args.repository.findOneWithRelation({ id: userId }, { roles: true })

    if (!user) {
      throw new UserNotFoundException({ identifier: userId })
    }

    if (!user.roles.length) {
      throw new RoleNotFoundException()
    }

    return {
      email: user.email,
      id: user.id,
      name: user.name,
      roles: user.getRoleNames()
    }
  }
}

export type RefreshTokenInput = InferSchema<typeof RefreshTokenSchema>
export type RefreshTokenOutput = { accessToken: string; refreshToken: string }
