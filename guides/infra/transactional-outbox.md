# Transactional Outbox

The transactional outbox stores a domain event in the same database transaction as the aggregate change that produced it. The MongoDB and PostgreSQL providers implement the shared contracts in [`src/infra/transactional-outbox/`](../../src/infra/transactional-outbox/).

📄 Code: [`src/infra/transactional-outbox/`](../../src/infra/transactional-outbox/)

## Choose the provider that owns the aggregate

Use the outbox provider for the same database that stores the aggregate:

- A MongoDB aggregate uses `TransactionalOutboxMongoModule` and the same `ClientSession` for both writes.
- A PostgreSQL aggregate uses `TransactionalOutboxPostgresModule` and the same `EntityManager` for both writes.

A local MongoDB transaction cannot make a PostgreSQL write atomic, or vice versa. The outbox is only atomic with the aggregate when both writes share a transaction in the same database deployment.

## Register a provider

Register the provider that matches the aggregate's database. The sweeper is disabled by default.

```typescript
@Module({
  imports: [
    TransactionalOutboxPostgresModule.forRoot({
      maxAttempts: 8,
      sweeper: { enabled: true }
    })
  ]
})
export class OrdersModule {}
```

For a MongoDB aggregate, use `TransactionalOutboxMongoModule.forRoot()` instead. Both providers accept the same `TransactionalOutboxModuleOptions`:

| Option               |  Default | Meaning                                                 |
| -------------------- | -------: | ------------------------------------------------------- |
| `maxAttempts`        |      `8` | Maximum delivery attempts before a record is exhausted. |
| `sweeper.enabled`    |  `false` | Registers the background sweeper and timer when true.   |
| `sweeper.intervalMs` | `30_000` | Time between sweeper runs.                              |
| `sweeper.batchSize`  |  `1_000` | Maximum rows handled by one sweep batch.                |

The same `maxAttempts` value must be used by the claim repository and the sweeper. If multiple processes share the outbox collection or table, configure the same limit everywhere. Enable the sweeper in only one module instance for that shared store.

## Enqueue with the aggregate transaction

Inject `ITransactionalOutboxEnqueuerAdapter` into the service that writes the aggregate. Pass the active transaction to `enqueue`:

```typescript
await orderRepository.runInTransaction(async (transaction) => {
  await orderRepository.create(order)

  await outboxEnqueuer.enqueue(
    {
      eventId: eventIdForThisOperation,
      eventType: 'orders.created',
      aggregateType: 'order',
      aggregateId: order.id,
      payload: { orderId: order.id }
    },
    transaction
  )
})
```

If either write fails and the transaction rolls back, neither the aggregate change nor its outbox record is committed. The enqueuer does not open a second transaction and does not emit `ENQUEUED`.

MongoDB callers must pass a session that is already in a transaction. MongoDB transactions require a replica set or sharded cluster. The local Docker setup and the Testcontainers MongoDB wrapper use the `rs0` replica set.

### Enqueue input

- `eventId` must be a UUID and unique within the outbox store. A duplicate becomes `ApiConflictException` with code `OUTBOX_EVENT_ID_ALREADY_ENQUEUED`.
- `eventType` is trimmed, non-empty, and at most 255 characters.
- `aggregateType` and `aggregateId` are optional, but callers must supply both or neither. Both are stored as `null` when omitted.
- `payload` must be JSON-serializable. Top-level `undefined`, `BigInt`, and circular values are rejected. JSON serialization normalizes values before persistence.
- `occurredAt` is optional. When supplied, the provider stores it.

The generated `id` is the outbox record ID. `eventId` is the stable domain-event ID used for deduplication. Do not reuse an `eventId` for a different event.

## Claim and deliver

The module does not publish events by itself. A worker claims records, sends them to the destination, and marks the result:

```typescript
const { events } = await outboxRepository.claimPending({ limit: 25, leaseSeconds: 30 })

for (const event of events) {
  try {
    await publisher.publish(event.eventType, event.payload)
    await outboxRepository.markPublished({
      eventId: event.eventId,
      claimToken: event.claimToken
    })
  } catch (error) {
    if (isPermanentFailure(error)) {
      await outboxRepository.markPermanentFailure({
        eventId: event.eventId,
        claimToken: event.claimToken,
        error: error instanceof Error ? error.message : String(error)
      })
    } else {
      await outboxRepository.markFailed({
        eventId: event.eventId,
        claimToken: event.claimToken,
        error: error instanceof Error ? error.message : String(error),
        nextAttemptAt: calculateNextAttemptAt(event.attempts)
      })
    }
  }
}
```

`claimPending` accepts a positive `limit` and `leaseSeconds`. It claims due `PENDING` records and `PROCESSING` records whose lease expired, assigns a new token and lease, and increments `attempts`. It does not claim records whose attempts have reached `maxAttempts`, or records already `PUBLISHED` or `FAILED`.

Claim order is by `nextAttemptAt` and `id`; returned events are ordered by `occurredAt` and `id`. This does not guarantee publication order across workers or order within an aggregate. Keep claim batches small when worker contention is high.

