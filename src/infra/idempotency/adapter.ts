import type { ClientSession } from 'mongoose'
import type { EntityManager } from 'typeorm'

import type { InferSchema} from '@/utils/schema';
import { Schema } from '@/utils/schema'

import { IdempotencyEntitySchema, IdempotencyStatusEnum } from './entity'

export const IdempotencyAcquireSchema = IdempotencyEntitySchema.pick({
  scope: true,
  namespace: true,
  key: true
}).and(
  Schema.object({
    payload: Schema.unknown(),
    ttlSeconds: Schema.number().int().positive()
  })
)

const IDEMPOTENCY_RESPONSE_HEADERS = ['content-type', 'location', 'etag'] as const

export const IdempotencyFailResponseSchema = Schema.object({
  statusCode: Schema.int().min(100).max(599).nullish(),
  headers: Schema.record(Schema.string(), Schema.string())
    .transform((headers) =>
      Object.fromEntries(
        Object.entries(headers)
          .filter(([key]) =>
            IDEMPOTENCY_RESPONSE_HEADERS.includes(key.toLowerCase() as (typeof IDEMPOTENCY_RESPONSE_HEADERS)[number])
          )
          .map(([key, value]) => [key.toLowerCase(), value])
      )
    )
    .or(Schema.undefined()),
  body: Schema.object().or(Schema.undefined())
})

export const IdempotencyCompleteSchema = IdempotencyEntitySchema.pick({
  scope: true,
  namespace: true,
  key: true,
  owner: true
}).and(
  Schema.object({
    ttlSeconds: Schema.number().int().positive(),
    response: IdempotencyFailResponseSchema
  })
)

export const IdempotencyReleaseSchema = IdempotencyEntitySchema.pick({
  scope: true,
  namespace: true,
  key: true,
  owner: true
})

export const IdempotencyFailSchema = IdempotencyReleaseSchema.and(
  Schema.object({
    ttlSeconds: Schema.number().int().positive(),
    error: IdempotencyFailResponseSchema
  })
)

export enum IdempotencyAcquireStatusEnum {
  ACQUIRED = 'ACQUIRED',
  PAYLOAD_MISMATCH = 'PAYLOAD_MISMATCH',
  COMPLETED = IdempotencyStatusEnum.COMPLETED,
  PROCESSING = IdempotencyStatusEnum.PROCESSING,
  FAILED = IdempotencyStatusEnum.FAILED
}

export enum IdempotencyCompleteStatus {
  NOT_OWNER = 'NOT_OWNER',
  COMPLETED = IdempotencyStatusEnum.COMPLETED,
  NOT_PROCESSING = 'NOT_PROCESSING',
  EXPIRED = 'EXPIRED'
}

export type IdempotencyAcquireInput = InferSchema<typeof IdempotencyAcquireSchema>
export type IdempotencyCompleteInput = InferSchema<typeof IdempotencyCompleteSchema>
export type IdempotencyReleaseInput = InferSchema<typeof IdempotencyReleaseSchema>
export type IdempotencyFailInput = InferSchema<typeof IdempotencyFailSchema>

export type DatabaseTransaction = EntityManager | ClientSession

export abstract class IIdempotencyAdapter {
  abstract acquire(input: IdempotencyAcquireInput): Promise<IdempotencyAcquireOutput>
  abstract complete(input: IdempotencyCompleteInput): Promise<IdempotencyCompleteOutput>
  abstract release(input: IdempotencyReleaseInput): Promise<IdempotencyReleaseOutput>
  abstract fail(input: IdempotencyFailInput): Promise<IdempotencyFailOutput>
}

export abstract class IIdempotencyTransactionalAdapter<Transaction extends DatabaseTransaction = DatabaseTransaction> {
  abstract acquire(input: IdempotencyAcquireInput, transaction: Transaction): Promise<IdempotencyAcquireOutput>
  abstract complete(input: IdempotencyCompleteInput, transaction: Transaction): Promise<IdempotencyCompleteOutput>
  abstract fail(input: IdempotencyFailInput, transaction: Transaction): Promise<IdempotencyFailOutput>
}

export type IdempotencyAcquireOutput =
  | {
      status: IdempotencyAcquireStatusEnum.ACQUIRED
      owner: string
    }
  | {
      status: IdempotencyAcquireStatusEnum.PROCESSING
    }
  | {
      status: IdempotencyAcquireStatusEnum.COMPLETED
      response: IdempotencyCompleteInput[`response`] | null
    }
  | {
      status: IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH
    }
  | {
      status: IdempotencyAcquireStatusEnum.FAILED
      response: IdempotencyCompleteInput['response'] | null
    }

export type IdempotencyCompleteOutput =
  | {
      status: IdempotencyCompleteStatus.COMPLETED
      response: IdempotencyCompleteInput[`response`]
    }
  | {
      status:
        | IdempotencyCompleteStatus.NOT_OWNER
        | IdempotencyCompleteStatus.NOT_PROCESSING
        | IdempotencyCompleteStatus.EXPIRED
    }

export type IdempotencyReleaseOutput = boolean
export type IdempotencyFailOutput = boolean
