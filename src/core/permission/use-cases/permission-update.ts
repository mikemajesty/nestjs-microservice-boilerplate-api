/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { IPermissionRepository } from '@/core/permission/repository/permission'
import { RoleEntity } from '@/core/role/entity/role'
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { ILoggerAdapter } from '@/infra/logger'
import { ValidateSchema } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { Namespaces } from '@/utils/namespaces'
import { InferSchema } from '@/utils/schema'

import {
  PermissionEntity,
  PermissionEntitySchema,
  PermissionExistsException,
  PermissionNotFoundException
} from './../entity/permission'

export const PermissionUpdateSchema = PermissionEntitySchema.pick({
  id: true
}).and(PermissionEntitySchema.pick({ name: true }).partial())

export type PermissionUpdateUsecaseArgs = {
  readonly repository: IPermissionRepository
  readonly logger: ILoggerAdapter
  readonly cacheAside: ICacheAsideAdapter
}

export class PermissionUpdateUsecase implements IUsecase {
  private readonly args: PermissionUpdateUsecaseArgs

  constructor(args: PermissionUpdateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(PermissionUpdateSchema)
  async execute(input: PermissionUpdateInput): Promise<PermissionUpdateOutput> {
    const permission = await this.args.repository.findOneWithRelation({ id: input.id }, { roles: true })

    if (!permission) {
      throw new PermissionNotFoundException({ identifier: input.id })
    }

    if (input.name) {
      const permissionExists = await this.args.repository.existsOnUpdate(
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
      await this.args.cacheAside.invalidateMany(roleCacheKeys)
    }

    permission.removeAllRoles()

    await this.args.repository.updateOne({ id: permission.id }, permission.toData())

    this.args.logger.info({ message: 'permission updated.', metadata: { permission: input } })

    return permission.toData()
  }
}

export type PermissionUpdateInput = InferSchema<typeof PermissionUpdateSchema>
export type PermissionUpdateOutput = PermissionEntity
