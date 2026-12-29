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

import { PermissionEntity } from '@/core/permission/entity/permission'
import { AnyFunction } from '@/utils/types'

import { IPostgresSchema, PostgresConnectionName } from '../../types'
import { RolePostgresSchema } from './role'

@Entity({ name: 'permissions' })
@Index('idx_permissions_name_trgm', ['name'])
@Index('idx_permissions_deleted_name_created', ['deletedAt', 'name', 'createdAt'])
export class PermissionPostgresSchema extends BaseEntity implements IPostgresSchema {
  @Column({ type: 'uuid', primary: true })
  id!: string

  @Column('text', { unique: true })
  name!: string

  @ManyToMany(() => RolePostgresSchema)
  @JoinTable({ name: 'permissions_roles' })
  roles!: Relation<RolePostgresSchema[]>

  @CreateDateColumn()
  createdAt!: Date

  @UpdateDateColumn()
  updatedAt!: Date

  @DeleteDateColumn({ nullable: true })
  deletedAt!: Date

  repository(): AnyFunction | string {
    return getRepositoryToken(PermissionPostgresSchema, PostgresConnectionName.PRIMARY)
  }

  connectionName = PostgresConnectionName.PRIMARY
}

export type PermissionPostgresModel = PermissionPostgresSchema & PermissionEntity
export type PermissionPostgresModelRepository = Repository<PermissionPostgresModel>
