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
  Repository,
  UpdateDateColumn
} from 'typeorm'

import { UserPasswordEntity } from '@/core/user/entity/user-password'
import { AnyFunction } from '@/utils/types'

import { IPostgresSchema, PostgresConnectionName } from '../../types'

@Entity({ name: 'users_password' })
@Index('idx_users_password_not_deleted', ['id'], {
  where: '"deleted_at" IS NULL'
})
export class UserPasswordPostgresSchema extends BaseEntity implements IPostgresSchema {
  @Column({ type: 'uuid', primary: true })
  id!: string

  @Column('text')
  password!: string

  @CreateDateColumn()
  createdAt!: Date

  @UpdateDateColumn()
  updatedAt!: Date

  @DeleteDateColumn({ nullable: true })
  deletedAt!: Date

  repository(): AnyFunction | string {
    return getRepositoryToken(UserPasswordPostgresSchema, PostgresConnectionName.PRIMARY)
  }

  connectionName = PostgresConnectionName.PRIMARY
}

export type UserPasswordPostgresModel = UserPasswordPostgresSchema & UserPasswordEntity
export type UserPasswordPostgresModelRepository = Repository<UserPasswordPostgresModel>
