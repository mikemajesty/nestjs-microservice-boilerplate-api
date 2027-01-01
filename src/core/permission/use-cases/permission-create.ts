/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ILoggerAdapter } from '@/infra/logger'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'
import { UUIDUtils } from '@/utils/uuid'

import { IPermissionRepository } from '../repository/permission'
import { PermissionEntity, PermissionEntitySchema, PermissionExistsException } from './../entity/permission'

export const PermissionCreateSchema = PermissionEntitySchema.pick({
  name: true
})

export type PermissionCreateUsecaseArgs = {
  readonly repository: IPermissionRepository
  readonly logger: ILoggerAdapter
}

@WithErrorOperation()
export class PermissionCreateUsecase implements IUsecase {
  private readonly args: PermissionCreateUsecaseArgs

  constructor(args: PermissionCreateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(PermissionCreateSchema)
  async execute(input: PermissionCreateInput): Promise<PermissionCreateOutput> {
    const permission = await this.args.repository.findOne({ name: input.name })

    if (permission) {
      throw new PermissionExistsException({ identifier: input.name })
    }

    const entity = new PermissionEntity({ id: UUIDUtils.v4(), ...input })

    await this.args.repository.create(entity.toData())

    this.args.logger.info({ message: 'permission created.', metadata: { permission } })

    return entity.toData()
  }
}

export type PermissionCreateInput = InferSchema<typeof PermissionCreateSchema>
export type PermissionCreateOutput = PermissionEntity
