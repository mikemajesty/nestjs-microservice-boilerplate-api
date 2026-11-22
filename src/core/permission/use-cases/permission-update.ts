/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { IPermissionRepository } from '@/core/permission/repository/permission'
import { RoleEntity } from '@/core/role/entity/role'
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { ILoggerAdapter } from '@/infra/logger'
import { ValidateSchema } from '@/utils/decorators'
import { Namespaces } from '@/utils/namespaces'
import { InferSchema } from '@/utils/schema'
import { IUsecase } from '@/utils/usecase'

import {
  PermissionEntity,
  PermissionEntitySchema,
  PermissionExistsException,
  PermissionNotFoundException
} from './../entity/permission'

export const PermissionUpdateSchema = PermissionEntitySchema.pick({
  id: true
}).and(PermissionEntitySchema.pick({ name: true }).partial())

export class PermissionUpdateUsecase implements IUsecase {
  constructor(
    private readonly permissionRepository: IPermissionRepository,
    private readonly loggerService: ILoggerAdapter,
    private readonly cacheAside: ICacheAsideAdapter
  ) {}

  @ValidateSchema(PermissionUpdateSchema)
  async execute(input: PermissionUpdateInput): Promise<PermissionUpdateOutput> {
    const permission = await this.permissionRepository.findOneWithRelation({ id: input.id }, { roles: true })

    if (!permission) {
      throw new PermissionNotFoundException({ identifier: input.id })
    }

    if (input.name) {
      const permissionExists = await this.permissionRepository.existsOnUpdate(
        {
          name: input.name
        },
        input.id
      )

      if (permissionExists) {
        throw new PermissionExistsException({ identifier: input.name })
      }
    }

    permission.merge(input)

    if (input.name && permission.roles) {
      const roleCacheKeys = (permission.roles as RoleEntity[]).map((role) => Namespaces.roleById(role.id))
      await this.cacheAside.invalidateMany(roleCacheKeys)
    }

    permission.removeAllRoles()

    await this.permissionRepository.updateOne({ id: permission.id }, permission.toData())

    this.loggerService.info({ message: 'permission updated.', metadata: { permission: input } })

    return permission.toData()
  }
}

export type PermissionUpdateInput = InferSchema<typeof PermissionUpdateSchema>
export type PermissionUpdateOutput = PermissionEntity
