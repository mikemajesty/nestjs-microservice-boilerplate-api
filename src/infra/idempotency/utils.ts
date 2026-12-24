/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import canonicalize from 'canonicalize'

import { CryptoUtils } from '@/utils/crypto'
import { ApiInternalServerException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import type { PickProperties } from '@/utils/types'

import type { IdempotencyEntity } from './entity'
import { IdempotencyStatusEnum } from './entity'
import type {
  IdempotencyAcquireInput,
  IdempotencyAcquireOutput,
  IdempotencyCompleteInput,
  IdempotencyTryAcquireInput,
  IdempotencyTryAcquireOutput
} from './types'
import { IdempotencyAcquireStatusEnum, IdempotencyFailResponseSchema } from './types'

const IdempotencyStoredResponseSchema = Schema.object({
  v: Schema.literal(1)
}).and(IdempotencyFailResponseSchema.pick({ headers: true, body: true }))

export class IdempotencyUtils {
  static createTryAcquireInput(input: IdempotencyAcquireInput, owner: string): IdempotencyTryAcquireInput {
    const canonical = canonicalize(input.payload) as string
    if (typeof canonical !== 'string') {
      throw new ApiInternalServerException({
        message: 'Unable to canonicalize idempotency payload.',
        metadata: { code: 'IDEMPOTENCY_INVALID_PAYLOAD' }
      })
    }
    return {
      scope: input.scope,
      namespace: input.namespace,
      key: input.key,
      fingerprint: CryptoUtils.createHash(canonical),
      owner,
      ttlSeconds: input.ttlSeconds
    }
  }

  static toTryAcquireOutput(record: IdempotencyEntity, fingerprint: string): IdempotencyTryAcquireOutput {
    switch (record.classifyAcquire(fingerprint)) {
      case 'PAYLOAD_MISMATCH':
        return { status: IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH }
      case IdempotencyStatusEnum.PROCESSING:
        return { status: IdempotencyAcquireStatusEnum.PROCESSING }
      case IdempotencyStatusEnum.COMPLETED:
        return { status: IdempotencyAcquireStatusEnum.COMPLETED, record }
      case IdempotencyStatusEnum.FAILED:
        return { status: IdempotencyAcquireStatusEnum.FAILED, record }
      default:
        throw new ApiInternalServerException({
          message: 'Unsupported idempotency record status.',
          metadata: { code: 'IDEMPOTENCY_UNSUPPORTED_STATUS', id: record.id }
        })
    }
  }

  static toAcquireOutput(owner: string, result: IdempotencyTryAcquireOutput): IdempotencyAcquireOutput {
    switch (result.status) {
      case IdempotencyAcquireStatusEnum.ACQUIRED:
        return { status: IdempotencyAcquireStatusEnum.ACQUIRED, owner }
      case IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH:
        return { status: IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH }
      case IdempotencyAcquireStatusEnum.PROCESSING:
        return { status: IdempotencyAcquireStatusEnum.PROCESSING }
      case IdempotencyAcquireStatusEnum.COMPLETED: {
        const response = this.getStoredResponse(result.record)
        if (!response) {
          throw new ApiInternalServerException({
            message: 'Completed idempotency record has no stored response.',
            metadata: {
              code: 'IDEMPOTENCY_COMPLETED_WITHOUT_RESPONSE',
              id: result.record.id
            }
          })
        }
        return { status: IdempotencyAcquireStatusEnum.COMPLETED, response }
      }
      case IdempotencyAcquireStatusEnum.FAILED:
        return {
          status: IdempotencyAcquireStatusEnum.FAILED,
          response: this.getStoredResponse(result.record)
        }
      default:
        throw new ApiInternalServerException({
          message: 'Unsupported idempotency acquisition result.',
          metadata: { code: 'IDEMPOTENCY_UNSUPPORTED_ACQUIRE_RESULT' }
        })
    }
  }

  private static getStoredResponse(
    record: PickProperties<IdempotencyEntity, 'id' | 'responseStatus' | 'responseBody'> | null
  ): IdempotencyCompleteInput['response'] | null {
    if (record?.responseStatus == null || record.responseBody == null) return null

    const throwInvalid = (reason: string): never => {
      throw new ApiInternalServerException({
        message: 'Stored idempotency response is invalid or corrupted.',
        metadata: {
          code: 'IDEMPOTENCY_INVALID_STORED_RESPONSE',
          id: record.id,
          reason
        }
      })
    }
    if (!Number.isInteger(record.responseStatus) || record.responseStatus < 100 || record.responseStatus > 599) {
      throwInvalid('invalid statusCode')
    }
    const parsed = IdempotencyStoredResponseSchema.safeParse(record.responseBody)
    if (!parsed.success) throwInvalid('invalid responseBody shape')
    return {
      statusCode: record.responseStatus,
      headers: parsed.data?.headers,
      body: parsed.data?.body
    }
  }
}
