/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { PermissionEntitySchema, PermissionNotFoundException } from '@/core/permission/entity/permission'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'

import { PermissionEntity } from '../entity/permission'
import { IPermissionRepository } from '../repository/permission'

export const PermissionGetByIdSchema = PermissionEntitySchema.pick({
  id: true
})

export type PermissionGetByIdUsecaseArgs = {
  readonly repository: IPermissionRepository
}

@WithErrorOperation()
export class PermissionGetByIdUsecase implements IUsecase {
  private readonly args: PermissionGetByIdUsecaseArgs

  constructor(args: PermissionGetByIdUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(PermissionGetByIdSchema)
  async execute({ id }: PermissionGetByIdInput): Promise<PermissionGetByIdOutput> {
    const permission = await this.args.repository.findById(id)

    if (!permission) {
      throw new PermissionNotFoundException({ identifier: id })
    }

    return permission.toData()
  }
}

export type PermissionGetByIdInput = InferSchema<typeof PermissionGetByIdSchema>
export type PermissionGetByIdOutput = PermissionEntity
