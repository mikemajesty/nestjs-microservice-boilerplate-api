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

import { PermissionEntity } from '@/core/permission/entity/permission'
import { AnyFunction, IPostgresSchema } from '@/utils/types'

import { PostgresConnectionName } from '../../types'
import { RoleSchema } from './role'

@Entity({ name: 'permissions' })
@Index('idx_permissions_name_trgm', ['name'])
@Index('idx_permissions_deleted_name_created', ['deletedAt', 'name', 'createdAt'])
export class PermissionSchema extends BaseEntity implements IPostgresSchema {
  @Column({ type: 'uuid', primary: true })
  id!: string

  @Column('text', { unique: true })
  name!: string

  @ManyToMany(() => RoleSchema)
  @JoinTable({ name: 'permissions_roles' })
  roles!: Relation<RoleSchema[]>

  @CreateDateColumn()
  createdAt!: Date

  @UpdateDateColumn()
  updatedAt!: Date

  @DeleteDateColumn({ nullable: true })
  deletedAt!: Date

  repository(): AnyFunction | string {
    return getRepositoryToken(PermissionSchema, PostgresConnectionName.PRIMARY)
  }
}

export type PermissionPostgresModel = PermissionSchema & PermissionEntity
export type PermissionPostgresModelRepository = Repository<PermissionPostgresModel>
export const TypeOrmPermissionModule: DynamicModule = TypeOrmModule.forFeature(
  [PermissionSchema],
  PostgresConnectionName.PRIMARY
)
