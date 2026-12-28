/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { IPermissionRepository } from '@/core/permission/repository/permission'
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { ValidateSchema } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { Namespaces } from '@/utils/namespaces'
import { InferSchema, Schema } from '@/utils/schema'

import { RoleEntitySchema, RoleNotFoundException } from '../entity/role'
import { IRoleRepository } from '../repository/role'

export const RoleDeletePermissionSchema = RoleEntitySchema.pick({
  id: true
}).and(Schema.object({ permissions: Schema.array(Schema.string()) }))

export type RoleDeletePermissionUsecaseArgs = {
  readonly repository: IRoleRepository
  readonly permissionRepository: IPermissionRepository
  readonly cacheAside: ICacheAsideAdapter
}

export class RoleDeletePermissionUsecase implements IUsecase {
  private readonly args: RoleDeletePermissionUsecaseArgs

  constructor(args: RoleDeletePermissionUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(RoleDeletePermissionSchema)
  async execute(input: RoleDeletePermissionInput): Promise<RoleDeletePermissionOutput> {
    const role = await this.args.repository.findOne({ id: input.id })

    if (!role) {
      throw new RoleNotFoundException({ identifier: input.id })
    }

    const permissions = await this.args.permissionRepository.findIn({ name: input.permissions })

    for (const permission of permissions) {
      role.removePermission((p) => p.name === permission.name)
    }

    await this.args.repository.create(role.toData())
    await this.args.cacheAside.invalidate(Namespaces.roleById(role.id))
  }
}

export type RoleDeletePermissionInput = InferSchema<typeof RoleDeletePermissionSchema>
export type RoleDeletePermissionOutput = void
