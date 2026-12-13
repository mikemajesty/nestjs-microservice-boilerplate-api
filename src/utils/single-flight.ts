/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/single-flight.md
 */

/**
 * Deduplicates concurrent calls by key: while an operation for a key is running, other calls
 * with the same key wait for it instead of starting their own. Modeled on Go's singleflight.Group.
 *
 * - Not a cache: once the operation settles, the key is released and the next call runs again.
 * - Callers waiting on the same key receive the same value or the same rejection.
 * - Process-local: each instance (and each pod) deduplicates only its own calls.
 * - No timeout on the operation itself. Each caller can stop waiting with its own `signal`;
 *   the operation keeps running for the other waiters.
 */
export class SingleFlight {
  private readonly pending = new Map<string, Promise<unknown>>()

  run<T>({ key, operation, signal }: SingleFlightRunInput<T>): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason)

    return waitFor(this.acquire(key, operation).promise, signal)
  }

  /**
   * Same as `run()`, but also reports whether this call joined an operation already running
   * for the key (`joined: true`) or started it (`joined: false`). Use it for metrics or logs,
   * e.g. to count how many calls deduplication saved.
   */
  async runDetailed<T>({ key, operation, signal }: SingleFlightRunInput<T>): Promise<SingleFlightRunDetailedOutput<T>> {
    if (signal?.aborted) throw signal.reason

    const { promise, joined } = this.acquire(key, operation)
    const value = await waitFor(promise, signal)

    return { value, joined }
  }

  /**
   * Releases the key without waiting: the next run() starts a new operation, while callers
   * already waiting keep the current one. Use it when the in-flight result became stale,
   * e.g. right after invalidating the data it is loading.
   */
  forget(key: string): void {
    this.pending.delete(key)
  }

  private acquire<T>(key: string, operation: () => Promise<T> | T): { promise: Promise<T>; joined: boolean } {
    const existing = this.pending.get(key)

    if (existing) {
      return { promise: existing as Promise<T>, joined: true }
    }

    const promise = Promise.resolve().then(operation)
    this.pending.set(key, promise)

    const release = () => {
      if (this.pending.get(key) === promise) {
        this.pending.delete(key)
      }
    }
    promise.then(release, release)

    return { promise, joined: false }
  }
}

/**
 * Settles with `promise`, or rejects with `signal.reason` if the signal aborts first.
 * Aborting only stops this caller from waiting: the shared operation is not cancelled.
 */
const waitFor = <T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> => {
  if (!signal) return promise

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })

    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      }
    )
  })
}

export type SingleFlightRunInput<T> = {
  key: string
  operation: () => Promise<T> | T
  /**
   * Lets this caller stop waiting (timeout, client disconnect). The call rejects with
   * `signal.reason`; the operation keeps running for the other waiters. If the signal is
   * already aborted, the call rejects without starting or joining an operation.
   */
  signal?: AbortSignal
}

export type SingleFlightRunDetailedOutput<T> = {
  value: T
  /** `true` when this call joined an operation already running for the key. */
  joined: boolean
}
