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
  UpdateDateColumn
} from 'typeorm'

import { AnyFunction, IPostgresSchema } from '@/utils/types'

import { PostgresConnectionName } from '../../enum'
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
    return getRepositoryToken(PermissionSchema, PostgresConnectionName.POSTGRES)
  }
}
