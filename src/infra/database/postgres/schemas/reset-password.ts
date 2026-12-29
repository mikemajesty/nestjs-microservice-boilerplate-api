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
  JoinColumn,
  ManyToOne,
  Relation,
  Repository,
  UpdateDateColumn
} from 'typeorm'

import { ResetPasswordEntity } from '@/core/reset-password/entity/reset-password'
import { AnyFunction } from '@/utils/types'

import { IPostgresSchema, PostgresConnectionName } from '../../types'
import { UserPostgresSchema } from './user'

@Entity({ name: 'reset_password' })
export class ResetPasswordPostgresSchema extends BaseEntity implements IPostgresSchema {
  @Column({ type: 'uuid', primary: true })
  id!: string

  @Column('text')
  token!: string

  @ManyToOne(() => UserPostgresSchema, { cascade: ['insert', 'remove', 'update', 'soft-remove'], eager: true })
  @JoinColumn()
  user!: Relation<UserPostgresSchema>

  @CreateDateColumn()
  createdAt!: Date

  @UpdateDateColumn()
  updatedAt!: Date

  @DeleteDateColumn({ nullable: true })
  deletedAt!: Date

  repository(): AnyFunction | string {
    return getRepositoryToken(ResetPasswordPostgresSchema, PostgresConnectionName.PRIMARY)
  }

  connectionName = PostgresConnectionName.PRIMARY
}

export type ResetPasswordPostgresModel = ResetPasswordPostgresSchema & ResetPasswordEntity
export type ResetPasswordPostgresModelRepository = Repository<ResetPasswordPostgresModel>
