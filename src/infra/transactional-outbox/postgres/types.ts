/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import type { TransactionOutboxFailureKindEnum, TransactionOutboxStatusEnum } from '../entity'

export type MarkFailedRow = {
  outboxId: string
  status: TransactionOutboxStatusEnum.PENDING | TransactionOutboxStatusEnum.FAILED
  currentAttempt: number
}

export type MarkPublishedRow = {
  outboxId: string
  publishedAt: Date
}

export type DeferredInvalidClaimedRow = {
  outboxId: string
}

export type MarkPermanentFailureRow = {
  outboxId: string
  failureKind: TransactionOutboxFailureKindEnum.PERMANENT
  currentAttempt: number
}