Mongo claims select candidates, update them, and read them back inside a MongoDB transaction. `withTransaction` may repeat the callback after a transient transaction conflict. The repository records the total claim duration and callback retries at debug level. `claimToken` may be shared by records in one Mongo batch; transitions also match `eventId`, so consumers must always pass both values and must not assume tokens are distinct within a batch. PostgreSQL generates a token per row.

## State transitions and retries

The worker chooses the failure transition. `isPermanentFailure(error)` in the example is an application-owned classifier, not an outbox function. Return `true` when the worker's policy says retrying this same event will not help, for example, a malformed payload, unsupported event type, or a destination's documented non-retryable rejection. Return `false` when the failure may clear on its own, such as a timeout, network error, temporary server failure, or retryable rate limit. Do not classify every HTTP 4xx as permanent automatically; codes such as 408 and 429 may be retryable depending on the publisher's policy.

Use `markPermanentFailure` for a permanent error: it moves the record straight to `FAILED/PERMANENT`, without scheduling another attempt. Use `markFailed` for a retryable error: the worker supplies `nextAttemptAt`, and the repository schedules a retry unless `maxAttempts` has been reached, in which case it marks the record `FAILED/EXHAUSTED`. The outbox does not inspect the error or choose the retry delay; `isPermanentFailure` and `calculateNextAttemptAt` belong to the worker's policy.

### Publish success

`markPublished` changes a record to `PUBLISHED`, sets `publishedAt`, and clears the claim token and lease. If the supplied token is no longer current, it returns `{ updated: false }` and emits no `PUBLISHED` signal. If `publishedAt` is omitted, the provider uses its database clock.

### Retryable failure

`markFailed` stores the error and the caller-provided `nextAttemptAt`, then clears the token and lease. The provider validates the timestamp but does not calculate the delivery retry delay; retry policy belongs to the worker. The `nextAttemptAt` value must not be more than the 1-second clock-skew tolerance in the past.

- If `attempts < maxAttempts`, the row returns to `PENDING` and the provider emits `RETRY_SCHEDULED`.
- If `attempts >= maxAttempts`, the row becomes `FAILED` with `failureKind = EXHAUSTED`; `nextAttemptAt` is not advanced and the provider emits `EXHAUSTED`.

The attempt count increments when an event is claimed, not when `markFailed` runs.

### Permanent failure

`markPermanentFailure` moves the row directly to `FAILED` with `failureKind = PERMANENT`. It does not consume another attempt or schedule a retry. It returns `{ updated: false }` and emits no event if the claim token is stale.

The repository truncates stored errors to 2,000 characters. Error inputs are validated at the same limit.

## Expired claims and the sweeper

A worker may die after a claim reaches `maxAttempts` and before it calls `markFailed`. The sweeper finds `PENDING`/`PROCESSING` records at the limit whose lease is null or expired, moves them to `FAILED/EXHAUSTED`, preserves an existing `lastError`, and emits `EXHAUSTED` for rows it changed.

When enabled, the scheduled service processes batches until it receives a partial or empty batch. It skips overlapping ticks and waits for an in-flight sweep during module shutdown.

## Delivery guarantees and consumer behavior

The outbox provides **at-least-once delivery**, not exactly-once delivery. A worker can publish an event successfully and then fail before `markPublished` commits. After the lease expires, another worker may publish the event again. Use `eventId` for consumer-side deduplication and make side effects idempotent.

Transitions use compare-and-set behavior with `(eventId, claimToken)`. A worker whose lease was replaced cannot change the new owner's claim. If a transition returns `updated: false`, do not treat it as a successful state change.

The lifecycle signals are local notifications for observers, logs, or metrics. They are not the domain events stored in the outbox. The current providers emit `PUBLISHED`, `RETRY_SCHEDULED`, `EXHAUSTED`, and `PERMANENT_FAILURE`. `ENQUEUED` and `CLAIM_RECOVERED` are declared but not emitted. These signals are currently draft diagnostics, not a stable application API. The emitter uses synchronous `emit`, not `emitAsync`; synchronous listener errors are logged and swallowed.

## Persistence notes

The PostgreSQL entity declares unique `eventId`, claimable/sweepable/aggregate
indexes, and state constraints. There is currently no dedicated PostgreSQL
migration for the outbox table, so production deployments must create its table,
indexes, and constraints before enabling the provider.

MongoDB's Mongoose schema validates fields, but does not enforce every
cross-field state constraint at the database level. An index migration exists
at [CreateTransactionalOutboxIndexes](../../src/infra/database/mongo/migrations/20261205044600000_createTransactionalOutboxIndexes.ts),
but it is not currently included in the [`migrations` array](../../src/infra/database/mongo/migrations/cli.ts).
Therefore, `npm run migration-mongo:run` does not apply those indexes yet;
register the migration or create the indexes separately before enabling the
MongoDB provider in production.

PostgreSQL obtains enqueue defaults from database columns. MongoDB initializes enqueue timestamps from the application clock. Claim, transition, and sweep timestamps use the database clock in both providers. If application and MongoDB clocks differ, keep them synchronized.
