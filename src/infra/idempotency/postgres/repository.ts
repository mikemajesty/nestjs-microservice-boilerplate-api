/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/repository.md
 *
 * DESIGN NOTES:
 * - PostgreSQL is the source of truth for expiration.
 * - Acquisition attempts are coordinated per idempotency key using a
 *   transaction-scoped try-advisory lock; contention returns PROCESSING.
 * - Existing records are locked with FOR UPDATE before their state is read.
 * - State transitions are protected by owner + status + expiration guards.
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { EntityManager, QueryDeepPartialEntity } from 'typeorm'

import { WithErrorOperation } from '@/utils/decorators'
import { ApiInternalServerException } from '@/utils/exception'
import { UUIDUtils } from '@/utils/uuid'

import type {
  IdempotencyPostgresModel,
  IdempotencyPostgresModelRepository
} from '../../database/postgres/schemas/idempotency'
import { IdempotencyPostgresSchema } from '../../database/postgres/schemas/idempotency'
import { PostgresRepository } from '../../repository/postgres/repository'
import { IdempotencyEntity, IdempotencyStatusEnum } from '../entity'
import type { IIdempotencyRepository, IIdempotencyTransactionRepository } from '../repository'
import type {
  IdempotencyCompleteInput,
  IdempotencyCompleteOutput,
  IdempotencyFailInput,
  IdempotencyReleaseInput,
  IdempotencyTryAcquireInput,
  IdempotencyTryAcquireOutput
} from '../types'
import { IdempotencyAcquireStatusEnum, IdempotencyCompleteStatus } from '../types'
import { IdempotencyUtils } from '../utils'

export type IdempotencyPostgresRepositoryArgs = {
  readonly repository: IdempotencyPostgresModelRepository
}

