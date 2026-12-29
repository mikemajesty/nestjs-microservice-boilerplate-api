/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/migration.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { RoleEntity, RoleEnum } from '@/core/role/entity/role'
import { UserEntity } from '@/core/user/entity/user'
import { UserPasswordEntity } from '@/core/user/entity/user-password'
import { ObjectUtils } from '@/utils/object'
import { UUIDUtils } from '@/utils/uuid'
import { MigrationInterface, QueryDeepPartialEntity, QueryRunner } from 'typeorm'
import { PermissionPostgresSchema } from '../schemas/permission'
import { RolePostgresSchema } from '../schemas/role'
import { UserPostgresSchema } from '../schemas/user'
import { UserPasswordPostgresSchema } from '../schemas/user-password'
import { userPermissions } from './1727654555722-insertPermissions'

// bcrypt hash (cost 12) of the seed password "admin".
const ADMIN_PASSWORD_HASH = '$2b$12$qubqo1HK6pMFU5B.7kEJUOtdr/85Mw5q0LuU/on6nydgbykL8kVrm'

export class insertUser1727655177319 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    const password = new UserPasswordEntity({
      id: UUIDUtils.v4(),
      password: ADMIN_PASSWORD_HASH
    })
    await queryRunner.manager.insert(
      UserPasswordPostgresSchema,
      password as QueryDeepPartialEntity<UserPasswordPostgresSchema>
    )

    const roles = await queryRunner.manager.find<RoleEntity>(RolePostgresSchema)

    const entity = new UserEntity({
      id: UUIDUtils.v4(),
      email: 'admin@admin.com',
      name: 'Admin',
      roles: roles.map((r) => new RoleEntity(r))
    })
    entity.set(`password`, password)
    await queryRunner.manager.insert(UserPostgresSchema, entity as QueryDeepPartialEntity<UserPostgresSchema>)

    for (const role of roles) {
      await queryRunner.query(`INSERT INTO users_roles (users_id, roles_id) VALUES('${entity.id}', '${role.id}');`)
    }

    const permissions = await queryRunner.manager.find(PermissionPostgresSchema)

    const userRole = roles.find((r) => r.name === RoleEnum.USER)
    const backOfficeRole = roles.find((r) => r.name === RoleEnum.BACKOFFICE)

    for (const userPermission of userPermissions) {
      const permission = permissions.find((p) => p.name === userPermission)
      const id = ObjectUtils.reach(userRole, (r) => r.id)
      await queryRunner.query(
        `INSERT INTO permissions_roles (roles_id, permissions_id) VALUES ('${id}', '${ObjectUtils.reach(permission, (p) => p.id)}');`
      )
    }

    for (const permission of permissions) {
      await queryRunner.query(
        `INSERT INTO permissions_roles (roles_id, permissions_id) VALUES ('${ObjectUtils.reach(backOfficeRole, (r) => r.id)}', '${ObjectUtils.reach(permission, (p) => p.id)}');`
      )
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.manager.delete(UserPasswordPostgresSchema, {
      password: ADMIN_PASSWORD_HASH
    })
    await queryRunner.manager.delete(UserPostgresSchema, { email: 'admin@admin.com' })
    await queryRunner.query(`Delete from permissions_roles`)
  }
}
