/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { PermissionEntity, PermissionEntitySchema } from '@/core/permission/entity/permission'
import { IPermissionRepository } from '@/core/permission/repository/permission'
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { Namespaces } from '@/utils/namespaces'
import { InferSchema, Schema } from '@/utils/schema'
import { UUIDUtils } from '@/utils/uuid'

import { RoleEntitySchema, RoleNotFoundException } from '../entity/role'
import { IRoleRepository } from '../repository/role'

export const RoleAddPermissionSchema = Schema.object({ permissions: Schema.array(PermissionEntitySchema.shape.name) })

export const RoleAddPermissionParamsSchema = RoleEntitySchema.pick({
  id: true
})
export type RoleAddPermissionUsecaseArgs = {
  readonly repository: IRoleRepository
  readonly permissionRepository: IPermissionRepository
  readonly cacheAside: ICacheAsideAdapter
}

@WithErrorOperation()
export class RoleAddPermissionUsecase implements IUsecase {
  private readonly args: RoleAddPermissionUsecaseArgs

  constructor(args: RoleAddPermissionUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(RoleAddPermissionSchema, RoleAddPermissionParamsSchema)
  async execute(input: RoleAddPermissionInput, params: RoleAddPermissionParamsInput): Promise<RoleAddPermissionOutput> {
    const role = await this.args.repository.findOne({ id: params.id })

    if (!role) {
      throw new RoleNotFoundException({ identifier: params.id })
    }

    const permissions = await this.args.permissionRepository.findIn({ name: input.permissions })

    for (const permissionName of input.permissions) {
      const existingPermission = permissions.find((p) => p.exists(permissionName))

      const permission =
        existingPermission ??
        new PermissionEntity({
          id: UUIDUtils.v4(),
          name: permissionName
        })

      role.addPermission(permission)
    }

    await this.args.repository.create(role.toData())
    await this.args.cacheAside.invalidate(Namespaces.roleById(role.id))
  }
}

export type RoleAddPermissionInput = InferSchema<typeof RoleAddPermissionSchema>
export type RoleAddPermissionParamsInput = InferSchema<typeof RoleAddPermissionParamsSchema>

export type RoleAddPermissionOutput = void
