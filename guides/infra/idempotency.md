# Idempotency

The idempotency adapters provide one shared contract over MongoDB and
PostgreSQL. A record is identified by the tuple `(scope, namespace, key)`.
Use a stable key for one logical operation and do not reuse it with a different
payload.

## Acquire and process

`acquire()` validates the input, canonicalizes `payload`, hashes it with
SHA-256, and attempts to claim the identity for a generated owner. The payload
itself is not persisted. `ttlSeconds` must be a positive integer.

```typescript
const acquired = await idempotency.acquire({
  scope: IdempotencyScopeEnum.HTTP,
  namespace: 'payments.create-order',
  key: idempotencyKey,
  payload: requestBody,
  ttlSeconds: 60
})

switch (acquired.status) {
  case IdempotencyAcquireStatusEnum.ACQUIRED:
    // This caller owns the operation and may execute it.
    break
  case IdempotencyAcquireStatusEnum.PROCESSING:
    // The same identity and payload are currently being processed.
    break
  case IdempotencyAcquireStatusEnum.PAYLOAD_MISMATCH:
    // This identity was already used with a different canonical payload.
    break
  case IdempotencyAcquireStatusEnum.COMPLETED:
  case IdempotencyAcquireStatusEnum.FAILED:
    // Replay the stored response when response is non-null.
    break
}
```

Only the `ACQUIRED` result contains an `owner`. Pass that owner to `complete`,
`fail`, or `release`; these operations are guarded by the full identity and
current owner. Do not run the business operation after any other acquisition
status.

- `PROCESSING` means the identity is live with the same payload.
- `PAYLOAD_MISMATCH` means the identity is live with another fingerprint.
- `COMPLETED` returns the stored successful response.
- `FAILED` returns the stored failure response, or `null` if none was supplied.

The storage records include `scope`, `namespace`, `key`, owner, payload
fingerprint, state, response metadata, and expiration. `IdempotencyScopeEnum`
currently distinguishes `HTTP` and `EVENT`; `namespace` separates operation
groups within a scope. Keys and namespaces are trimmed, non-empty strings of at
most 255 characters.

## Complete, fail, and release

`complete()` transitions the current live `PROCESSING` owner to `COMPLETED`,
stores the response, and starts a fresh replay TTL from that terminal transition.
It reports `NOT_OWNER`, `NOT_PROCESSING`, or `EXPIRED` when the guarded
transition cannot be made. Those failure statuses classify the state observed
when the repository re-reads after the atomic update was rejected; a concurrent
state change can therefore affect the reported reason without changing the
rejected mutation.

`fail()` transitions the current live owner to `FAILED` and starts a fresh replay
TTL from that terminal transition. Its
`error` input is required, but can contain no replayable error metadata (for
example, a null status and no body); in that case later acquisitions return
`FAILED` with no response. When replayable error metadata is present, it is
stored for replay. `fail()` returns `false` when the transition is rejected.

`release()` is destructive: it deletes only the live `PROCESSING` record owned
by the caller. It cannot release `COMPLETED`, `FAILED`, expired, or differently
owned records. Use it only when processing is abandoned and another caller
should be allowed to acquire the key immediately.

Stored response headers are restricted to `content-type`, `location`, and
`etag`, and are normalized to lowercase. Response status codes must be in the
HTTP range. Response bodies are object records; absent bodies are stored as
`null` and replayed as `undefined`.

## Transactions

`IIdempotencyTransactionalAdapter<Transaction>` accepts a caller-owned
transaction for `acquire`, `complete`, and `fail`. Use it when the idempotency
transition must commit or roll back with the business operation. `release()` is
not part of the transactional adapter.

Without a supplied transaction, each implementation provides its own
transaction/concurrency control. Do not assume transaction retry behavior is
the same when an external transaction is supplied.

## Database implementations

Both implementations honor the same identity, fingerprint, state-transition,
expiration, and response-replay semantics. Their concurrency mechanisms differ.

### MongoDB

`IdempotencyMongoModule` provides the Mongo implementation. A unique index
protects `(scope, namespace, key)`. Updates use MongoDB server time for
expiration checks and TTL calculations. When no caller-owned session is
provided, acquisition retries duplicate-key races, write conflicts, and
transient transaction errors. An external session is not retried by the
repository; the caller controls its transaction lifecycle.

### PostgreSQL

`IdempotencyPostgresModule` provides the PostgreSQL implementation. Acquisition
runs in a transaction and tries a transaction-scoped advisory lock for each
identity. Contention returns `PROCESSING` instead of waiting for that lock; an
existing row is also locked with `FOR UPDATE`. PostgreSQL server clock
functions decide expiration and TTL. When no `EntityManager` is supplied, the
repository creates a `READ COMMITTED` transaction. A supplied manager is used
as-is and must belong to an active `READ COMMITTED` transaction.

## HTTP retries and idempotency keys

Automatic HTTP retries can send a non-idempotent request more than once if the
upstream processed the request but its response was lost. Use a stable
idempotency key and server-side deduplication for operations such as order or
payment creation. The HTTP retry option does not create or propagate an
idempotency key automatically. See [HTTP retries](./http.md#retry-per-request)
and [Axios idempotency-key handling](../utils/axios.md#idempotency-key).
