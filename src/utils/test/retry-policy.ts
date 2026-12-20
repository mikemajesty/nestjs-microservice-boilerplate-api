import { AsyncLocalStorage } from 'node:async_hooks'
import { channel } from 'node:diagnostics_channel'

import type { ResilienceRetryEvent } from '@nestjs/resilience'

export class RetryPolicyTestUtils {
  private readonly retryEventsChannel: ReturnType<typeof channel>
  private readonly captureContext = new AsyncLocalStorage<symbol>()
  private readonly policyName: string

  constructor({ channelName, policyName }: RetryPolicyParams) {
    this.retryEventsChannel = channel(channelName)
    this.policyName = policyName
  }

  async captureRetryEvents<T>(run: (events: ResilienceRetryEvent[]) => Promise<T>): Promise<T> {
    const events: ResilienceRetryEvent[] = []
    const captureId = Symbol(this.policyName)
    const listener = (message: unknown) => {
      if (this.captureContext.getStore() !== captureId) return

      const event = message as ResilienceRetryEvent
      if (event.policy === this.policyName) events.push(event)
    }

    this.retryEventsChannel.subscribe(listener)
    try {
      return await this.captureContext.run(captureId, () => run(events))
    } finally {
      this.retryEventsChannel.unsubscribe(listener)
    }
  }
}

export type RetryPolicyParams = { channelName: string; policyName: string }
