/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/timeout-budget.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { TestUtils } from '@/utils/test/utils'

import { Deadline } from '../deadline'
import { TimeoutBudget } from '../timeout-budget'

describe(TimeoutBudget.name, () => {
  const now = 1_000_000

  beforeEach(() => {
    TestUtils.spyOn(Date, 'now').mockReturnValue(now)
  })

  afterEach(() => {
    TestUtils.restoreMocks()
  })

  describe('getDependencyTimeoutMs', () => {
    test('when the remaining time equals the dependency timeout plus the response margin, should return DEPENDENCY_TIMEOUT_MS', () => {
      const deadline = new Deadline(now + TimeoutBudget.DEPENDENCY_TIMEOUT_MS + TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS)

      expect(deadline.run(() => TimeoutBudget.getDependencyTimeoutMs())).toBe(TimeoutBudget.DEPENDENCY_TIMEOUT_MS)
    })

    test('when the remaining time is lower than the response margin, should return 0', () => {
      const deadline = new Deadline(now + TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS - 1)

      expect(deadline.run(() => TimeoutBudget.getDependencyTimeoutMs())).toBe(0)
    })

    test('when called outside a request, should return DEPENDENCY_TIMEOUT_MS', () => {
      expect(TimeoutBudget.getDependencyTimeoutMs()).toBe(TimeoutBudget.DEPENDENCY_TIMEOUT_MS)
    })

    test('when the current deadline has less time left than the ceiling, should return the remaining time minus the response margin', () => {
      const deadline = new Deadline(now + 1_000)

      expect(deadline.run(() => TimeoutBudget.getDependencyTimeoutMs())).toBe(
        1_000 - TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS
      )
    })

    test('when the time left is within the response margin, should return 0', () => {
      const deadline = new Deadline(now + TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS)

      expect(deadline.run(() => TimeoutBudget.getDependencyTimeoutMs())).toBe(0)
    })

    test('when the current deadline has more time left than the ceiling, should return DEPENDENCY_TIMEOUT_MS', () => {
      const deadline = new Deadline(now + TimeoutBudget.DEPENDENCY_TIMEOUT_MS + 5_000)

      expect(deadline.run(() => TimeoutBudget.getDependencyTimeoutMs())).toBe(TimeoutBudget.DEPENDENCY_TIMEOUT_MS)
    })

    test('when the current deadline has expired, should return 0', () => {
      const deadline = new Deadline(now - 1)

      expect(deadline.run(() => TimeoutBudget.getDependencyTimeoutMs())).toBe(0)
    })
  })

  describe('getPropagatedDeadline', () => {
    test('when propagating a deadline downstream, should discount the response margin', () => {
      const deadline = new Deadline(now + 1_000)

      expect(TimeoutBudget.getPropagatedDeadline(deadline)).toBe(
        deadline.expiresAt - TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS
      )
    })
  })

  describe('getDependencyRemainingMs', () => {
    test('when the deadline has enough time left, should return the remaining time minus the response margin', () => {
      const deadline = new Deadline(now + 1_000)

      expect(TimeoutBudget.getDependencyRemainingMs(deadline)).toBe(1_000 - TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS)
    })

    test('when the remaining time equals the response margin, should return 0', () => {
      const deadline = new Deadline(now + TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS)

      expect(TimeoutBudget.getDependencyRemainingMs(deadline)).toBe(0)
    })

    test('when the remaining time is lower than the response margin, should return 0', () => {
      const deadline = new Deadline(now + TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS - 1)

      expect(TimeoutBudget.getDependencyRemainingMs(deadline)).toBe(0)
    })

    test('when the deadline has expired, should return 0', () => {
      const deadline = new Deadline(now - 1)

      expect(TimeoutBudget.getDependencyRemainingMs(deadline)).toBe(0)
    })
  })
})
