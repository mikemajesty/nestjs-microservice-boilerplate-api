import { channel } from 'node:diagnostics_channel'

import { asyncScheduler, Observable, observeOn, share } from 'rxjs'

import { ApiInternalServerException } from '@/utils/exception'

import type { ILoggerAdapter } from '../logger'
import { ICircuitBreakerHttpEvents } from './adapter'
import type { CircuitBreakerEvent } from './types'

export class CircuitBreakerHttpEvents extends ICircuitBreakerHttpEvents {
  constructor(private readonly logger: ILoggerAdapter) {
    super()
  }
  private readonly breakerNames = new Map<string, string>()

  readonly events$ = new Observable<CircuitBreakerEvent>((subscriber) => {
    const channels = CHANNEL_NAMES.map((name) => channel(name))

    const listener = (message: unknown) => {
      try {
        const event = this.toPublicEvent(message)
        if (event) subscriber.next(event)
      } catch (error) {
        this.logger.error(
          new ApiInternalServerException({
            message: 'Failed to process circuit breaker event',
            metadata: {
              cause: error,
              code: `CIRCUIT_BREAKER_EVENT_PROCESSING_FAILED`
            }
          })
        )
      }
    }

    channels.forEach((c) => c.subscribe(listener))
    return () => channels.forEach((c) => c.unsubscribe(listener))
  }).pipe(share(), observeOn(asyncScheduler))

  registerBreaker(policyName: string, publicName: string): void {
    this.breakerNames.set(policyName, publicName)
  }

  unregisterBreaker(policyName: string): void {
    this.breakerNames.delete(policyName)
  }

  private toPublicEvent(message: unknown): CircuitBreakerEvent | undefined {
    if (!isRawCircuitBreakerEvent(message)) return undefined

    const publicName = this.breakerNames.get(message.policy)
    if (!publicName) {
      this.logger.debug({
        message: `Ignoring event from unregistered policy "${message.policy}"`,
        metadata: {
          operation: `${this.constructor.name}.toPublicEvent`
        }
      })
      return undefined
    }

    return CIRCUIT_EVENT_MAPPERS.get(message.type)?.(message, publicName)
  }
}

const CHANNEL_PREFIX = 'nestjs:resilience:'

const mapCircuitOpen: CircuitEventMapper = (event, name) => {
  if (event.to !== 'open' || !isOneOf(event.from, ['closed', 'half-open'] as const)) return undefined
  return { type: 'circuit-open', name, from: event.from, to: 'open' }
}

const mapCircuitHalfOpen: CircuitEventMapper = (event, name) => {
  if (event.from !== 'open' || event.to !== 'half-open') return undefined
  return { type: 'circuit-half-open', name, from: 'open', to: 'half-open' }
}

const mapCircuitClosed: CircuitEventMapper = (event, name) => {
  if (event.to !== 'closed' || !isOneOf(event.from, ['open', 'half-open'] as const)) return undefined
  return { type: 'circuit-closed', name, from: event.from, to: 'closed' }
}

const mapCircuitRejected: CircuitEventMapper = (event, name) => {
  const { retryAfterMs } = event
  if (typeof retryAfterMs !== 'number' || !Number.isFinite(retryAfterMs) || retryAfterMs < 0) return undefined
  return { type: 'circuit-rejected', name, retryAfterMs }
}

const CIRCUIT_EVENT_MAPPERS = new Map<string, CircuitEventMapper>([
  ['circuit-open', mapCircuitOpen],
  ['circuit-half-open', mapCircuitHalfOpen],
  ['circuit-closed', mapCircuitClosed],
  ['circuit-rejected', mapCircuitRejected]
])

const CHANNEL_NAMES = [...CIRCUIT_EVENT_MAPPERS.keys()].map((type) => `${CHANNEL_PREFIX}${type}`)

type RawCircuitBreakerEvent = {
  type: string
  policy: string
  from?: unknown
  to?: unknown
  retryAfterMs?: unknown
}
type CircuitEventMapper = (event: RawCircuitBreakerEvent, name: string) => CircuitBreakerEvent | undefined

const isRawCircuitBreakerEvent = (message: unknown): message is RawCircuitBreakerEvent =>
  typeof message === 'object' &&
  message !== null &&
  'type' in message &&
  typeof message.type === 'string' &&
  'policy' in message &&
  typeof message.policy === 'string'

const isOneOf = <T extends string>(value: unknown, allowed: readonly T[]): value is T => allowed.includes(value as T)
