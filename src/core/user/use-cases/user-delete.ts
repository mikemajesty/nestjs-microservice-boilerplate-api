/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { ValidateSchema } from '@/utils/decorators'
import { Namespaces } from '@/utils/namespaces'
import { ApiTracingInput } from '@/utils/request'
import { InferSchema } from '@/utils/schema'
import { IUsecase } from '@/utils/usecase'

import { UserEntity, UserEntitySchema, UserNotFoundException } from '../entity/user'
import { IUserRepository } from '../repository/user'

export const UserDeleteSchema = UserEntitySchema.pick({
  id: true
})

export class UserDeleteUsecase implements IUsecase {
  constructor(
    private readonly userRepository: IUserRepository,
    private readonly cacheAsideService: ICacheAsideAdapter
  ) {}

  @ValidateSchema(UserDeleteSchema)
  async execute({ id }: UserDeleteInput, { tracing, user: userData }: ApiTracingInput): Promise<UserDeleteOutput> {
    const user = await this.userRepository.findOneWithRelation({ id }, { password: true })

    if (!user) {
      throw new UserNotFoundException({ identifier: id })
    }

    user.deactivate()

    await this.userRepository.softRemove({ id: user.id })
    await this.cacheAsideService.invalidate(Namespaces.userById(user.id))

    tracing.logEvent('user-deleted', { action: 'deleted', by: userData.id, entity: user.id })

    return user.toData()
  }
}

export type UserDeleteInput = InferSchema<typeof UserDeleteSchema>
export type UserDeleteOutput = UserEntity
