/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/migration.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { RoleEntity, RoleEnum } from '@/core/role/entity/role'
import { UUIDUtils } from '@/utils/uuid'
import { MigrationInterface, QueryDeepPartialEntity, QueryRunner } from 'typeorm'
import { RoleSchema } from '../schemas/role'

export class insertRoles1727654843890 implements MigrationInterface {
  entityBackOffice = new RoleEntity({ id: UUIDUtils.v4(), name: RoleEnum.BACKOFFICE })
  entityUser = new RoleEntity({ id: UUIDUtils.v4(), name: RoleEnum.USER })

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.manager.insert(RoleSchema, this.entityBackOffice as QueryDeepPartialEntity<RoleSchema>)
    await queryRunner.manager.insert(RoleSchema, this.entityUser as QueryDeepPartialEntity<RoleSchema>)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.manager.delete(RoleSchema, { id: this.entityBackOffice.id })
    await queryRunner.manager.delete(RoleSchema, { id: this.entityUser.id })
  }
}
