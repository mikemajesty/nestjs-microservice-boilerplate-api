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
  Repository,
  UpdateDateColumn
} from 'typeorm'

import { UserPasswordEntity } from '@/core/user/entity/user-password'
import { AnyFunction, IPostgresSchema } from '@/utils/types'

import { PostgresConnectionName } from '../../types'

@Entity({ name: 'users_password' })
@Index('idx_users_password_not_deleted', ['id'], {
  where: '"deleted_at" IS NULL'
})
export class UserPasswordSchema extends BaseEntity implements IPostgresSchema {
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
    return getRepositoryToken(UserPasswordSchema, PostgresConnectionName.PRIMARY)
  }
}

export type UserPasswordPostgresModel = UserPasswordSchema & UserPasswordEntity
export type UserPasswordPostgresModelRepository = Repository<UserPasswordPostgresModel>
export const TypeOrmUserPasswordModule: DynamicModule = TypeOrmModule.forFeature(
  [UserPasswordSchema],
  PostgresConnectionName.PRIMARY
)
