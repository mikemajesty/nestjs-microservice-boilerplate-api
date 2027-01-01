/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { IPermissionRepository } from '@/core/permission/repository/permission'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'

import { PermissionEntity, PermissionEntitySchema, PermissionNotFoundException } from '../entity/permission'

export const PermissionDeleteSchema = PermissionEntitySchema.pick({
  id: true
})

export type PermissionDeleteUsecaseArgs = {
  readonly repository: IPermissionRepository
}

@WithErrorOperation()
export class PermissionDeleteUsecase implements IUsecase {
  private readonly args: PermissionDeleteUsecaseArgs

  constructor(args: PermissionDeleteUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(PermissionDeleteSchema)
  async execute({ id }: PermissionDeleteInput): Promise<PermissionDeleteOutput> {
    const permission = await this.args.repository.findOneWithRelation({ id }, { roles: true })

    if (!permission) {
      throw new PermissionNotFoundException({ identifier: id })
    }

    permission.hasAssociation()

    permission.deactivate()

    await this.args.repository.create(permission.toData())

    return permission.toData()
  }
}

export type PermissionDeleteInput = InferSchema<typeof PermissionDeleteSchema>
export type PermissionDeleteOutput = PermissionEntity
