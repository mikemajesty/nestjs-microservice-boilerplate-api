/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { Namespaces } from '@/utils/namespaces'
import { ApiTracingInput } from '@/utils/request'
import { InferSchema } from '@/utils/schema'

import { UserEntity, UserEntitySchema, UserNotFoundException } from '../entity/user'
import { IUserRepository } from '../repository/user'

export const UserDeleteSchema = UserEntitySchema.pick({
  id: true
})

export type UserDeleteUsecaseArgs = {
  readonly repository: IUserRepository
  readonly cacheAside: ICacheAsideAdapter
}

@WithErrorOperation()
export class UserDeleteUsecase implements IUsecase {
  private readonly args: UserDeleteUsecaseArgs

  constructor(args: UserDeleteUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(UserDeleteSchema)
  async execute({ id }: UserDeleteInput, { tracing, user: userData }: ApiTracingInput): Promise<UserDeleteOutput> {
    const user = await this.args.repository.findOneWithRelation({ id }, { password: true })

    if (!user) {
      throw new UserNotFoundException({ identifier: id })
    }

    user.deactivate()

    await this.args.repository.softRemove({ id: user.id })
    await this.args.cacheAside.invalidate(Namespaces.userById(user.id))

    tracing.addEvent('user-deleted', { action: 'deleted', by: userData.id, entity: user.id })

    return user.toData()
  }
}

export type UserDeleteInput = InferSchema<typeof UserDeleteSchema>
export type UserDeleteOutput = UserEntity
