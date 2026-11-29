import { getRepositoryToken } from '@nestjs/typeorm'
import { BaseEntity, Column, CreateDateColumn, DeleteDateColumn, Entity, Index, UpdateDateColumn } from 'typeorm'

import { AnyFunction, IPostgresSchema } from '@/utils/types'

import { PostgresConnectionName } from '../../enum'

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
    return getRepositoryToken(UserPasswordSchema, PostgresConnectionName.POSTGRES)
  }
}
