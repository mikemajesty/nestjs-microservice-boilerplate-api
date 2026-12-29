/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/schema.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { getRepositoryToken } from '@nestjs/typeorm'
import { BaseEntity, Column, CreateDateColumn, Entity, Index, Repository, UpdateDateColumn } from 'typeorm'

import { IdempotencyEntity, IdempotencyStatusEnum } from '@/infra/idempotency/entity'
import { AnyFunction } from '@/utils/types'

import { IPostgresSchema, PostgresConnectionName } from '../../types'

@Entity({ name: 'idempotency_records' })
@Index('uq_idempotency_records_scope_namespace_key', ['scope', 'namespace', 'key'], { unique: true })
@Index('idx_idempotency_records_expires_at', ['expiresAt'])
export class IdempotencyPostgresSchema extends BaseEntity implements IPostgresSchema {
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
  responseBody!: unknown

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date

  @Column({ type: 'timestamptz' })
  expiresAt!: Date

  repository(): AnyFunction | string {
    return getRepositoryToken(IdempotencyPostgresSchema, PostgresConnectionName.PRIMARY)
  }

  connectionName = PostgresConnectionName.PRIMARY
}

export type IdempotencyPostgresModel = IdempotencyPostgresSchema & IdempotencyEntity
export type IdempotencyPostgresModelRepository = Repository<IdempotencyPostgresModel>
