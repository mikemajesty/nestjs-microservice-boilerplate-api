import type { PermissionEntity } from '@/core/permission/entity/permission'
import { RoleEntity, RoleEnum } from '@/core/role/entity/role'
import { RolePostgresSchema } from '@/infra/database/postgres/schemas/role'
import type { IRepository } from '@/infra/repository'
import type { OmitProperties } from '@/utils/types'
import { UUIDUtils } from '@/utils/uuid'

import type { ITestFixture } from './adpater'
import { DatabaseFixture } from './database-fixture'

export class RoleFixture
  extends DatabaseFixture<RolePostgresSchema>
  implements OmitProperties<ITestFixture<RoleEntity>, 'override'>
{
  entity: RoleEntity[] = []

  constructor() {
    super(RolePostgresSchema)
    for (const role of Object.values(RoleEnum)) {
      this.entity.push(new RoleEntity({ id: UUIDUtils.v4(), name: role }))
    }
  }

  addPermissions(role: RoleEntity, permissions: PermissionEntity[]): void {
    permissions.forEach((permission) => role.addPermission(permission))
  }

  async up(repository: IRepository<RoleEntity>): Promise<void> {
    await this.insertIfNotExists({
      repository,
      entities: this.entity,
      where: (role) => ({ name: role.name as RoleEnum })
    })
  }

  async down(repository: IRepository<RoleEntity>): Promise<void> {
    await this.deleteAllRows(repository)
  }
}
