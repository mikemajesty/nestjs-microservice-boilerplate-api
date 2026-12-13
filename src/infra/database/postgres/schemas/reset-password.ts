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
  JoinColumn,
  ManyToOne,
  Relation,
  Repository,
  UpdateDateColumn
} from 'typeorm'

import { ResetPasswordEntity } from '@/core/reset-password/entity/reset-password'
import { AnyFunction, IPostgresSchema } from '@/utils/types'

import { PostgresConnectionName } from '../../types'
import { UserSchema } from './user'

@Entity({ name: 'reset_password' })
export class ResetPasswordSchema extends BaseEntity implements IPostgresSchema {
  @Column({ type: 'uuid', primary: true })
  id!: string

  @Column('text')
  token!: string

  @ManyToOne(() => UserSchema, { cascade: ['insert', 'remove', 'update', 'soft-remove'], eager: true })
  @JoinColumn()
  user!: Relation<UserSchema>

  @CreateDateColumn()
  createdAt!: Date

  @UpdateDateColumn()
  updatedAt!: Date

  @DeleteDateColumn({ nullable: true })
  deletedAt!: Date

  repository(): AnyFunction | string {
    return getRepositoryToken(ResetPasswordSchema, PostgresConnectionName.PRIMARY)
  }
}

export type ResetPasswordPostgresModel = ResetPasswordSchema & ResetPasswordEntity
export type ResetPasswordPostgresModelRepository = Repository<ResetPasswordPostgresModel>
export const TypeOrmResetPasswordModule: DynamicModule = TypeOrmModule.forFeature(
  [ResetPasswordSchema],
  PostgresConnectionName.PRIMARY
)
