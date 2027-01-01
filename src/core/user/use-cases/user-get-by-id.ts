/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'

import { UserEntity, UserEntitySchema, UserNotFoundException } from '../entity/user'
import { IUserRepository } from '../repository/user'

export const UserGetByIdSchema = UserEntitySchema.pick({
  id: true
})

export type UserGetByIdUsecaseArgs = {
  readonly repository: IUserRepository
}

@WithErrorOperation()
export class UserGetByIdUsecase implements IUsecase {
  private readonly args: UserGetByIdUsecaseArgs

  constructor(args: UserGetByIdUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(UserGetByIdSchema)
  async execute({ id }: UserGetByIdInput): Promise<UserGetByIdOutput> {
    const user = await this.args.repository.findOne({ id })

    if (!user) {
      throw new UserNotFoundException({ identifier: id })
    }

    return user.toData()
  }
}

export type UserGetByIdInput = InferSchema<typeof UserGetByIdSchema>
export type UserGetByIdOutput = UserEntity
