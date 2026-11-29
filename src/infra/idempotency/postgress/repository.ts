/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/repository.md
 *
 * DESIGN NOTES:
 * - PostgreSQL is the source of truth for expiration.
 * - Acquisition is serialized per idempotency key using a transaction-scoped
 *   advisory lock.
 * - Existing records are locked with FOR UPDATE before their state is read.
 * - State transitions are protected by owner + status + expiration guards.
 */
import type { EntityManager, Repository } from 'typeorm'

import { ApiInternalServerException } from '@/utils/exception'
import { ObjectUtils } from '@/utils/object'
import { UUIDUtils } from '@/utils/uuid'

import { IdempotencySchema } from '../../database/postgres/schemas/idempotency'
import { TypeORMRepository } from '../../repository/postgres/repository'
import type {
  IdempotencyCompleteInput,
  IdempotencyCompleteOutput,
  IdempotencyFailInput,
  IdempotencyReleaseInput
} from '../adapter';
import {
  IdempotencyAcquireStatusEnum,
  IdempotencyCompleteStatus
} from '../adapter'
import { IdempotencyEntity, IdempotencyStatusEnum } from '../entity'
import type {
  IdempotencyTryAcquireInput,
  IdempotencyTryAcquireOutput,
  IIdempotencyRepository,
  IIdempotencyTransactionRepository
} from '../repository'

