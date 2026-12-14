/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import { DatabaseError } from 'pg'
import type { EntityManager, QueryDeepPartialEntity } from 'typeorm'
import { QueryFailedError } from 'typeorm'

import type { TransactionalOutboxPostgresModel } from '@/infra/database/postgres/schemas/transactional-outbox'
import { TransactionalOutboxSchema } from '@/infra/database/postgres/schemas/transactional-outbox'
import { ValidateSchema } from '@/utils/decorators'

import type { ITransactionalOutboxEnqueuerAdapter } from '../adapter'
import type { OutboxEnqueueInput, OutboxEnqueueOutput } from '../types'
import { OutboxEnqueueSchema } from '../types'
import { TransactionalOutboxUtils } from '../utils'

/** Persists an outbox record through the aggregate's active EntityManager transaction. */
export class TransactionalOutboxPostgresEnqueuer implements ITransactionalOutboxEnqueuerAdapter {
  @ValidateSchema(OutboxEnqueueSchema)
  async enqueue(input: OutboxEnqueueInput, manager: EntityManager): Promise<OutboxEnqueueOutput> {
    TransactionalOutboxUtils.assertActiveEnqueueTransaction(
      manager?.queryRunner?.isTransactionActive,
      this.constructor.name
    )
    TransactionalOutboxUtils.assertAggregatePair(input, this.constructor.name)

    const entity = TransactionalOutboxUtils.createEntity(input, undefined, this.constructor.name)
    const data = entity.toData()
    const row = {
      id: entity.id,
      eventId: data.eventId,
      eventType: data.eventType,
      aggregateType: data.aggregateType,
      aggregateId: data.aggregateId,
      payload: data.payload === null ? () => "'null'::jsonb" : data.payload,
      status: data.status,
      attempts: data.attempts,
      lastError: data.lastError,
      ...(input.occurredAt !== undefined ? { occurredAt: data.occurredAt } : {}),
      claimToken: data.claimToken,
      leaseUntil: data.leaseUntil,
      publishedAt: data.publishedAt
    } as QueryDeepPartialEntity<TransactionalOutboxPostgresModel>

    const repository = manager.getRepository<TransactionalOutboxPostgresModel>(TransactionalOutboxSchema)

    try {
      await repository.insert(row)
    } catch (error) {
      if (this.isEventIdConflict(error)) {
        throw TransactionalOutboxUtils.duplicateEventIdException(input.eventId, this.constructor.name)
      }

      throw error
    }

    return TransactionalOutboxUtils.enqueueOutput(entity)
  }

  private isEventIdConflict(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) return false

    const driverError = error.driverError as DatabaseError
    return (
      driverError.code === '23505' && driverError.constraint === TransactionalOutboxUtils.EVENT_ID_UNIQUE_CONSTRAINT
    )
  }
}
