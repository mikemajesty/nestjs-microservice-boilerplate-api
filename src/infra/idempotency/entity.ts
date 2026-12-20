/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/idempotency.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { BaseEntity } from '@/utils/domain'
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'

export enum IdempotencyStatusEnum {
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED'
}

export enum IdempotencyScopeEnum {
  HTTP = 'HTTP',
  EVENT = 'EVENT'
}
export type IdempotencyAcquireClassification = IdempotencyStatusEnum | 'PAYLOAD_MISMATCH'

const ID = Schema.uuid()
const Scope = Schema.enum(IdempotencyScopeEnum)
const Owner = Schema.uuid()
const Namespace = Schema.string().trim().min(1).max(255)
const Key = Schema.string().trim().min(1).max(255)
const Fingerprint = Schema.string().length(64)
const Status = Schema.enum(IdempotencyStatusEnum)
const ResponseStatus = Schema.int().min(100).max(599).nullish()
const ResponseBody = Schema.unknown().nullish()
const CreatedAt = Schema.date().nullish()
const UpdatedAt = Schema.date().nullish()
const ExpiresAt = Schema.date().nullish()

export const IdempotencyEntitySchema = Schema.object({
  id: ID,
  scope: Scope,
  owner: Owner,
  namespace: Namespace,
  key: Key,
  fingerprint: Fingerprint,
  status: Status,
  responseStatus: ResponseStatus,
  responseBody: ResponseBody,
  createdAt: CreatedAt,
  updatedAt: UpdatedAt,
  expiresAt: ExpiresAt
})

type Idempotency = InferSchema<typeof IdempotencyEntitySchema>

export class IdempotencyEntity extends BaseEntity<Idempotency>() {
  readonly scope!: Idempotency['scope']

  readonly owner!: Idempotency['owner']

  readonly namespace!: Idempotency['namespace']

  readonly key!: Idempotency['key']

  readonly fingerprint!: Idempotency['fingerprint']

  readonly status!: Idempotency['status']

  readonly responseStatus?: Idempotency['responseStatus']

  readonly responseBody?: Idempotency['responseBody']

  readonly expiresAt?: Idempotency['expiresAt']

  classifyAcquire(fingerprint: string): IdempotencyAcquireClassification {
    return this.fingerprint === fingerprint ? this.status : 'PAYLOAD_MISMATCH'
  }

  constructor(entity: Idempotency) {
    super(IdempotencyEntitySchema)
    this.validate(entity)
    this.ensureID()
  }
}
