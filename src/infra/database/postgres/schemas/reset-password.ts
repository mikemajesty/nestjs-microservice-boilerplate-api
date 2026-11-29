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
  UpdateDateColumn
} from 'typeorm'

import { AnyFunction, IPostgresSchema } from '@/utils/types'

import { PostgresConnectionName } from '../../enum'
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
    return getRepositoryToken(ResetPasswordSchema, PostgresConnectionName.POSTGRES)
  }
}
