/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { RoleEntitySchema, RoleNotFoundException } from '@/core/role/entity/role'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'

import { RoleEntity } from '../entity/role'
import { IRoleRepository } from '../repository/role'

export const RoleGetByIdSchema = RoleEntitySchema.pick({
  id: true
})

export type RoleGetByIdUsecaseArgs = {
  readonly repository: IRoleRepository
}

@WithErrorOperation()
export class RoleGetByIdUsecase implements IUsecase {
  private readonly args: RoleGetByIdUsecaseArgs

  constructor(args: RoleGetByIdUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(RoleGetByIdSchema)
  async execute({ id }: RoleGetByIdInput): Promise<RoleGetByIdOutput> {
    const role = await this.args.repository.findById(id)

    if (!role) {
      throw new RoleNotFoundException({ identifier: id })
    }

    return role.toData()
  }
}

export type RoleGetByIdInput = InferSchema<typeof RoleGetByIdSchema>
export type RoleGetByIdOutput = RoleEntity
