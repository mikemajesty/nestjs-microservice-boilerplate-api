/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import { MongoServerError } from 'mongodb'
import type { ClientSession } from 'mongoose'

import type { TransactionalOutboxMongoModelRepository } from '@/infra/database/mongo/schemas/transactional-outbox'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'

import type { ITransactionalOutboxEnqueuerAdapter } from '../adapter'
import type { OutboxEnqueueInput, OutboxEnqueueOutput } from '../types'
import { OutboxEnqueueSchema } from '../types'
import { TransactionalOutboxUtils } from '../utils'

/** Persists an outbox record through the aggregate's active ClientSession. */
@WithErrorOperation()
export class TransactionalOutboxMongoEnqueuer implements ITransactionalOutboxEnqueuerAdapter {
  constructor(private readonly repository: TransactionalOutboxMongoModelRepository) {}

  @ValidateSchema(OutboxEnqueueSchema)
  async enqueue(input: OutboxEnqueueInput, session: ClientSession): Promise<OutboxEnqueueOutput> {
    TransactionalOutboxUtils.assertActiveEnqueueTransaction(session?.inTransaction(), this.constructor.name)
    TransactionalOutboxUtils.assertAggregatePair(input, this.constructor.name)

    const now = new Date()
    const entity = TransactionalOutboxUtils.createEntity(input, now, this.constructor.name)
    const data = entity.toData()
    const row = {
      ...data,
      id: entity.id,
      failureKind: null,
      createdAt: now,
      updatedAt: now
    }

    try {
      await this.repository.create([row], { session })
    } catch (error) {
      if (this.isEventIdConflict(error)) {
        throw TransactionalOutboxUtils.duplicateEventIdException(input.eventId, this.constructor.name)
      }

      throw error
    }

    return TransactionalOutboxUtils.enqueueOutput(entity)
  }

  private isEventIdConflict(error: unknown): boolean {
    if (!(error instanceof MongoServerError) || error.code !== 11000) return false

    const keyPattern = error.keyPattern as Record<string, unknown> | undefined
    return keyPattern?.eventId === 1 || error.message.includes(TransactionalOutboxUtils.EVENT_ID_UNIQUE_CONSTRAINT)
  }
}
