/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ILoggerAdapter } from '@/infra/logger'
import { CreatedModel } from '@/infra/repository'
import { ValidateSchema } from '@/utils/decorators'
import { IDGeneratorUtils } from '@/utils/id-generator'
import { InferSchema } from '@/utils/schema'
import { IUsecase } from '@/utils/usecase'

import { IRoleRepository } from '../repository/role'
import { RoleEntity, RoleEntitySchema, RoleExistsException } from './../entity/role'

export const RoleCreateSchema = RoleEntitySchema.pick({
  name: true
}).strict()

export class RoleCreateUsecase implements IUsecase {
  constructor(
    private readonly roleRepository: IRoleRepository,
    private readonly loggerService: ILoggerAdapter
  ) {}

  @ValidateSchema(RoleCreateSchema)
  async execute(input: RoleCreateInput): Promise<RoleCreateOutput> {
    const entity = new RoleEntity({ id: IDGeneratorUtils.uuid(), ...input })

    const roleExists = await this.roleRepository.findOne({ name: entity.name })

    if (roleExists) {
      throw new RoleExistsException({ identifier: entity.name })
    }

    const role = await this.roleRepository.create(entity.toData())

    this.loggerService.info({ message: 'role created.', metadata: { role } })

    return role
  }
}

export type RoleCreateInput = InferSchema<typeof RoleCreateSchema>
export type RoleCreateOutput = CreatedModel
