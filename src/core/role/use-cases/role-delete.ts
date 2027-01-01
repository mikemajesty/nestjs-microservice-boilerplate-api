/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { IRoleRepository } from '@/core/role/repository/role'
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { Namespaces } from '@/utils/namespaces'
import { InferSchema } from '@/utils/schema'

import { RoleEntity, RoleEntitySchema, RoleNotFoundException } from '../entity/role'

export const RoleDeleteSchema = RoleEntitySchema.pick({
  id: true
})

export type RoleDeleteUsecaseArgs = {
  readonly repository: IRoleRepository
  readonly cacheAside: ICacheAsideAdapter
}

@WithErrorOperation()
export class RoleDeleteUsecase implements IUsecase {
  private readonly args: RoleDeleteUsecaseArgs

  constructor(args: RoleDeleteUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(RoleDeleteSchema)
  async execute({ id }: RoleDeleteInput): Promise<RoleDeleteOutput> {
    const role = await this.args.repository.findById(id)

    if (!role) {
      throw new RoleNotFoundException({ identifier: id })
    }

    role.hasAssociation()

    role.deactivate()

    await this.args.repository.create(role.toData())
    await this.args.cacheAside.invalidate(Namespaces.roleById(id))

    return role.toData()
  }
}

export type RoleDeleteInput = InferSchema<typeof RoleDeleteSchema>
export type RoleDeleteOutput = RoleEntity
