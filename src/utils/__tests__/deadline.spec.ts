/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/deadline.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */

import { TestUtils } from '@/utils/test/utils'

import { ApiBadGatewayException } from '../exception'
import { Deadline } from '../request/deadline'

describe(Deadline.name, () => {
  const now = 1_000_000

  beforeEach(() => {
    TestUtils.spyOn(Date, 'now').mockReturnValue(now)
  })

  afterEach(() => {
    TestUtils.restoreMocks()
  })

  describe('fromTimeout', () => {
    test('when created from a timeout, should expire timeoutMs in the future', () => {
      const deadline = Deadline.fromTimeout(5000)

      expect(deadline.expiresAt).toBe(now + 5000)
    })
  })

  describe('fromHeader', () => {
    test('when the header is an epoch in milliseconds, should parse it', () => {
      expect(Deadline.fromHeader('2000000')?.expiresAt).toBe(2_000_000)
    })

    test('when the header is absent, should return undefined', () => {
      expect(Deadline.fromHeader(undefined)).toBeUndefined()
    })

    test.each(['', 'abc', '1.5', '-1', '9007199254740992', ['1000', '2000']])(
      'when the header is %p, should expect an error',
      (value) => {
        expect(() => Deadline.fromHeader(value)).toThrow(ApiBadGatewayException)
      }
    )
  })

  describe('remainingMs', () => {
    test('when expiresAt is in the future, should return the time left', () => {
      const deadline = new Deadline(now + 3000)

      expect(deadline.remainingMs()).toBe(3000)
    })

    test('when expiresAt is in the past, should return zero', () => {
      const deadline = new Deadline(now - 3000)

      expect(deadline.remainingMs()).toBe(0)
    })
  })

  describe('hasExpired', () => {
    test('when there is time remaining, should return false', () => {
      const deadline = new Deadline(now + 1)

      expect(deadline.hasExpired()).toBe(false)
    })

    test('when the remaining time reaches zero, should return true', () => {
      const deadline = new Deadline(now)

      expect(deadline.hasExpired()).toBe(true)
    })
  })

  describe('getTimeoutMs', () => {
    test('when the remaining time is lower than the maximum, should return the remaining time', () => {
      const deadline = new Deadline(now + 1000)

      expect(deadline.getTimeoutMs(5000)).toBe(1000)
    })

    test('when the remaining time is higher than the maximum, should return the maximum', () => {
      const deadline = new Deadline(now + 10_000)

      expect(deadline.getTimeoutMs(5000)).toBe(5000)
    })

    test('when the maximum is very large, should return the remaining time', () => {
      const deadline = new Deadline(now + 200)

      expect(deadline.getTimeoutMs(Number.MAX_SAFE_INTEGER)).toBe(200)
    })
  })

  describe('getCurrent', () => {
    test('when called outside run, should return undefined', () => {
      expect(Deadline.getCurrent()).toBeUndefined()
    })
  })

  describe('run', () => {
    test('when called inside the callback, should expose the deadline to getCurrent', () => {
      const deadline = Deadline.fromTimeout(1000)

      const result = deadline.run(() => {
        return Deadline.getCurrent()
      })

      expect(result).toBe(deadline)
    })

    test('when the callback ends, should not leak the deadline', () => {
      const deadline = Deadline.fromTimeout(1000)

      deadline.run(() => undefined)

      expect(Deadline.getCurrent()).toBeUndefined()
    })

    test('when executions run concurrently, should isolate their deadlines', async () => {
      const outerDeadline = Deadline.fromTimeout(1000)
      const innerDeadline = Deadline.fromTimeout(2000)

      const results = await Promise.all([
        outerDeadline.run(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20))
          return Deadline.getCurrent()
        }),
        innerDeadline.run(async () => {
          await new Promise((resolve) => setTimeout(resolve, 5))
          return Deadline.getCurrent()
        })
      ])

      expect(results[0]).toBe(outerDeadline)
      expect(results[1]).toBe(innerDeadline)
    })

    test('when the callback returns a value, should return it', () => {
      const deadline = Deadline.fromTimeout(1000)

      const result = deadline.run(() => 'ok')

      expect(result).toBe('ok')
    })
  })
})
