/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/database/schema.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { DynamicModule } from '@nestjs/common'
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm'
import { BaseEntity, Column, CreateDateColumn, Entity, Index, Repository, UpdateDateColumn } from 'typeorm'

import { IdempotencyEntity, IdempotencyStatusEnum } from '@/infra/idempotency/entity'
import { AnyFunction, IPostgresSchema } from '@/utils/types'

import { PostgresConnectionName } from '../../types'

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
    return getRepositoryToken(IdempotencySchema, PostgresConnectionName.PRIMARY)
  }
}

export type IdempotencyPostgresModel = IdempotencySchema & IdempotencyEntity
export type IdempotencyPostgresModelRepository = Repository<IdempotencyPostgresModel>
export const TypeOrmIdempotencyModule: DynamicModule = TypeOrmModule.forFeature(
  [IdempotencySchema],
  PostgresConnectionName.PRIMARY
)
