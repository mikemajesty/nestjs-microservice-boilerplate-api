/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/http.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { channel } from 'node:diagnostics_channel'

import { asyncScheduler, Observable, observeOn, share } from 'rxjs'

import { ICircuitBreakerHttpEvents } from './adapter'
import type { CircuitBreakerEvent } from './types'

const CIRCUIT_BREAKER_EVENT_TYPES = ['open', 'half-open', 'closed', 'rejected'] as const

type RawCircuitBreakerEvent = {
  type: string
  policy: string
  from?: unknown
  to?: unknown
  retryAfterMs?: unknown
}
type CircuitEventMapper = (event: RawCircuitBreakerEvent, name: string) => CircuitBreakerEvent | undefined

const isRawCircuitBreakerEvent = (message: unknown): message is RawCircuitBreakerEvent => {
  if (typeof message !== 'object' || message === null) return false
  return (
    'type' in message && typeof message.type === 'string' && 'policy' in message && typeof message.policy === 'string'
  )
}

const mapCircuitOpen: CircuitEventMapper = (event, name) => {
  if (event.to !== 'open' || (event.from !== 'closed' && event.from !== 'half-open')) return undefined
  return { type: 'circuit-open', name, from: event.from, to: 'open' }
}

const mapCircuitHalfOpen: CircuitEventMapper = (event, name) => {
  if (event.from !== 'open' || event.to !== 'half-open') return undefined
  return { type: 'circuit-half-open', name, from: 'open', to: 'half-open' }
}

const mapCircuitClosed: CircuitEventMapper = (event, name) => {
  if (event.to !== 'closed' || (event.from !== 'open' && event.from !== 'half-open')) return undefined
  return { type: 'circuit-closed', name, from: event.from, to: 'closed' }
}

const mapCircuitRejected: CircuitEventMapper = (event, name) => {
  if (typeof event.retryAfterMs !== 'number') return undefined
  return { type: 'circuit-rejected', name, retryAfterMs: event.retryAfterMs }
}

const CIRCUIT_EVENT_MAPPERS: Record<string, CircuitEventMapper> = {
  'circuit-open': mapCircuitOpen,
  'circuit-half-open': mapCircuitHalfOpen,
  'circuit-closed': mapCircuitClosed,
  'circuit-rejected': mapCircuitRejected
}

/** Adapts Resilience diagnostics events to the HTTP breaker event contract. */
export class CircuitBreakerHttpEvents extends ICircuitBreakerHttpEvents {
  private readonly breakerNames = new Map<string, string>()

  /** Shared, lazy stream; diagnostics listeners exist only while consumers subscribe. */
  readonly events$ = new Observable<CircuitBreakerEvent>((subscriber) => {
    const channels = CIRCUIT_BREAKER_EVENT_TYPES.map((type) => channel(`nestjs:resilience:circuit-${type}`))
    const listener = (message: unknown) => {
      const event = this.toPublicEvent(message)
      if (event) subscriber.next(event)
    }

    channels.forEach((eventChannel) => eventChannel.subscribe(listener))
    return () => channels.forEach((eventChannel) => eventChannel.unsubscribe(listener))
  }).pipe(share(), observeOn(asyncScheduler))

  registerBreaker(policyName: string, publicName: string): void {
    this.breakerNames.set(policyName, publicName)
  }

  private toPublicEvent(message: unknown): CircuitBreakerEvent | undefined {
    if (!isRawCircuitBreakerEvent(message)) return undefined
    const publicName = this.breakerNames.get(message.policy)
    if (!publicName) return undefined
    return CIRCUIT_EVENT_MAPPERS[message.type]?.(message, publicName)
  }
}
