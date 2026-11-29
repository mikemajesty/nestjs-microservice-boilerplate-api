import { getRepositoryToken } from '@nestjs/typeorm'
import { BaseEntity, Column, CreateDateColumn, Entity, Index, UpdateDateColumn } from 'typeorm'

import { IdempotencyStatusEnum } from '@/infra/idempotency/entity'
import { AnyFunction, IPostgresSchema } from '@/utils/types'

import { PostgresConnectionName } from '../../enum'

@Entity({ name: 'idempotency_records' })
@Index('uq_idempotency_records_scope_namespace_key', ['scope', 'namespace', 'key'], { unique: true })
@Index('idx_idempotency_records_expires_at', ['expiresAt'])
export class IdempotencySchema extends BaseEntity implements IPostgresSchema {
  @Column({ type: 'uuid', primary: true })
  id!: string

  @Column({ type: 'varchar', length: 20 })
  scope!: 'HTTP' | 'EVENT'

  @Column({ type: 'uuid' })
  owner!: string

  @Column({ type: 'varchar', length: 255 })
  namespace!: string

  @Column({ type: 'varchar', length: 255 })
  key!: string

  @Column({ type: 'varchar', length: 64 })
  fingerprint!: string

  @Column({ type: 'varchar', length: 20 })
  status!: IdempotencyStatusEnum

  @Column({ type: 'integer', nullable: true })
  responseStatus!: number | null

  @Column({ type: 'jsonb', nullable: true })
  responseBody!: unknown | null

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date

  @Column({ type: 'timestamptz' })
  expiresAt!: Date

  repository(): AnyFunction | string {
    return getRepositoryToken(IdempotencySchema, PostgresConnectionName.POSTGRES)
  }
}
