/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/schema.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { getRepositoryToken } from '@nestjs/typeorm'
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
import { AnyFunction } from '@/utils/types'

import { IPostgresSchema, PostgresConnectionName } from '../../types'
import { PermissionPostgresSchema } from './permission'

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
export class RolePostgresSchema extends BaseEntity implements IPostgresSchema {
  @Column({ type: 'uuid', primary: true })
  id!: string

  @Column('text', { unique: true })
  name!: RoleEnum

  @ManyToMany(() => PermissionPostgresSchema, { eager: true, cascade: ['recover', 'update'] })
  @JoinTable({ name: 'permissions_roles' })
  permissions!: Relation<PermissionPostgresSchema[]>

  @CreateDateColumn()
  createdAt!: Date

  @UpdateDateColumn()
  updatedAt!: Date

  @DeleteDateColumn({ nullable: true })
  deletedAt!: Date

  repository(): AnyFunction | string {
    return getRepositoryToken(RolePostgresSchema, PostgresConnectionName.PRIMARY)
  }

  connectionName = PostgresConnectionName.PRIMARY
}

export type RolePostgresModel = RolePostgresSchema & RoleEntity
export type RolePostgresModelRepository = Repository<RolePostgresModel>
