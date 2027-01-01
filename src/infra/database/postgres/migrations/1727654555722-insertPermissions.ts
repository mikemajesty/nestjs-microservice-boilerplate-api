/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/migration.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { PermissionEntity } from '@/core/permission/entity/permission'
import { UUIDUtils } from '@/utils/uuid'
import { MigrationInterface, QueryDeepPartialEntity, QueryRunner } from 'typeorm'
import { PermissionPostgresSchema } from '../schemas/permission'

export const userPermissions = [
  'cat:create',
  'cat:update',
  'cat:getbyid',
  'cat:list',
  'cat:delete',
  'user:logout',
  'user:create',
  'user:update',
  'user:list',
  'user:getbyid',
  'user:changepassword',
  'user:delete'
]
export const backofficePermissions = [
  'permission:create',
  'permission:update',
  'permission:getbyid',
  'permission:list',
  'permission:delete',
  'permission:routes-view',
  'role:create',
  `health:metrics`,
  'role:update',
  'role:getbyid',
  'role:list',
  'role:delete',
  'role:addpermission',
  'role:deletepermission'
]

export class insertPermissions1727654555722 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const permission of userPermissions.concat(backofficePermissions)) {
      const entity = new PermissionEntity({ id: UUIDUtils.v4(), name: permission })
      await queryRunner.manager.insert(
        PermissionPostgresSchema,
        entity as QueryDeepPartialEntity<PermissionPostgresSchema>
      )
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.manager.remove(PermissionPostgresSchema)
  }
}