@WithErrorOperation()
export class IdempotencyPostgresRepository
  extends PostgresRepository<IdempotencyPostgresModel, IdempotencyEntity>
  implements IIdempotencyRepository, IIdempotencyTransactionRepository<EntityManager>
{
  private readonly args: IdempotencyPostgresRepositoryArgs

  constructor(args: IdempotencyPostgresRepositoryArgs) {
    super({ repository: args.repository, entity: IdempotencyEntity })
    this.args = args
  }

  /**
   * Acquires an idempotency key or returns its current state.
   *
   * Acquisition uses a transaction-scoped try-advisory-lock per logical key.
   * Contention returns `PROCESSING` immediately instead of waiting on a connection.
   * Internally-created transactions use `READ COMMITTED`; a caller-supplied
   * transaction must also be active and use `READ COMMITTED`.
   *
   * The row lock prevents complete/release from changing an existing record
   * while its acquisition state is being evaluated.
   */
  async tryAcquire(
    input: IdempotencyTryAcquireInput,
    transaction?: EntityManager
  ): Promise<IdempotencyTryAcquireOutput> {
    if (transaction) {
      return this.tryAcquireInTransaction(input, transaction)
    }

    return this.args.repository.manager.transaction('READ COMMITTED', async (manager) => {
      return this.tryAcquireInTransaction(input, manager)
    })
  }

  async release(input: IdempotencyReleaseInput): Promise<boolean> {
    const result = await this.args.repository
      .createQueryBuilder()
      .delete()
      .from(IdempotencyPostgresSchema)
      .where('scope = :scope', { scope: input.scope })
      .andWhere('namespace = :namespace', { namespace: input.namespace })
      .andWhere('key = :key', { key: input.key })
      .andWhere('owner = :owner', { owner: input.owner })
      .andWhere('status = :status', { status: IdempotencyStatusEnum.PROCESSING })
      .andWhere('expiresAt > clock_timestamp()')
      .execute()
    return result.affected === 1
  }

  async complete(input: IdempotencyCompleteInput, transaction?: EntityManager): Promise<IdempotencyCompleteOutput> {
    const repository = this.getTransactionRepository(transaction)
    const storedResponse = {
      v: 1,
      headers: input.response.headers,
      body: input.response.body
    }

    const result = await repository
      .createQueryBuilder()
      .update(IdempotencyPostgresSchema)
      .set({
        status: IdempotencyStatusEnum.COMPLETED,
        responseStatus: input.response.statusCode,
        responseBody: storedResponse,
        expiresAt: () => `statement_timestamp() + (:ttlSeconds * INTERVAL '1 second')`,
        updatedAt: () => 'statement_timestamp()'
      })
      .where('scope = :scope', { scope: input.scope })
      .andWhere('namespace = :namespace', { namespace: input.namespace })
      .andWhere('key = :key', { key: input.key })
      .andWhere('owner = :owner', { owner: input.owner })
      .andWhere('status = :status', { status: IdempotencyStatusEnum.PROCESSING })
      .andWhere('expiresAt > clock_timestamp()')
      .setParameter('ttlSeconds', input.ttlSeconds)
      .returning(['id'])
      .execute()

    if (result.affected !== 1) {
      return this.classifyCompleteFailure(input, transaction)
    }

    return {
      status: IdempotencyCompleteStatus.COMPLETED,
      response: {
        statusCode: input.response.statusCode,
        headers: storedResponse.headers,
        body: storedResponse.body
      }
    }
  }

  async fail(input: IdempotencyFailInput, transaction?: EntityManager): Promise<boolean> {
    const repository = this.getTransactionRepository(transaction)
    const storedError: IdempotencyEntity['responseBody'] = input.error
      ? {
          v: 1,
          headers: input.error.headers,
          body: input.error.body
        }
      : null

    const result = await repository
      .createQueryBuilder()
      .update(IdempotencyPostgresSchema)
      .set({
        status: IdempotencyStatusEnum.FAILED,
        responseStatus: input.error?.statusCode ?? null,
        responseBody: storedError,
        expiresAt: () => `statement_timestamp() + (:ttlSeconds * INTERVAL '1 second')`,
        updatedAt: () => 'statement_timestamp()'
      } as QueryDeepPartialEntity<IdempotencyPostgresSchema>)
      .where('scope = :scope', { scope: input.scope })
      .andWhere('namespace = :namespace', { namespace: input.namespace })
      .andWhere('key = :key', { key: input.key })
      .andWhere('owner = :owner', { owner: input.owner })
      .andWhere('status = :status', { status: IdempotencyStatusEnum.PROCESSING })
      .andWhere('expiresAt > clock_timestamp()')
      .setParameter('ttlSeconds', input.ttlSeconds)
      .execute()

    return result.affected === 1
  }

  private async tryAcquireInTransaction(
    input: IdempotencyTryAcquireInput,
    transaction: EntityManager
  ): Promise<IdempotencyTryAcquireOutput> {
    const repository = transaction.getRepository<IdempotencyPostgresModel>(IdempotencyPostgresSchema)
    const lockKey = JSON.stringify([input.scope, input.namespace, input.key])
    const [lock] = (await transaction.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked', [
      lockKey
    ])) as Array<{ locked: boolean }>

    // Contention is reported immediately. The row may still be uncommitted, so
    // the caller can retry after PROCESSING rather than waiting on a connection.
    if (!lock?.locked) return { status: IdempotencyAcquireStatusEnum.PROCESSING }

    const record: IdempotencyEntity | null = await repository
      .createQueryBuilder('i')
      .select('i')
      .where('i.scope = :scope', { scope: input.scope })
      .andWhere('i.namespace = :namespace', { namespace: input.namespace })
      .andWhere('i.key = :key', { key: input.key })
      .setLock('pessimistic_write')
      .getOne()

    if (!record) {
      await repository
        .createQueryBuilder()
        .insert()
        .into(IdempotencyPostgresSchema)
        .values({
          id: UUIDUtils.v4(),
          scope: input.scope,
          namespace: input.namespace,
          key: input.key,
          owner: input.owner,
          fingerprint: input.fingerprint,
          status: IdempotencyStatusEnum.PROCESSING,
          expiresAt: () => `statement_timestamp() + (:ttlSeconds * INTERVAL '1 second')`,
          updatedAt: () => 'statement_timestamp()'
        })
        .setParameter('ttlSeconds', input.ttlSeconds)
        .execute()
      return { status: IdempotencyAcquireStatusEnum.ACQUIRED }
    }

    const expiration = await repository
      .createQueryBuilder('i')
      .select('(i.expiresAt <= statement_timestamp())', 'expired')
      .where('i.id = :id', { id: record.id })
      .getRawOne<{ expired: boolean }>()

    if (!expiration) {
      throw new ApiInternalServerException({
        message: 'Idempotency record disappeared during acquisition.',
        metadata: { code: 'IDEMPOTENCY_RECORD_DISAPPEARED', id: record.id }
      })
    }

    if (expiration.expired) {
      const result = await repository
        .createQueryBuilder()
        .update(IdempotencyPostgresSchema)
        .set({
          owner: input.owner,
          fingerprint: input.fingerprint,
          status: IdempotencyStatusEnum.PROCESSING,
          responseStatus: null,
          responseBody: () => 'NULL',
          expiresAt: () => `statement_timestamp() + (:ttlSeconds * INTERVAL '1 second')`,
          updatedAt: () => 'statement_timestamp()'
        })
        .where('id = :id', { id: record.id })
        .setParameter('ttlSeconds', input.ttlSeconds)
        .execute()

      if (result.affected !== 1) {
        throw new ApiInternalServerException({
          message: 'Unable to take ownership of expired idempotency record.',
          metadata: { code: 'IDEMPOTENCY_EXPIRED_RECORD_UPDATE_FAILED', id: record.id }
        })
      }

      return { status: IdempotencyAcquireStatusEnum.ACQUIRED }
    }

    return IdempotencyUtils.toTryAcquireOutput(new IdempotencyEntity(record), input.fingerprint)
  }

  private getTransactionRepository(transaction?: EntityManager): IdempotencyPostgresModelRepository {
    return transaction?.getRepository<IdempotencyPostgresModel>(IdempotencyPostgresSchema) ?? this.args.repository
  }

  /**
   * Classifies why complete() did not update exactly one row.
   *
   * This SELECT only runs on the failure path. The successful complete()
   * operation remains a single conditional UPDATE.
   */
  private async classifyCompleteFailure(
    input: IdempotencyCompleteInput,
    transaction?: EntityManager
  ): Promise<IdempotencyCompleteOutput> {
    const repository = this.getTransactionRepository(transaction)
    const row = await repository
      .createQueryBuilder('i')
      .select('i.owner', 'owner')
      .addSelect('i.status', 'status')
      .addSelect('(i.expiresAt <= clock_timestamp())', 'expired')
      .where('i.scope = :scope', { scope: input.scope })
      .andWhere('i.namespace = :namespace', { namespace: input.namespace })
      .andWhere('i.key = :key', { key: input.key })
      .getRawOne<{
        owner: string
        status: IdempotencyStatusEnum
        expired: boolean
      }>()

    if (!row) return { status: IdempotencyCompleteStatus.NOT_PROCESSING }

    if (row.owner !== input.owner) return { status: IdempotencyCompleteStatus.NOT_OWNER }

    if (row.status !== IdempotencyStatusEnum.PROCESSING) {
      return { status: IdempotencyCompleteStatus.NOT_PROCESSING }
    }

    if (row.expired) return { status: IdempotencyCompleteStatus.EXPIRED }
    return { status: IdempotencyCompleteStatus.NOT_PROCESSING }
  }
}
