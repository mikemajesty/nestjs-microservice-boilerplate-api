/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/src/infra/transactional-outbox/impl.md
 */
import { EntityManager } from 'typeorm'
import { IRepository } from '../repository'
import type { TransactionalOutboxEntity } from './entity'
import type {
  OutboxClaimInput,
  OutboxClaimOutput,
  OutboxEnqueueInput,
  OutboxEnqueueOutput,
  OutboxMarkFailedInput,
  OutboxMarkFailedOutput,
  OutboxMarkPermanentFailureInput,
  OutboxMarkPermanentFailureOutput,
  OutboxMarkPublishedInput,
  OutboxMarkPublishedOutput,
  OutboxSweptEvent
} from './types'

export abstract class ITransactionalOutboxRepository extends IRepository<TransactionalOutboxEntity> {
  /** Atomically claims a due batch and assigns a unique lease token. */
  abstract claimPending(input: OutboxClaimInput): Promise<OutboxClaimOutput>

  /** Marks a claimed event published only while the claim token still matches. */
  abstract markPublished(input: OutboxMarkPublishedInput): Promise<OutboxMarkPublishedOutput>

  /** Records a failed publish and schedules retry or terminal failure. */
  abstract markFailed(input: OutboxMarkFailedInput): Promise<OutboxMarkFailedOutput>

  /** Moves a claimed event to terminal failure when its attempt limit is reached. */
  abstract markPermanentFailure(input: OutboxMarkPermanentFailureInput): Promise<OutboxMarkPermanentFailureOutput>
}

export abstract class ITransactionalOutboxEnqueuerAdapter {
  /**
   * Grava o evento no outbox dentro da transação do agregado.
   * O `manager` é obrigatório: o enqueue deve participar da mesma transação
   * que persiste o agregado (atomicidade agregado + evento).
   */
  abstract enqueue(input: OutboxEnqueueInput, manager: EntityManager): Promise<OutboxEnqueueOutput>
}

export abstract class ITransactionalOutboxSweeperAdapter {
  /** Maximum rows terminalized by one `sweepExhausted` call. */
  abstract readonly batchSize: number

  /**
   * Terminalizes up to `batchSize` rows that reached `maxAttempts` and whose
   * lease expired, and returns them. A full batch means more rows may remain.
   */
  abstract sweepExhausted(): Promise<OutboxSweptEvent[]>
}
