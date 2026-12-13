import { InferSchema } from '@/utils/schema'
import { TransactionOutboxFailureKindEnum, TransactionOutboxStatusEnum } from '../entity'
import { TransactionalOutboxRepositoryConfigSchema } from './repositoty'

export type TransactionalOutboxRepositoryConfig = InferSchema<typeof TransactionalOutboxRepositoryConfigSchema>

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
