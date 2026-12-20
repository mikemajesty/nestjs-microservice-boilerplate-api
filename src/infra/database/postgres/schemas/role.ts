/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/schema.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { DynamicModule } from '@nestjs/common'
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm'
import {
  BaseEntity,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinTable,
  ManyToMany,
  Relation,
  Repository,
  UpdateDateColumn
} from 'typeorm'

import { RoleEntity, RoleEnum } from '@/core/role/entity/role'
import { AnyFunction, IPostgresSchema } from '@/utils/types'

import { PostgresConnectionName } from '../../types'
import { PermissionSchema } from './permission'

@Entity({ name: 'roles' })
@Index('idx_roles_name_trgm', ['name'])
@Index('idx_roles_name_lower', ['name'], {
  unique: true,
  where: '"deleted_at" IS NULL'
})
@Index('idx_roles_deleted_name_created', ['deletedAt', 'name', 'createdAt'])
@Index('idx_roles_deleted_created_id', ['deletedAt', 'createdAt', 'id'])
@Index('idx_roles_active_name', ['name', 'id', 'createdAt'], {
  where: '"deleted_at" IS NULL'
})
export class RoleSchema extends BaseEntity implements IPostgresSchema {
  @Column({ type: 'uuid', primary: true })
  id!: string

  @Column('text', { unique: true })
  name!: RoleEnum

  @ManyToMany(() => PermissionSchema, { eager: true, cascade: ['recover', 'update'] })
  @JoinTable({ name: 'permissions_roles' })
  permissions!: Relation<PermissionSchema[]>

  @CreateDateColumn()
  createdAt!: Date

  @UpdateDateColumn()
  updatedAt!: Date

  @DeleteDateColumn({ nullable: true })
  deletedAt!: Date

  repository(): AnyFunction | string {
    return getRepositoryToken(RoleSchema, PostgresConnectionName.PRIMARY)
  }
}

export type RolePostgresModel = RoleSchema & RoleEntity
export type RolePostgresModelRepository = Repository<RolePostgresModel>
export const TypeOrmRoleModule: DynamicModule = TypeOrmModule.forFeature([RoleSchema], PostgresConnectionName.PRIMARY)
