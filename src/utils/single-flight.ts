/**
 * Deduplicates concurrent operations by key within this instance.
 *
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/single-flight.md
 */
export class SingleFlight {
  private readonly pending = new Map<string, Promise<unknown>>()

  run<T>({ key, operation, signal }: SingleFlightRunInput<T>): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason)

    return waitFor(this.acquire(key, operation).promise, signal)
  }

  /** Runs or joins an operation and reports whether this call joined. */
  async runDetailed<T>({ key, operation, signal }: SingleFlightRunInput<T>): Promise<SingleFlightRunDetailedOutput<T>> {
    if (signal?.aborted) throw signal.reason

    const { promise, joined } = this.acquire(key, operation)
    const value = await waitFor(promise, signal)

    return { value, joined }
  }

  /** Allows a subsequent call to start a new operation for this key. */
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

/** Waits for the shared operation unless this caller's signal aborts. */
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
  /** Optional signal to stop this caller from waiting. */
  signal?: AbortSignal
}

export type SingleFlightRunDetailedOutput<T> = {
  value: T
  /** Whether this call joined an operation already in progress. */
  joined: boolean
}
