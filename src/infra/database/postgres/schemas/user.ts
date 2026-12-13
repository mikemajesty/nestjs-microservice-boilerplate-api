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
  JoinColumn,
  JoinTable,
  ManyToMany,
  OneToOne,
  Relation,
  Repository,
  UpdateDateColumn
} from 'typeorm'

import { UserEntity } from '@/core/user/entity/user'
import { AnyFunction, IPostgresSchema } from '@/utils/types'

import { PostgresConnectionName } from '../../types'
import { RoleSchema } from './role'
import { UserPasswordSchema } from './user-password'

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
export class UserSchema extends BaseEntity implements IPostgresSchema {
  @Column({ type: 'uuid', primary: true })
  id!: string

  @Column('text')
  name!: string

  @Column('text')
  email!: string

  @OneToOne(() => UserPasswordSchema, { cascade: ['insert', 'recover', 'update', 'remove', 'soft-remove'] })
  @JoinColumn()
  password!: Relation<UserPasswordSchema>

  @ManyToMany(() => RoleSchema, { cascade: ['recover'] })
  @JoinTable({ name: 'users_roles' })
  roles!: Relation<RoleSchema[]>

  @CreateDateColumn()
  createdAt!: Date

  @UpdateDateColumn()
  updatedAt!: Date

  @DeleteDateColumn({ nullable: true })
  deletedAt!: Date

  repository(): AnyFunction | string {
    return getRepositoryToken(UserSchema, PostgresConnectionName.PRIMARY)
  }
}

export type UserPostgresModel = UserSchema & UserEntity
export type UserPostgresModelRepository = Repository<UserPostgresModel>
export const TypeOrmUserModule: DynamicModule = TypeOrmModule.forFeature(
  [UserSchema],
  PostgresConnectionName.PRIMARY
)
