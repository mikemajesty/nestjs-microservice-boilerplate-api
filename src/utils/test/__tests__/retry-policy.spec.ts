import { channel } from 'node:diagnostics_channel'

import { RetryPolicyTestUtils } from '../retry-policy'

describe(RetryPolicyTestUtils.name, () => {
  test('captures retry events only for each concurrent instance', async () => {
    const eventChannelName = 'nestjs:resilience:retry:test-isolation'
    const eventChannel = channel(eventChannelName)
    const firstObserver = new RetryPolicyTestUtils({ channelName: eventChannelName, policyName: 'test-policy' })
    const secondObserver = new RetryPolicyTestUtils({ channelName: eventChannelName, policyName: 'test-policy' })

    const publishRetry = (attempt: number) => {
      eventChannel.publish({
        type: 'retry',
        policy: 'test-policy',
        attempt,
        delayMs: 1,
        error: undefined
      })
    }

    const [firstEvents, secondEvents] = await Promise.all([
      firstObserver.captureRetryEvents(async (events) => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        publishRetry(1)
        return events
      }),
      secondObserver.captureRetryEvents(async (events) => {
        await Promise.resolve()
        publishRetry(2)
        return events
      })
    ])

    expect(firstEvents.map(({ attempt }) => attempt)).toEqual([1])
    expect(secondEvents.map(({ attempt }) => attempt)).toEqual([2])
  })
})
