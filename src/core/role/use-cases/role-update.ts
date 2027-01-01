/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { IRoleRepository } from '@/core/role/repository/role'
import { ILoggerAdapter } from '@/infra/logger'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'

import { RoleEntity, RoleEntitySchema, RoleExistsException, RoleNotFoundException } from './../entity/role'

export const RoleUpdateSchema = RoleEntitySchema.pick({ name: true }).partial()

export const RoleUpdateParamsSchema = RoleEntitySchema.pick({
  id: true
}).required()

export type RoleUpdateUsecaseArgs = {
  readonly repository: IRoleRepository
  readonly logger: ILoggerAdapter
}

@WithErrorOperation()
export class RoleUpdateUsecase implements IUsecase {
  private readonly args: RoleUpdateUsecaseArgs

  constructor(args: RoleUpdateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(RoleUpdateSchema, RoleUpdateParamsSchema)
  async execute(input: RoleUpdateInput, params: RoleUpdateParamsInput): Promise<RoleUpdateOutput> {
    const role = await this.args.repository.findById(params.id)

    if (!role) {
      throw new RoleNotFoundException({ identifier: params.id })
    }

    const roleExists = await this.args.repository.existsOnUpdate({ name: input.name }, params.id)

    if (roleExists) {
      throw new RoleExistsException({ identifier: input.name })
    }

    role.merge(input)

    await this.args.repository.create(role.toData())

    this.args.logger.info({ message: 'role updated.', metadata: { roles: input } })

    const updated = await this.args.repository.findById(role.id)

    return updated!.toData()
  }
}

export type RoleUpdateInput = InferSchema<typeof RoleUpdateSchema>
export type RoleUpdateParamsInput = InferSchema<typeof RoleUpdateParamsSchema>

export type RoleUpdateOutput = RoleEntity
