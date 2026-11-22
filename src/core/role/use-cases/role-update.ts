/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { IRoleRepository } from '@/core/role/repository/role'
import { ILoggerAdapter } from '@/infra/logger'
import { ValidateSchema } from '@/utils/decorators'
import { InferSchema } from '@/utils/schema'
import { IUsecase } from '@/utils/usecase'

import { RoleEntity, RoleEntitySchema, RoleExistsException, RoleNotFoundException } from './../entity/role'

export const RoleUpdateSchema = RoleEntitySchema.pick({
  id: true
}).and(RoleEntitySchema.pick({ name: true }).partial())

export class RoleUpdateUsecase implements IUsecase {
  constructor(
    private readonly roleRepository: IRoleRepository,
    private readonly loggerService: ILoggerAdapter
  ) {}

  @ValidateSchema(RoleUpdateSchema)
  async execute(input: RoleUpdateInput): Promise<RoleUpdateOutput> {
    const role = await this.roleRepository.findById(input.id)

    if (!role) {
      throw new RoleNotFoundException({ identifier: input.id })
    }

    const roleExists = await this.roleRepository.existsOnUpdate({ name: input.name }, input.id)

    if (roleExists) {
      throw new RoleExistsException({ identifier: input.name })
    }

    role.merge(input)

    await this.roleRepository.create(role.toData())

    this.loggerService.info({ message: 'role updated.', metadata: { roles: input } })

    const updated = await this.roleRepository.findById(role.id)

    return updated!.toData()
  }
}

export type RoleUpdateInput = InferSchema<typeof RoleUpdateSchema>
export type RoleUpdateOutput = RoleEntity
