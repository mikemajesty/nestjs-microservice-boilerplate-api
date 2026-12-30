/**
 * Deduplicates concurrent operations by key within this instance.
 * Each key must always resolve to the same type.
 *
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/single-flight.md
 */
export class SingleFlight {
  private readonly pending = new Map<string, Promise<unknown>>()

  /**
   * @param timeoutMs Maximum time, in milliseconds, a shared execution may stay pending.
   * When it expires, every waiting caller is rejected with a `TimeoutError`, the key is
   * released and the `signal` given to `operation` is aborted. The operation itself only
   * stops if it honors that signal. Defaults to 30 seconds.
   */
  constructor(private readonly timeoutMs = 30_000) {}

  run<T>({ key, operation, signal }: SingleFlightRunInput<T>): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason)

    return waitFor(this.acquire(key, operation).promise, signal)
  }

  async runDetailed<T>({ key, operation, signal }: SingleFlightRunInput<T>): Promise<SingleFlightRunDetailedOutput<T>> {
    if (signal?.aborted) throw signal.reason

    const { promise, joined } = this.acquire(key, operation)
    const value = await waitFor(promise, signal)

    return { value, joined }
  }

  forget(key: string): void {
    this.pending.delete(key)
  }

  private acquire<T>(
    key: string,
    operation: SingleFlightRunInput<T>['operation']
  ): { promise: Promise<T>; joined: boolean } {
    const existing = this.pending.get(key)

    if (existing) {
      return { promise: existing as Promise<T>, joined: true }
    }

    const timeout = AbortSignal.timeout(this.timeoutMs)
    const promise = waitFor(
      Promise.resolve().then(() => operation(timeout)),
      timeout
    )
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
  /** `signal` aborts when the shared execution times out. */
  operation: (signal: AbortSignal) => Promise<T> | T
  /** Optional signal to stop this caller from waiting. */
  signal?: AbortSignal
}

export type SingleFlightRunDetailedOutput<T> = {
  value: T
  /** Whether this call joined an operation already in progress. */
  joined: boolean
}
