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
  JoinColumn,
  JoinTable,
  ManyToMany,
  OneToOne,
  Relation,
  Repository,
  UpdateDateColumn
} from 'typeorm'

import { UserEntity } from '@/core/user/entity/user'
import { AnyFunction } from '@/utils/types'

import { IPostgresSchema, PostgresConnectionName } from '../../types'
import { RolePostgresSchema } from './role'
import { UserPasswordPostgresSchema } from './user-password'

@Entity({ name: 'users' })
@Index('uq_users_email_not_deleted', ['email'], {
  unique: true,
  where: '"deleted_at" IS NULL'
})
@Index('idx_users_email_not_deleted', ['email'], {
  where: '"deleted_at" IS NULL'
})
@Index('idx_users_email_deleted_at', ['email', 'deletedAt'])
@Index('idx_users_name_trgm', ['name'])
@Index('idx_users_name_lower', ['name'], {
  where: '"deleted_at" IS NULL'
})
@Index('idx_users_deleted_name_created', ['deletedAt', 'name', 'createdAt'])
@Index('idx_users_deleted_created_id', ['deletedAt', 'createdAt', 'id'])
@Index('idx_users_active_all', ['id', 'name', 'email', 'createdAt'], {
  where: '"deleted_at" IS NULL'
})
export class UserPostgresSchema extends BaseEntity implements IPostgresSchema {
  @Column({ type: 'uuid', primary: true })
  id!: string

  @Column('text')
  name!: string

  @Column('text')
  email!: string

  @OneToOne(() => UserPasswordPostgresSchema, { cascade: ['insert', 'recover', 'update', 'remove', 'soft-remove'] })
  @JoinColumn()
  password!: Relation<UserPasswordPostgresSchema>

  @ManyToMany(() => RolePostgresSchema, { cascade: ['recover'] })
  @JoinTable({ name: 'users_roles' })
  roles!: Relation<RolePostgresSchema[]>

  @CreateDateColumn()
  createdAt!: Date

  @UpdateDateColumn()
  updatedAt!: Date

  @DeleteDateColumn({ nullable: true })
  deletedAt!: Date

  repository(): AnyFunction | string {
    return getRepositoryToken(UserPostgresSchema, PostgresConnectionName.PRIMARY)
  }

  connectionName = PostgresConnectionName.PRIMARY
}

export type UserPostgresModel = UserPostgresSchema & UserEntity
export type UserPostgresModelRepository = Repository<UserPostgresModel>
