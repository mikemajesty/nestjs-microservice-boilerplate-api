/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/single-flight.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { ApiInternalServerException, ApiServiceUnavailableException } from '../exception'
import { SingleFlight } from '../single-flight'
import { TestUtils } from '../test/utils'

/** An operation the test resolves or rejects by hand, counting how many times it started. */
const controllable = <T>() => {
  const calls: { resolve: (value: T) => void; reject: (error: Error) => void }[] = []
  const operation = () =>
    new Promise<T>((resolve, reject) => {
      calls.push({ resolve, reject })
    })
  return { operation, calls }
}

describe(SingleFlight.name, () => {
  let singleFlight: SingleFlight

  beforeEach(() => {
    singleFlight = new SingleFlight()
  })

  test('when calls with the same key run concurrently, should run the operation once and share the value', async () => {
    const { operation, calls } = controllable<string>()

    const first = singleFlight.run({ key: 'user:1', operation })
    const second = singleFlight.run({ key: 'user:1', operation })
    await Promise.resolve()
    calls[0].resolve('value')

    await expect(Promise.all([first, second])).resolves.toEqual(['value', 'value'])
    expect(calls).toHaveLength(1)
  })

  test('when calls use different keys, should run one operation per key', async () => {
    const { operation, calls } = controllable<string>()

    const first = singleFlight.run({ key: 'user:1', operation })
    const second = singleFlight.run({ key: 'user:2', operation })
    await Promise.resolve()
    calls[0].resolve('one')
    calls[1].resolve('two')

    await expect(Promise.all([first, second])).resolves.toEqual(['one', 'two'])
    expect(calls).toHaveLength(2)
  })

  test('when the operation fails, should reject every waiter with the same error and allow a retry', async () => {
    const { operation, calls } = controllable<string>()
    const failure = new ApiServiceUnavailableException({ message: 'database unavailable' })

    const first = singleFlight.run({ key: 'user:1', operation })
    const second = singleFlight.run({ key: 'user:1', operation })
    await Promise.resolve()
    calls[0].reject(failure)

    await expect(first).rejects.toBe(failure)
    await expect(second).rejects.toBe(failure)

    const retry = singleFlight.run({ key: 'user:1', operation })
    await Promise.resolve()
    calls[1].resolve('value')
    await expect(retry).resolves.toBe('value')
    expect(calls).toHaveLength(2)
  })

  test('when the operation has settled, should run again on the next call (not a cache)', async () => {
    const operation = TestUtils.mockResolvedValueOnce<number>(1).mockResolvedValueOnce(2)

    await expect(singleFlight.run({ key: 'user:1', operation })).resolves.toBe(1)
    await expect(singleFlight.run({ key: 'user:1', operation })).resolves.toBe(2)
    expect(operation).toHaveBeenCalledTimes(2)
  })

  test('when the operation throws synchronously, should reject and release the key', async () => {
    const failure = new ApiInternalServerException({ message: 'sync failure' })
    const throwing = () => {
      throw failure
    }

    await expect(singleFlight.run({ key: 'user:1', operation: throwing })).rejects.toBe(failure)
    await expect(singleFlight.run({ key: 'user:1', operation: () => 'value' })).resolves.toBe('value')
  })

  test('when a key is forgotten, should start a new operation and keep current waiters on the old one', async () => {
    const { operation, calls } = controllable<string>()

    const stale = singleFlight.run({ key: 'user:1', operation })
    singleFlight.forget('user:1')
    const fresh = singleFlight.run({ key: 'user:1', operation })
    await Promise.resolve()
    expect(calls).toHaveLength(2)

    // The old operation settling must not release the key now owned by the fresh one.
    calls[0].resolve('stale')
    await expect(stale).resolves.toBe('stale')
    const joined = singleFlight.run({ key: 'user:1', operation })
    calls[1].resolve('fresh')

    await expect(Promise.all([fresh, joined])).resolves.toEqual(['fresh', 'fresh'])
    expect(calls).toHaveLength(2)
  })

  describe('signal', () => {
    test('when a waiter aborts, should reject only that waiter and keep the operation for the others', async () => {
      const { operation, calls } = controllable<string>()
      const controller = new AbortController()
      const reason = new ApiServiceUnavailableException({ message: 'caller timed out' })

      const aborted = singleFlight.run({ key: 'user:1', operation, signal: controller.signal })
      const other = singleFlight.run({ key: 'user:1', operation })
      await Promise.resolve()

      controller.abort(reason)
      await expect(aborted).rejects.toBe(reason)

      calls[0].resolve('value')
      await expect(other).resolves.toBe('value')
      expect(calls).toHaveLength(1)
    })

    test('when the caller that started the operation aborts, should keep the key so new calls still join', async () => {
      const { operation, calls } = controllable<string>()
      const controller = new AbortController()

      const starter = singleFlight.run({ key: 'user:1', operation, signal: controller.signal })
      await Promise.resolve()
      controller.abort()
      await expect(starter).rejects.toBeDefined()

      const late = singleFlight.run({ key: 'user:1', operation })
      calls[0].resolve('value')

      await expect(late).resolves.toBe('value')
      expect(calls).toHaveLength(1)
    })

    test('when the signal is already aborted, should reject without starting or joining an operation', async () => {
      const { operation, calls } = controllable<string>()
      const reason = new ApiServiceUnavailableException({ message: 'already aborted' })

      await expect(singleFlight.run({ key: 'user:1', operation, signal: AbortSignal.abort(reason) })).rejects.toBe(
        reason
      )
      await Promise.resolve()

      expect(calls).toHaveLength(0)
    })

    test('when the operation settles before the signal aborts, should keep its value', async () => {
      const controller = new AbortController()

      const result = singleFlight.run({ key: 'user:1', operation: () => 'value', signal: controller.signal })
      await expect(result).resolves.toBe('value')

      controller.abort()
      await expect(result).resolves.toBe('value')
    })

    test('when the operation fails, should reject a waiter with a signal with the operation error', async () => {
      const failure = new ApiServiceUnavailableException({ message: 'database unavailable' })
      const controller = new AbortController()

      const result = singleFlight.run({
        key: 'user:1',
        operation: () => Promise.reject(failure),
        signal: controller.signal
      })

      await expect(result).rejects.toBe(failure)
    })
  })

  describe('runDetailed', () => {
    test('when calls share a key, should report the first as started and the next as joined', async () => {
      const { operation, calls } = controllable<string>()

      const first = singleFlight.runDetailed({ key: 'user:1', operation })
      const second = singleFlight.runDetailed({ key: 'user:1', operation })
      await Promise.resolve()
      calls[0].resolve('value')

      await expect(first).resolves.toEqual({ value: 'value', joined: false })
      await expect(second).resolves.toEqual({ value: 'value', joined: true })
      expect(calls).toHaveLength(1)
    })

    test('when the signal is already aborted, should reject without starting an operation', async () => {
      const { operation, calls } = controllable<string>()
      const reason = new ApiServiceUnavailableException({ message: 'already aborted' })

      await expect(
        singleFlight.runDetailed({ key: 'user:1', operation, signal: AbortSignal.abort(reason) })
      ).rejects.toBe(reason)
      await Promise.resolve()

      expect(calls).toHaveLength(0)
    })
  })

  describe('timeout', () => {
    const timeoutError = { name: 'TimeoutError' }

    beforeEach(() => {
      singleFlight = new SingleFlight(20)
    })

    test('when the operation exceeds the timeout, should reject every waiter and abort the operation signal', async () => {
      let received: AbortSignal | undefined
      const operation = (signal: AbortSignal) => {
        received = signal
        return new Promise<string>(() => undefined)
      }

      const first = singleFlight.run({ key: 'user:1', operation })
      const second = singleFlight.run({ key: 'user:1', operation })

      await Promise.all([
        expect(first).rejects.toMatchObject(timeoutError),
        expect(second).rejects.toMatchObject(timeoutError)
      ])
      expect(received?.aborted).toBe(true)
    })

    test('when the operation times out, should release the key and ignore its late result', async () => {
      const { operation, calls } = controllable<string>()

      await expect(singleFlight.run({ key: 'user:1', operation })).rejects.toMatchObject(timeoutError)

      const retry = singleFlight.run({ key: 'user:1', operation })
      await Promise.resolve()
      calls[0].resolve('late')
      calls[1].resolve('fresh')

      await expect(retry).resolves.toBe('fresh')
      expect(calls).toHaveLength(2)
    })

    test('when the operation settles before the timeout, should not abort its signal early', async () => {
      let received: AbortSignal | undefined

      const result = singleFlight.run({
        key: 'user:1',
        operation: (signal) => {
          received = signal
          return 'value'
        }
      })

      await expect(result).resolves.toBe('value')
      expect(received?.aborted).toBe(false)
    })
  })
})
