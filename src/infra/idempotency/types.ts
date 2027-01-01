/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'
import type { DatabaseTransaction } from '@/utils/types'

import type { ILoggerAdapter } from '../logger'
import type { IdempotencyEntity } from './entity'
import { IdempotencyEntitySchema, IdempotencyStatusEnum } from './entity'
import type { IIdempotencyRepository, IIdempotencyTransactionRepository } from './repository'

export const IdempotencyTryAcquireSchema = IdempotencyEntitySchema.pick({
  scope: true,
  namespace: true,
  key: true
}).and(
  Schema.object({
    owner: Schema.uuid(),
    fingerprint: Schema.string().length(64),
    ttlSeconds: Schema.number().int().positive()
  })
)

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
const IdempotencyResponseStatusSchema = Schema.int().min(100).max(599).nullish()
const IdempotencyResponseHeadersInputSchema = Schema.record(Schema.string(), Schema.string())
const IdempotencyResponseHeadersSchema = IdempotencyResponseHeadersInputSchema.transform((headers) =>
  Object.fromEntries(
    Object.entries(headers)
      .filter(([key]) =>
        IDEMPOTENCY_RESPONSE_HEADERS.includes(key.toLowerCase() as (typeof IDEMPOTENCY_RESPONSE_HEADERS)[number])
      )
      .map(([key, value]) => [key.toLowerCase(), value])
  )
)

/** Raw response metadata before header filtering; also used to generate test data. */
export const IdempotencyResponseMetadataSchema = Schema.object({
  statusCode: IdempotencyResponseStatusSchema,
  headers: IdempotencyResponseHeadersInputSchema
})

export type IdempotencyResponseMetadataInput = InferSchema<typeof IdempotencyResponseMetadataSchema>

export const IdempotencyFailResponseSchema = IdempotencyResponseMetadataSchema.extend({
  headers: IdempotencyResponseHeadersSchema.or(Schema.undefined()),
  body: Schema.record(Schema.string(), Schema.unknown()).optional()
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

export type IdempotencyTryAcquireInput = InferSchema<typeof IdempotencyTryAcquireSchema>
export type IdempotencyAcquireInput = InferSchema<typeof IdempotencyAcquireSchema>
export type IdempotencyCompleteInput = InferSchema<typeof IdempotencyCompleteSchema>
export type IdempotencyReleaseInput = InferSchema<typeof IdempotencyReleaseSchema>
export type IdempotencyFailInput = InferSchema<typeof IdempotencyFailSchema>
export type IdempotencyTryAcquireOutput =
  | { status: IdempotencyAcquireStatusEnum.ACQUIRED }
  | { status: IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH }
  | { status: IdempotencyAcquireStatusEnum.PROCESSING }
  | { status: IdempotencyAcquireStatusEnum.COMPLETED; record: IdempotencyEntity }
  | { status: IdempotencyAcquireStatusEnum.FAILED; record: IdempotencyEntity | null }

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
      response: IdempotencyCompleteInput['response'] | null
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
      response: IdempotencyCompleteInput['response']
    }
  | {
      status:
        | IdempotencyCompleteStatus.NOT_OWNER
        | IdempotencyCompleteStatus.NOT_PROCESSING
        | IdempotencyCompleteStatus.EXPIRED
    }

export type IdempotencyReleaseOutput = boolean
export type IdempotencyFailOutput = boolean

export type IdempotencyServiceArgs<T extends DatabaseTransaction> = {
  readonly repository: IIdempotencyRepository | IIdempotencyTransactionRepository<T>
  readonly logger: ILoggerAdapter
}
