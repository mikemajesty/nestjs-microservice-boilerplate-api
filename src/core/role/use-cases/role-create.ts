/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ILoggerAdapter } from '@/infra/logger'
import { CreatedModel } from '@/infra/repository'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'
import { UUIDUtils } from '@/utils/uuid'

import { IRoleRepository } from '../repository/role'
import { RoleEntity, RoleEntitySchema, RoleExistsException } from './../entity/role'

export const RoleCreateSchema = RoleEntitySchema.pick({
  name: true
}).strict()

export type RoleCreateUsecaseArgs = {
  readonly repository: IRoleRepository
  readonly logger: ILoggerAdapter
}

@WithErrorOperation()
export class RoleCreateUsecase implements IUsecase {
  private readonly args: RoleCreateUsecaseArgs

  constructor(args: RoleCreateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(RoleCreateSchema)
  async execute(input: RoleCreateInput): Promise<RoleCreateOutput> {
    const entity = new RoleEntity({ id: UUIDUtils.v4(), ...input })

    const roleExists = await this.args.repository.findOne({ name: entity.name })

    if (roleExists) {
      throw new RoleExistsException({ identifier: entity.name })
    }

    const role = await this.args.repository.create(entity.toData())

    this.args.logger.info({ message: 'role created.', metadata: { role } })

    return role
  }
}

export type RoleCreateInput = InferSchema<typeof RoleCreateSchema>
export type RoleCreateOutput = CreatedModel
