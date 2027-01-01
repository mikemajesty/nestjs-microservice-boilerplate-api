/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { RoleEntity, RoleEnum, RoleNotFoundException } from '@/core/role/entity/role'
import { IRoleRepository } from '@/core/role/repository/role'
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { ILoggerAdapter } from '@/infra/logger'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { Namespaces } from '@/utils/namespaces'
import { InferSchema, Schema } from '@/utils/schema'

import { UserEntity, UserEntitySchema, UserExistsException, UserNotFoundException } from '../entity/user'
import { IUserRepository } from '../repository/user'

export const UserUpdateSchema = UserEntitySchema.pick({ name: true, email: true })
  .partial()
  .and(Schema.object({ roles: Schema.array(Schema.enum(RoleEnum)).optional() }))

export const UserUpdateParamsSchema = UserEntitySchema.pick({
  id: true
})

export type UserUpdateUsecaseArgs = {
  readonly repository: IUserRepository
  readonly logger: ILoggerAdapter
  readonly roleRepository: IRoleRepository
  readonly cacheAside: ICacheAsideAdapter
}

@WithErrorOperation()
export class UserUpdateUsecase implements IUsecase {
  private readonly args: UserUpdateUsecaseArgs

  constructor(args: UserUpdateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(UserUpdateSchema, UserUpdateParamsSchema)
  async execute(input: UserUpdateInput, params: UserUpdateParamsInput): Promise<UserUpdateOutput> {
    const user = await this.args.repository.findOneWithRelation({ id: params.id }, { roles: true })

    if (!user) {
      throw new UserNotFoundException({ identifier: params.id })
    }

    const roles = await this.getRoles(input, user.roles)

    await this.verifyEmailChanged(input, user)

    user.merge({ ...input, roles })

    await this.args.repository.create(user.toData())
    await this.args.cacheAside.invalidate(Namespaces.userById(user.id))

    this.args.logger.info({ message: 'user updated.', metadata: { user: input } })

    const updated = await this.args.repository.findOne({ id: user.id })

    return updated!.toData()
  }

  private async verifyEmailChanged(input: UserUpdateInput, user: UserEntity) {
    if (input.email && input.email !== user.email) {
      const userExists = await this.args.repository.existsOnUpdate({ email: input.email }, user.id)

      if (userExists) {
        throw new UserExistsException({ identifier: input.email })
      }
    }
  }

  private async getRoles(input: UserUpdateInput, currentRoles: RoleEntity[]): Promise<RoleEntity[]> {
    if (input.roles) {
      const roles = await this.args.roleRepository.findIn({ name: input.roles })

      if (roles.length < input.roles.length) {
        throw new RoleNotFoundException({
          input: input.roles,
          found: roles.map((role) => role.name)
        })
      }

      return roles
    }

    return currentRoles
  }
}

export type UserUpdateInput = InferSchema<typeof UserUpdateSchema>
export type UserUpdateParamsInput = InferSchema<typeof UserUpdateParamsSchema>

export type UserUpdateOutput = UserEntity
