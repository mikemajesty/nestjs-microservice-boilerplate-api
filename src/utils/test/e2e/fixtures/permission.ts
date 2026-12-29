import type { EntityManager } from 'typeorm'

import { PermissionEntity } from '@/core/permission/entity/permission'
import type { RoleEntity } from '@/core/role/entity/role'
import type { IRoleRepository } from '@/core/role/repository/role'
import { PermissionPostgresSchema } from '@/infra/database/postgres/schemas/permission'
import type { IRepository } from '@/infra/repository'
import type { DatabaseTransaction, OmitProperties } from '@/utils/types'
import { UUIDUtils } from '@/utils/uuid'

import { TestEnd2EndUtils } from '../utils'
import type { ITestFixture } from './adpater'
import { DatabaseFixture } from './database-fixture'

export class PermissionFixture
  extends DatabaseFixture<PermissionPostgresSchema>
  implements OmitProperties<ITestFixture<PermissionEntity>, 'override'>
{
  entity: PermissionEntity[] = []

  constructor() {
    super(PermissionPostgresSchema)
    for (const permission of TestEnd2EndUtils.ALL_PERMISSIONS) {
      this.entity.push(new PermissionEntity({ id: UUIDUtils.v4(), name: permission.name }))
    }
  }

  async removeRole(permission: PermissionEntity, roles: RoleEntity[], roleRepository: IRoleRepository) {
    await roleRepository.runInTransaction(async (context: DatabaseTransaction) => {
      const ctx = context as EntityManager
      for (const r of roles) {
        await ctx.createQueryBuilder().relation(PermissionPostgresSchema, 'roles').of(permission.id).remove(r.id)
      }
    })
  }

  async up(repository: IRepository<PermissionEntity>): Promise<void> {
    await this.insertIfNotExists({
      repository,
      entities: this.entity,
      where: (permission) => ({ name: permission.name })
    })
  }

  async down(repository: IRepository<PermissionEntity>): Promise<void> {
    await this.deleteAllRows(repository)
  }
}
