/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { IPermissionRepository } from '@/core/permission/repository/permission'
import { ValidateSchema } from '@/utils/decorators'
import { InferSchema } from '@/utils/schema'
import { IUsecase } from '@/utils/usecase'

import { PermissionEntity, PermissionEntitySchema, PermissionNotFoundException } from '../entity/permission'

export const PermissionDeleteSchema = PermissionEntitySchema.pick({
  id: true
})

export class PermissionDeleteUsecase implements IUsecase {
  constructor(private readonly permissionRepository: IPermissionRepository) {}

  @ValidateSchema(PermissionDeleteSchema)
  async execute({ id }: PermissionDeleteInput): Promise<PermissionDeleteOutput> {
    const permission = await this.permissionRepository.findOneWithRelation({ id }, { roles: true })

    if (!permission) {
      throw new PermissionNotFoundException({ identifier: id })
    }

    permission.hasAssociation()

    permission.deactivate()

    await this.permissionRepository.create(permission.toData())

    return permission.toData()
  }
}

export type PermissionDeleteInput = InferSchema<typeof PermissionDeleteSchema>
export type PermissionDeleteOutput = PermissionEntity
