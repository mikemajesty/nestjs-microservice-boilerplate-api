# Distributed Lock

`DistributedLockModule` exposes `IDistributedLockAdapter` for coordinating work
across application instances with Redis.

## Acquire and release

`tryAcquireLock` returns `null` when the lock is already held. On success, it
returns a positive `bigint` fencing token and a release function. Redis returns
the token as a canonical positive decimal string; the service rejects zero,
negative, or non-canonical tokens before converting to `bigint`, so JavaScript
does not lose 64-bit integer precision. Redis errors during acquisition
propagate to the caller.

The key is trimmed, must be non-empty, and is limited to 256 characters.
`ttlSeconds` must be a positive safe integer.

```ts
const lock = await this.distributedLock.tryAcquireLock({
  key: `invoice:${invoiceId}`,
  ttlSeconds: 30
})

if (!lock) {
  return
}

try {
  await invoiceRepository.updateWithFencingToken(
    'fencingToken',
    async ({ applyFencedUpdate }) => {
      await applyFencedUpdate({
        criteria: { id: invoiceId },
        patch: { status: 'processed' }
      })
    },
    lock.fencingToken
  )
} finally {
  await lock.release()
}
```

Always release in a `finally` block. Release is conditional on the owner token,
so an expired lock that has since been acquired by another process is not
deleted by the previous owner. Release is best-effort: if Redis rejects the
release command or returns an unexpected value, the service logs the failure
and resolves the returned `release()` promise. The caller cannot know whether
Redis applied a command whose response was lost; if the lock remains held, its
TTL eventually releases it.

## Fencing tokens

Every successful acquisition receives a monotonically increasing token for
that lock key. Redis counters are signed 64-bit integers; the service returns a
`bigint` so JavaScript does not lose precision. Convert it to a decimal string
only when serializing across JSON or another text-only boundary.

A fencing token protects a resource only when the consumer passes it to that
resource and the resource atomically rejects writes with a token older than the
highest token it has accepted. The repository's `updateWithFencingToken` accepts
the Redis token as its optional third argument; if omitted, it generates an
independent database token. Do not mix those token sources on the same resource
and fencing field, because their order is not comparable. See
[Repository fencing tokens](./repository.md#fencing-tokens).

The Redis counter is persistent and must not be deleted, given a TTL, or evicted.
A Redis `allkeys-*` eviction policy can remove a counter even without a TTL; use a
non-evicting policy or isolate the lock counters in a Redis instance with an
appropriate memory policy. With `noeviction`, memory exhaustion makes acquisition
fail instead of silently resetting the counter. Resetting a counter can cause new
tokens to be lower than tokens previously accepted by the protected resource. A
counter is maintained for each distinct lock key, so use stable, bounded key
names rather than generating a new lock key for every operation. The guarantee
also depends on Redis preserving acknowledged increments across restarts and
failovers; deployments that can roll back Redis writes should use a fencing-token
source with stronger durability.

Lock keys and counters use the same Redis Cluster hash slot. This implementation
uses a new key format; during rollout, old and new application versions do not
coordinate on the same lock keys. Drain old versions before enabling the new
version for work protected by these locks.

## Lease expiration

The lock is a lease and expires after `ttlSeconds`. There is no automatic
renewal. If work outlives the TTL, another process can acquire the lock while
the original process is still running. Fencing protects the resource only when
that resource enforces the token on writes.