export class IdempotencyPostgresRepository
  extends TypeORMRepository<IdempotencyPostgresModel, IdempotencyEntity>
  implements IIdempotencyRepository, IIdempotencyTransactionRepository<EntityManager>
{
  constructor(readonly repository: Repository<IdempotencyPostgresModel>) {
    super(repository, IdempotencyEntity)
  }

  /**
   * Acquires an idempotency key or returns its current state.
   *
   * The advisory lock serializes acquisition attempts for the same logical
   * key, including when no database record exists yet.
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

    return this.repository.manager.transaction(async (manager) => {
      return this.tryAcquireInTransaction(input, manager)
    })
  }

  async release(input: IdempotencyReleaseInput): Promise<boolean> {
    // Destructive operation: only the current PROCESSING owner can release.
    const scope = ObjectUtils.nameOf<IdempotencyEntity>('scope')
    const namespace = ObjectUtils.nameOf<IdempotencyEntity>('namespace')
    const key = ObjectUtils.nameOf<IdempotencyEntity>('key')
    const owner = ObjectUtils.nameOf<IdempotencyEntity>('owner')
    const status = ObjectUtils.nameOf<IdempotencyEntity>('status')
    const expiresAt = ObjectUtils.nameOf<IdempotencyEntity>('expiresAt')

    const result = await this.repository
      .createQueryBuilder()
      .delete()
      .from(IdempotencySchema)
      .where(`${scope} = :${scope}`, { [scope]: input.scope })
      .andWhere(`${namespace} = :${namespace}`, {
        [namespace]: input.namespace
      })
      .andWhere(`${key} = :${key}`, { [key]: input.key })
      .andWhere(`${owner} = :${owner}`, { [owner]: input.owner })
      .andWhere(`${status} = :${status}`, {
        [status]: IdempotencyStatusEnum.PROCESSING
      })
      .andWhere(`${expiresAt} > clock_timestamp()`)
      .execute()

    return result.affected === 1
  }

  async complete(input: IdempotencyCompleteInput, transaction?: EntityManager): Promise<IdempotencyCompleteOutput> {
    const repository = transaction?.getRepository<IdempotencyPostgresModel>?.(IdempotencySchema) ?? this.repository

    const scope = ObjectUtils.nameOf<IdempotencyEntity>('scope')
    const namespace = ObjectUtils.nameOf<IdempotencyEntity>('namespace')
    const key = ObjectUtils.nameOf<IdempotencyEntity>('key')
    const owner = ObjectUtils.nameOf<IdempotencyEntity>('owner')
    const status = ObjectUtils.nameOf<IdempotencyEntity>('status')
    const responseStatus = ObjectUtils.nameOf<IdempotencyEntity>('responseStatus')
    const responseBody = ObjectUtils.nameOf<IdempotencyEntity>('responseBody')
    const expiresAt = ObjectUtils.nameOf<IdempotencyEntity>('expiresAt')
    const updatedAt = ObjectUtils.nameOf<IdempotencyEntity>('updatedAt')
    const id = ObjectUtils.nameOf<IdempotencyEntity>('id')
    const ttlSeconds = ObjectUtils.nameOf<IdempotencyCompleteInput>('ttlSeconds')

    // Serialize once: the persisted response is the same response returned
    // to the caller of complete().
    const storedResponse = {
      v: 1,
      headers: input.response.headers,
      body: input.response.body ?? null
    }

    const result = await repository
      .createQueryBuilder()
      .update(IdempotencySchema)
      .set({
        [status]: IdempotencyStatusEnum.COMPLETED,
        [responseStatus]: input.response.statusCode,
        [responseBody]: storedResponse,
        [expiresAt]: () => `statement_timestamp() + (:${ttlSeconds} * INTERVAL '1 second')`,
        [updatedAt]: () => 'statement_timestamp()'
      })
      .where(`${scope} = :scope`, { scope: input.scope })
      .andWhere(`${namespace} = :namespace`, {
        namespace: input.namespace
      })
      .andWhere(`${key} = :key`, { key: input.key })
      .andWhere(`${owner} = :owner`, { owner: input.owner })
      .andWhere(`${status} = :status`, {
        status: IdempotencyStatusEnum.PROCESSING
      })
      .andWhere(`${expiresAt} > clock_timestamp()`)
      .setParameter(ttlSeconds, input.ttlSeconds)
      .returning([id])
      .execute()

    if (result.affected !== 1) {
      return this.classifyCompleteFailure(input, transaction)
    }

    return {
      status: IdempotencyCompleteStatus.COMPLETED,
      response: {
        statusCode: input.response.statusCode,
        headers: storedResponse.headers,
        body: storedResponse.body === null ? undefined : storedResponse.body
      }
    }
  }

  async fail(input: IdempotencyFailInput, transaction?: EntityManager): Promise<boolean> {
    const repository = transaction?.getRepository<IdempotencyPostgresModel>?.(IdempotencySchema) ?? this.repository

    const scope = ObjectUtils.nameOf<IdempotencyEntity>('scope')
    const namespace = ObjectUtils.nameOf<IdempotencyEntity>('namespace')
    const key = ObjectUtils.nameOf<IdempotencyEntity>('key')
    const owner = ObjectUtils.nameOf<IdempotencyEntity>('owner')
    const status = ObjectUtils.nameOf<IdempotencyEntity>('status')
    const responseStatus = ObjectUtils.nameOf<IdempotencyEntity>('responseStatus')
    const responseBody = ObjectUtils.nameOf<IdempotencyEntity>('responseBody')
    const expiresAt = ObjectUtils.nameOf<IdempotencyEntity>('expiresAt')
    const updatedAt = ObjectUtils.nameOf<IdempotencyEntity>('updatedAt')
    const ttlSeconds = ObjectUtils.nameOf<IdempotencyFailInput>('ttlSeconds')

    const storedError: IdempotencyEntity['responseBody'] = input.error
      ? {
          v: 1,
          headers: input.error.headers,
          body: input.error.body ?? null
        }
      : null

    const result = await repository
      .createQueryBuilder()
      .update(IdempotencySchema)
      .set({
        [status]: IdempotencyStatusEnum.FAILED,
        [responseStatus]: input.error?.statusCode ?? null,
        [responseBody]: storedError,
        [expiresAt]: () => `statement_timestamp() + (:${ttlSeconds} * INTERVAL '1 second')`,
        [updatedAt]: () => 'statement_timestamp()'
      })
      .where(`${scope} = :scope`, { scope: input.scope })
      .andWhere(`${namespace} = :namespace`, {
        namespace: input.namespace
      })
      .andWhere(`${key} = :key`, { key: input.key })
      .andWhere(`${owner} = :owner`, { owner: input.owner })
      .andWhere(`${status} = :status`, {
        status: IdempotencyStatusEnum.PROCESSING
      })
      .andWhere(`${expiresAt} > clock_timestamp()`)
      .setParameter(ttlSeconds, input.ttlSeconds)
      .execute()

    return result.affected === 1
  }

  private async tryAcquireInTransaction(
    input: IdempotencyTryAcquireInput,
    transaction: EntityManager
  ): Promise<IdempotencyTryAcquireOutput> {
    const repository = transaction.getRepository<IdempotencyPostgresModel>(IdempotencySchema)

    const lockKey = JSON.stringify([input.scope, input.namespace, input.key])

    await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey])

    const scope = ObjectUtils.nameOf<IdempotencyEntity>('scope')
    const namespace = ObjectUtils.nameOf<IdempotencyEntity>('namespace')
    const key = ObjectUtils.nameOf<IdempotencyEntity>('key')
    const owner = ObjectUtils.nameOf<IdempotencyEntity>('owner')
    const fingerprint = ObjectUtils.nameOf<IdempotencyEntity>('fingerprint')
    const status = ObjectUtils.nameOf<IdempotencyEntity>('status')
    const expiresAt = ObjectUtils.nameOf<IdempotencyEntity>('expiresAt')
    const updatedAt = ObjectUtils.nameOf<IdempotencyEntity>('updatedAt')
    const id = ObjectUtils.nameOf<IdempotencyEntity>('id')
    const responseStatus = ObjectUtils.nameOf<IdempotencyEntity>('responseStatus')
    const responseBody = ObjectUtils.nameOf<IdempotencyEntity>('responseBody')
    const ttlSeconds = ObjectUtils.nameOf<IdempotencyTryAcquireInput>('ttlSeconds')

    const record: IdempotencyEntity | null = await repository
      .createQueryBuilder('i')
      .select('i')
      .where(`i.${scope} = :scope`, { [scope]: input.scope })
      .andWhere(`i.${namespace} = :namespace`, {
        namespace: input.namespace
      })
      .andWhere(`i.${key} = :key`, { [key]: input.key })
      .setLock('pessimistic_write')
      .getOne()

    // No record exists: create the initial PROCESSING record.
    if (!record) {
      await repository
        .createQueryBuilder()
        .insert()
        .into(IdempotencySchema)
        .values({
          [id]: UUIDUtils.v4(),
          [scope]: input.scope,
          [namespace]: input.namespace,
          [key]: input.key,
          [owner]: input.owner,
          [fingerprint]: input.fingerprint,
          [status]: IdempotencyStatusEnum.PROCESSING,
          [expiresAt]: () => `statement_timestamp() + (:${ttlSeconds} * INTERVAL '1 second')`,
          [updatedAt]: () => 'statement_timestamp()'
        })
        .setParameter(ttlSeconds, input.ttlSeconds)
        .execute()

      return { status: IdempotencyAcquireStatusEnum.ACQUIRED }
    }

    /**
     * Evaluate expiration in a separate statement.
     *
     * The SELECT FOR UPDATE above may have waited for another transaction.
     * A separate statement ensures statement_timestamp() is evaluated
     * after that wait, rather than using the timestamp from before it.
     */
    const expiration = await repository
      .createQueryBuilder('i')
      .select(`(i.${expiresAt} <= statement_timestamp())`, 'expired')
      .where(`i.${id} = :id`, { id: record.id })
      .getRawOne<{ expired: boolean }>()

    if (!expiration) {
      throw new ApiInternalServerException({
        message: 'Idempotency record disappeared during acquisition.',
        metadata: {
          code: 'IDEMPOTENCY_RECORD_DISAPPEARED',
          id: record.id
        }
      })
    }

    // Existing record expired: take ownership and reset its response.
    if (expiration.expired === true) {
      const result = await repository
        .createQueryBuilder()
        .update(IdempotencySchema)
        .set({
          [owner]: input.owner,
          [fingerprint]: input.fingerprint,
          [status]: IdempotencyStatusEnum.PROCESSING,
          [responseStatus]: null,
          [responseBody]: null,
          [expiresAt]: () => `statement_timestamp() + (:${ttlSeconds} * INTERVAL '1 second')`,
          [updatedAt]: () => 'statement_timestamp()'
        })
        .where(`${id} = :id`, { id: record.id })
        .setParameter(ttlSeconds, input.ttlSeconds)
        .execute()

      if (result.affected !== 1) {
        throw new ApiInternalServerException({
          message: 'Unable to take ownership of expired idempotency record.',
          metadata: {
            code: 'IDEMPOTENCY_EXPIRED_RECORD_UPDATE_FAILED',
            id: record.id
          }
        })
      }

      return { status: IdempotencyAcquireStatusEnum.ACQUIRED }
    }

    // The same key cannot be reused with a different payload.
    if (record.fingerprint !== input.fingerprint) {
      return { status: IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH }
    }

    const response = {
      [IdempotencyStatusEnum.PROCESSING]: { status: IdempotencyAcquireStatusEnum.PROCESSING },
      [IdempotencyStatusEnum.COMPLETED]: {
        status: IdempotencyAcquireStatusEnum.COMPLETED,
        record
      },
      [IdempotencyStatusEnum.FAILED]: {
        status: IdempotencyAcquireStatusEnum.FAILED,
        record
      }
    }[record.status]

    if (response) {
      return response as IdempotencyTryAcquireOutput
    }

    throw new ApiInternalServerException({
      message: 'Unsupported idempotency record status.',
      metadata: {
        code: 'IDEMPOTENCY_UNSUPPORTED_STATUS',
        id: record.id
      }
    })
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
    const repository = transaction?.getRepository<IdempotencyPostgresModel>(IdempotencySchema) ?? this.repository

    const scope = ObjectUtils.nameOf<IdempotencyEntity>('scope')
    const namespace = ObjectUtils.nameOf<IdempotencyEntity>('namespace')
    const key = ObjectUtils.nameOf<IdempotencyEntity>('key')
    const owner = ObjectUtils.nameOf<IdempotencyEntity>('owner')
    const status = ObjectUtils.nameOf<IdempotencyEntity>('status')
    const expiresAt = ObjectUtils.nameOf<IdempotencyEntity>('expiresAt')

    const row = await repository
      .createQueryBuilder('i')
      .select(`i.${owner}`, 'owner')
      .addSelect(`i.${status}`, 'status')
      .addSelect(`(i.${expiresAt} <= clock_timestamp())`, 'expired')
      .where(`i.${scope} = :scope`, { scope: input.scope })
      .andWhere(`i.${namespace} = :namespace`, {
        namespace: input.namespace
      })
      .andWhere(`i.${key} = :key`, { key: input.key })
      .getRawOne<{
        owner: string
        status: IdempotencyStatusEnum
        expired: boolean
      }>()

    if (!row) {
      return { status: IdempotencyCompleteStatus.NOT_PROCESSING }
    }

    if (row.owner !== input.owner) {
      return { status: IdempotencyCompleteStatus.NOT_OWNER }
    }

    if (row.status !== IdempotencyStatusEnum.PROCESSING) {
      return { status: IdempotencyCompleteStatus.NOT_PROCESSING }
    }

    if (row.expired) {
      return { status: IdempotencyCompleteStatus.EXPIRED }
    }

    return { status: IdempotencyCompleteStatus.NOT_PROCESSING }
  }
}

export type IdempotencyPostgresModel = IdempotencySchema & IdempotencyEntity
