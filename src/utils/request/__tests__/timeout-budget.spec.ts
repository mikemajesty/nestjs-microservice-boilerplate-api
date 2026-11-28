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
    test('when called outside a request, should return DEPENDENCY_TIMEOUT_MS', () => {
      expect(TimeoutBudget.getDependencyTimeoutMs()).toBe(TimeoutBudget.DEPENDENCY_TIMEOUT_MS)
    })

    test('when the current deadline has less time left than the ceiling, should return the remaining time', () => {
      const deadline = new Deadline(now + 200)

      expect(deadline.run(() => TimeoutBudget.getDependencyTimeoutMs())).toBe(200)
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
})
