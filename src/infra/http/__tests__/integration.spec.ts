/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/http.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { CircuitBreakerPolicy } from '@nestjs/resilience'
import axios from 'axios'

import { CustomAxiosError } from '@/utils/axios'
import { ByteSize } from '@/utils/byte-size'
import type { ParametersType } from '@/utils/exception'
import {
  ApiBadGatewayException,
  ApiBadRequestException,
  ApiConflictException,
  ApiForbiddenException,
  ApiInternalServerException,
  ApiNotFoundException,
  ApiPayloadTooLargeException,
  ApiRequestCancelledException,
  ApiServiceUnavailableException,
  ApiTimeoutException,
  ApiUnauthorizedException,
  ApiUnprocessableEntityException,
  BaseException
} from '@/utils/exception'
import { CORRELATION_ID_HEADER } from '@/utils/request'
import type { RequestContext } from '@/utils/request/context'
import { RequestContextStore } from '@/utils/request/context'
import { Deadline } from '@/utils/request/deadline'
import { TimeoutBudget } from '@/utils/request/timeout-budget'
import { Schema } from '@/utils/schema'
import { MockInfraUtils } from '@/utils/test'
import { ScriptedHttpServer } from '@/utils/test/server'
import { TestUtils } from '@/utils/test/utils'

import type { ICircuitBreakerHttpEvents, IHttpAdapter } from '../adapter'
import { CircuitBreakerHttpEvents } from '../circuit-breaker-events'
import { HttpBuilder } from '../http-builder'
import { HttpResilienceService } from '../service'
import type { CircuitBreakerEvent, HttpFallbackInput } from '../types'

/**
 * Local HTTP server with scripted replies. Every request consumes the next reply in the
 * queue and falls back to `fallback` once the queue is empty, so a test can describe
 * sequences like "503, 503, 200" and count how many attempts actually reached the server.
 */
// Network/timer scheduling noise allowed on top of time assertions.
const TIMING_TOLERANCE_MS = 250

describe(HttpResilienceService.name, () => {
  const server = new ScriptedHttpServer()
  const loggerService = MockInfraUtils.Logger()

  let http: IHttpAdapter
  let circuitBreakerEvents: CircuitBreakerHttpEvents

  beforeAll(async () => {
    await server.start()
  })

  beforeEach(() => {
    TestUtils.clearMocks()
    circuitBreakerEvents = new CircuitBreakerHttpEvents(loggerService)
    http = new HttpResilienceService({ loggerService, circuitBreakerEvents })
    TestUtils.spyOn(Math, 'random').mockReturnValue(0)
  })

  afterEach(() => {
    TestUtils.restoreMocks()
    server.reset()
  })

  afterAll(async () => {
    await server.close()
  })

  const withCircuitBreakerEvents = async <T>(run: (events: CircuitBreakerEvent[]) => Promise<T>): Promise<T> => {
    const publicEvents: ICircuitBreakerHttpEvents = circuitBreakerEvents
    const events: CircuitBreakerEvent[] = []
    const subscription = publicEvents.events$.subscribe((event) => events.push(event))
    try {
      return await run(events)
    } finally {
      subscription.unsubscribe()
    }
  }

  const waitFor = async (condition: () => boolean, description: string): Promise<void> => {
    const expiresAt = Date.now() + 2_000
    while (!condition() && Date.now() < expiresAt) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    if (!condition()) throw TestUtils.thirdPartyError(`Timed out waiting for ${description}`)
  }

  describe(`when using resilience edge cases`, () => {
    test('when fallback timeoutMs exceeds the Node timer limit, should reject the configuration', () => {
      const handler = () => ({ id: 1 })

      expect(() => http.request().get(server.url).fallback({ handler, timeoutMs: 2_147_483_648 })).toThrow(
        ApiInternalServerException
      )
    })

    test('when an inline recordIf is used twice, should report a config conflict', async () => {
      const call = () =>
        http
          .request()
          .get(server.url)
          .circuitBreaker({ name: 'inline-record-if', recordIf: () => true })
          .execute()

      await call()

      const error = await captureError(call())

      expect(error.Medatada.code).toBe('HTTP_CIRCUIT_BREAKER_CONFIG_CONFLICT')
    })

    test('when a POST with retry fails with 503, currently repeats it', async () => {
      server.replyWith({ status: 503, headers: { 'retry-after': '0' } })

      await http
        .request()
        .post(server.url, { amount: 10 })
        .retry({ retries: 1, retryStatusCodes: [503] })
        .execute()

      expect(server.attempts.map((attempt) => attempt.method)).toEqual(['POST', 'POST'])
    })

    test('when Retry-After does not fit the budget safely, should not retry earlier than requested', async () => {
      server.alwaysReply({ status: 503, headers: { 'retry-after': '1' } })

      await captureError(
        http
          .request()
          .get(server.url)
          .retry({ retries: 1, retryStatusCodes: [503], retryBudgetMs: 1_100 })
          .execute()
      )

      expect(server.attempts).toHaveLength(1)
    })

    test('when a request with authorization fails, should not expose the token in the error', async () => {
      server.alwaysReply({ status: 500 })

      const error = await captureError(
        http.request().get(server.url).header('authorization', 'Bearer secret-token-123').execute()
      )

      expect(JSON.stringify(error.Medatada)).not.toContain('secret-token-123')
    })
  })

  describe('retry conditions', () => {
    test('when .retry() is not configured, should not retry by default (opt-in)', async () => {
      server.alwaysReply({ status: 503 })

      const error = await captureError(http.request().get(server.url).execute())

      expect(error.statusCode).toBe(503)
      expect(server.attempts).toHaveLength(1)
    })

    test('when a POST is executed without .retry(), should not retry even on a retryable status', async () => {
      server.alwaysReply({ status: 503 })

      const error = await captureError(http.request().post(server.url, { name: 'john' }).execute())

      expect(error.statusCode).toBe(503)
      expect(server.attempts).toHaveLength(1)
    })

    test('when a default retryable status persists, should retry until exhausted and convert the final error', async () => {
      server.alwaysReply({ status: 503, body: { message: 'upstream unavailable' } })

      const error = await captureError(http.request().get(server.url).retry({ retries: 2 }).execute())

      expect(server.attempts).toHaveLength(3)
      expect(error).toBeInstanceOf(BaseException)
      expect(error.statusCode).toBe(503)
      expect(error.message).toBe('upstream unavailable')
    })

    test('when a status is outside the retryable list, should not retry', async () => {
      server.alwaysReply({ status: 400 })

      const error = await captureError(http.request().get(server.url).retry({ retries: 3 }).execute())

      expect(error.statusCode).toBe(400)
      expect(server.attempts).toHaveLength(1)
    })

    test('when a retry attempt exceeds the remaining inbound deadline, should abort it', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(0.1)

      server.replyWith({ status: 503, delayMs: 100 }).alwaysReply({ status: 200, delayMs: 2000 })

      const deadlineMs = 1000

      const { result: error, elapsedMs } = await measure(() =>
        Deadline.fromTimeout(deadlineMs).run(() =>
          captureError(http.request().get(server.url).retry({ retries: 3 }).execute())
        )
      )

      expect(server.attempts).toHaveLength(2)
      expect(error.statusCode).toBe(408)
      expect(elapsedMs).toBeLessThan(deadlineMs + TIMING_TOLERANCE_MS)
    })

    test('when retryStatusCodes is configured on the request, should use it instead of the default list', async () => {
      server.replyWith({ status: 418 }, { status: 503 })

      const error = await captureError(
        http
          .request()
          .get(server.url)
          .retry({ retries: 3, retryStatusCodes: [418] })
          .execute()
      )

      expect(error.statusCode).toBe(503)
      expect(server.attempts).toHaveLength(2)
    })

    test('when a retry succeeds, should resolve with the successful response', async () => {
      server.replyWith({ status: 503 }, { status: 502 }).alwaysReply({ status: 200, body: { id: 1 } })

      const result = await http.request().get<{ id: number }>(server.url).retry({ retries: 3 }).execute()

      expect(result).toEqual({ id: 1 })
      expect(server.attempts).toHaveLength(3)
    })

    test('when the caller cancels during retry backoff, should not start another attempt', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(0.1)
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true } })
      const controller = new AbortController()

      const { result: error, elapsedMs } = await measure(() => {
        const execution = http
          .request()
          .get(server.url, { signal: controller.signal })
          .retry({ retries: 2, retryBudgetMs: 1000 })
          .execute()

        setTimeout(() => controller.abort(), 40)

        return captureError(execution)
      })

      expect(error).toBeInstanceOf(BaseException)
      expect(server.attempts).toHaveLength(1)
      expect(elapsedMs).toBeLessThan(150)
    })

    test.each([0, -1, Number.NaN, Infinity])(
      'when retryBudgetMs is invalid (%s), should reject the configuration',
      (retryBudgetMs) => {
        expect(() => http.request().get(server.url).retry({ retries: 1, retryBudgetMs })).toThrow(
          ApiInternalServerException
        )
      }
    )

    test.each([99, 600, 418.5, Number.NaN])(
      'when retryStatusCodes contains an invalid status (%s), should reject the configuration',
      (status) => {
        expect(() =>
          http
            .request()
            .get(server.url)
            .retry({ retries: 1, retryStatusCodes: [status] })
        ).toThrow(ApiInternalServerException)
      }
    )

    test('when retryStatusCodes is empty, should not retry HTTP status errors', async () => {
      server.alwaysReply({ status: 503 })

      const error = await captureError(
        http.request().get(server.url).retry({ retries: 2, retryStatusCodes: [] }).execute()
      )

      expect(error.statusCode).toBe(503)
      expect(server.attempts).toHaveLength(1)
    })

    test('when retryStatusCodes is empty, should still retry network errors', async () => {
      server.replyWith({ destroySocket: true }).alwaysReply({ status: 200, body: { ok: true } })

      const result = await http.request().get(server.url).retry({ retries: 1, retryStatusCodes: [] }).execute()

      expect(result).toEqual({ ok: true })
      expect(server.attempts).toHaveLength(2)
    })

    test('when a retry is scheduled, should log it once with the delay', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true } })

      await http.request().get(server.url).retry({ retries: 1 }).execute()

      const retryLogs = jest
        .mocked(loggerService.warn)
        .mock.calls.filter(([log]) => String(log?.message).startsWith('Retry scheduled'))
      expect(retryLogs).toHaveLength(1)
      expect(retryLogs[0][0]).toMatchObject({
        message: 'Retry scheduled: attempt 1',
        metadata: { code: 'HTTP_RETRY_SCHEDULED', delayMs: expect.any(Number), status: 503, method: 'GET' }
      })
    })

    test('when a retry is logged, should not leak request headers or body in the cause', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true } })

      await http
        .request()
        .post(server.url, { password: 'secret-password' })
        .header('authorization', 'Bearer secret-token')
        .retry({ retries: 1 })
        .execute()

      const retryLog = jest
        .mocked(loggerService.warn)
        .mock.calls.find(([log]) => String(log?.message).startsWith('Retry scheduled'))?.[0]
      expect(retryLog?.metadata?.cause).toMatchObject({ name: 'AxiosError', message: expect.any(String) })
      expect(JSON.stringify(retryLog)).not.toMatch(/secret-token|secret-password/)
    })

    test('when the connection resets, should retry the request', async () => {
      server.replyWith({ destroySocket: true }).alwaysReply({ status: 200, body: { ok: true } })

      const result = await http.request().get(server.url).retry({ retries: 1 }).execute()

      expect(result).toEqual({ ok: true })
      expect(server.attempts).toHaveLength(2)
    })

    test('when retrying a POST request, should resend its body and content type', async () => {
      server.replyWith({ status: 503 }, { status: 503 }).alwaysReply({ status: 201, body: { id: 'abc' } })
      const payload = { name: 'john', tags: ['a', 'b'] }

      const result = await http.request().post(server.url, payload).retry({ retries: 2 }).execute()

      expect(result).toEqual({ id: 'abc' })
      expect(server.attempts).toHaveLength(3)
      server.attempts.forEach((attempt) => {
        expect(attempt.method).toBe('POST')
        expect(attempt.headers['content-type']).toContain('application/json')
        expect(JSON.parse(attempt.body)).toEqual(payload)
      })
    })

    test('when retrying a request with propagated and custom headers, should resend those headers', async () => {
      server.alwaysReply({ status: 503 })
      const context = { correlationId: 'correlationId-retry', authorization: 'Bearer token' }

      await RequestContextStore.run(context, () =>
        captureError(
          http
            .request()
            .get(server.url)
            .header('x-custom', 'custom')
            .propagateAuthorization()
            .retry({ retries: 2 })
            .execute()
        )
      )

      expect(server.attempts).toHaveLength(3)
      server.attempts.forEach((attempt) => {
        expect(attempt.headers[CORRELATION_ID_HEADER]).toBe('correlationId-retry')
        expect(attempt.headers.authorization).toBe('Bearer token')
        expect(attempt.headers['x-custom']).toBe('custom')
      })
    })

    test('when an attempt exceeds the remaining inbound deadline, should abort it', async () => {
      server.alwaysReply({ status: 200, delayMs: 2000 })

      const deadlineMs = 1000

      const { result: error, elapsedMs } = await measure(() =>
        Deadline.fromTimeout(deadlineMs).run(() => captureError(http.request().get(server.url).execute()))
      )

      expect(server.attempts).toHaveLength(1)
      expect(error.statusCode).toBe(408)
      expect(elapsedMs).toBeLessThan(deadlineMs + TIMING_TOLERANCE_MS)
    })

    test('when the next retry delay exceeds the remaining inbound deadline budget, should preserve the upstream error', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(1)

      // Answers before the attempt timeout (deadline minus the response margin).
      server.replyWith({ status: 503, delayMs: 600 }).alwaysReply({ status: 200 })
      const deadlineMs = 1000

      const { result: error, elapsedMs } = await measure(() =>
        Deadline.fromTimeout(deadlineMs).run(() =>
          captureError(http.request().get(server.url).retry({ retries: 3 }).execute())
        )
      )

      expect(server.attempts).toHaveLength(1)
      expect(error.statusCode).toBe(503)
      expect(elapsedMs).toBeLessThan(deadlineMs + TIMING_TOLERANCE_MS)
    })

    test('when an attempt hits the client timeout, should retry the request', async () => {
      server.replyWith({ status: 200, delayMs: 1000 }).alwaysReply({ status: 200, body: { ok: true } })

      const result = await http.request().get(server.url).timeout(300).retry({ retries: 1 }).execute()

      expect(result).toEqual({ ok: true })
      expect(server.attempts).toHaveLength(2)
    })

    test('when the same builder is executed more than once, should not leak retry state', async () => {
      server.alwaysReply({ status: 503 })
      const request = http.request().get(server.url).retry({ retries: 2 })

      await captureError(request.execute())
      await captureError(request.execute())

      expect(server.attempts).toHaveLength(6)
    })
  })

  describe('circuit breaker', () => {
    test('when failures reach the configured threshold, should open and reject later calls without contacting the server', async () => {
      server
        .replyWith({ status: 503 }, { status: 200, body: { ok: true } })
        .alwaysReply({ status: 200, body: { ok: true } })
      const options = { name: 'catalog-api', minimumCalls: 2, failureRateThreshold: 50, openDuration: 2_000 }

      await withCircuitBreakerEvents(async (events) => {
        const firstError = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        expect(firstError.statusCode).toBe(503)

        await expect(http.request().get(server.url).circuitBreaker(options).execute()).resolves.toEqual({ ok: true })
        await waitFor(() => events.length === 1, 'the circuit-open event')
        expect(events[0]).toEqual({
          type: 'circuit-open',
          name: options.name,
          from: 'closed',
          to: 'open'
        })

        const rejected = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        expect(rejected).toBeInstanceOf(ApiServiceUnavailableException)
        expect(rejected.statusCode).toBe(503)
        expect(rejected.Medatada).toMatchObject({
          code: 'CIRCUIT_OPEN',
          policy: options.name,
          retryAfterMs: expect.any(Number)
        })
        await waitFor(() => events.length === 2, 'the circuit-rejected event')
        expect(events[1]).toMatchObject({ type: 'circuit-rejected', name: options.name })
        expect(events[1].type === 'circuit-rejected' && events[1].retryAfterMs).toBeGreaterThan(0)
      })

      expect(server.attempts).toHaveLength(2)
    })

    test('when the failure rate is below the threshold, should keep the circuit closed', async () => {
      server.replyWith(
        { status: 503 },
        { status: 200, body: { ok: true } },
        { status: 200, body: { ok: true } },
        { status: 200, body: { ok: true } }
      )
      const options = { name: 'below-threshold', minimumCalls: 4, failureRateThreshold: 50 }

      await withCircuitBreakerEvents(async (events) => {
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await expect(http.request().get(server.url).circuitBreaker(options).execute()).resolves.toEqual({ ok: true })
        await expect(http.request().get(server.url).circuitBreaker(options).execute()).resolves.toEqual({ ok: true })
        await expect(http.request().get(server.url).circuitBreaker(options).execute()).resolves.toEqual({ ok: true })
        await new Promise((resolve) => setTimeout(resolve, 15))
        expect(events).toEqual([])
      })

      expect(server.attempts).toHaveLength(4)
      await expect(http.request().get(server.url).circuitBreaker(options).execute()).resolves.toEqual({ ok: true })
      expect(server.attempts).toHaveLength(5)
    })

    test.each([400, 404, 422])(
      'when upstream returns ordinary client error %i, should not count it as a breaker failure',
      async (status) => {
        server.alwaysReply({ status })
        const options = { name: `client-error-${status}`, minimumCalls: 1, failureRateThreshold: 100 }

        await withCircuitBreakerEvents(async (events) => {
          const firstError = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
          const secondError = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
          expect(firstError.statusCode).toBe(status)
          expect(secondError.statusCode).toBe(status)
          await new Promise((resolve) => setTimeout(resolve, 15))
          expect(events).toEqual([])
        })

        expect(server.attempts).toHaveLength(2)
      }
    )

    test.each([408, 429, 500, 503])(
      'when upstream returns dependency failure status %i, should count it toward opening the breaker',
      async (status) => {
        server.alwaysReply({ status })
        const options = {
          name: `dependency-failure-${status}`,
          minimumCalls: 1,
          failureRateThreshold: 100,
          openDuration: 2_000
        }

        await withCircuitBreakerEvents(async (events) => {
          await captureError(http.request().get(server.url).circuitBreaker(options).execute())
          const rejected = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
          expect(rejected.Medatada.code).toBe('CIRCUIT_OPEN')
          await waitFor(() => events.length === 2, 'failure and rejection events')
          expect(events.map(({ type }) => type)).toEqual(['circuit-open', 'circuit-rejected'])
        })

        expect(server.attempts).toHaveLength(1)
      }
    )

    test('when the upstream resets the connection, should count the network error as a failure', async () => {
      server.alwaysReply({ destroySocket: true })
      const options = { name: 'network-failure', minimumCalls: 1, failureRateThreshold: 100, openDuration: 2_000 }

      await withCircuitBreakerEvents(async (events) => {
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        const rejected = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        expect(rejected.Medatada.code).toBe('CIRCUIT_OPEN')
        await waitFor(() => events.length === 2, 'network failure and rejection events')
        expect(events.map(({ type }) => type)).toEqual(['circuit-open', 'circuit-rejected'])
      })

      expect(server.attempts).toHaveLength(1)
    })

    test('when a client status is explicitly retryable, should retry without counting it as a breaker failure', async () => {
      server.alwaysReply({ status: 400 })
      const options = { name: 'retry-vs-breaker-filter', minimumCalls: 1, failureRateThreshold: 100 }

      await withCircuitBreakerEvents(async (events) => {
        const error = await captureError(
          http
            .request()
            .get(server.url)
            .circuitBreaker(options)
            .retry({ retries: 1, retryStatusCodes: [400] })
            .execute()
        )
        expect(error.statusCode).toBe(400)
        await new Promise((resolve) => setTimeout(resolve, 15))
        expect(events).toEqual([])
      })

      expect(server.attempts).toHaveLength(2)
    })

    test('when retryStatusCodes excludes a breaker failure status, should open without retrying', async () => {
      server.alwaysReply({ status: 503 })
      const options = { name: 'breaker-independent-retry-filter', minimumCalls: 1, failureRateThreshold: 100 }

      await withCircuitBreakerEvents(async (events) => {
        const error = await captureError(
          http.request().get(server.url).circuitBreaker(options).retry({ retries: 3, retryStatusCodes: [] }).execute()
        )
        expect(error.statusCode).toBe(503)
        const rejected = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        expect(rejected.Medatada.code).toBe('CIRCUIT_OPEN')
        await waitFor(() => events.length === 2, 'breaker events despite disabled status retry')
        expect(events.map(({ type }) => type)).toEqual(['circuit-open', 'circuit-rejected'])
      })

      expect(server.attempts).toHaveLength(1)
    })

    test('when the count window rolls forward, should evict outcomes outside the window', async () => {
      server
        .replyWith({ status: 200, body: { ok: true } }, { status: 503 }, { status: 503 })
        .alwaysReply({ status: 200, body: { ok: true } })
      const options = {
        name: 'count-window',
        minimumCalls: 2,
        failureRateThreshold: 100,
        slidingWindow: { type: 'count' as const, size: 2 }
      }

      await withCircuitBreakerEvents(async (events) => {
        await expect(http.request().get(server.url).circuitBreaker(options).execute()).resolves.toEqual({ ok: true })
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())

        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await waitFor(() => events.length === 1, 'the count-window circuit-open event')
        expect(events[0]).toMatchObject({ type: 'circuit-open', name: options.name })
      })

      expect(server.attempts).toHaveLength(3)
    })

    test('when a time-window outcome expires, should exclude it from the failure rate', async () => {
      server.alwaysReply({ status: 503 })
      const options = {
        name: 'time-window',
        minimumCalls: 2,
        failureRateThreshold: 100,
        slidingWindow: { type: 'time' as const, size: 200 }
      }

      await withCircuitBreakerEvents(async (events) => {
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await new Promise((resolve) => setTimeout(resolve, 250))
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await new Promise((resolve) => setTimeout(resolve, 15))
        expect(events).toEqual([])
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await waitFor(() => events.length === 1, 'the time-window circuit-open event')
        expect(events[0]).toMatchObject({ type: 'circuit-open', name: options.name })
      })

      expect(server.attempts).toHaveLength(3)
    })

    test('when calls share a name, should share breaker state while a different name stays isolated', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true } })
      const shared = { name: 'shared-api', minimumCalls: 1, failureRateThreshold: 100, openDuration: 2_000 }
      const independent = { ...shared, name: 'independent-api' }

      await withCircuitBreakerEvents(async (events) => {
        await captureError(http.request().get(server.url).circuitBreaker(shared).execute())
        const rejected = await captureError(http.request().post(server.url, {}).circuitBreaker(shared).execute())
        expect(rejected.Medatada.code).toBe('CIRCUIT_OPEN')
        await expect(http.request().get(server.url).circuitBreaker(independent).execute()).resolves.toEqual({
          ok: true
        })
        const separateService = new HttpResilienceService({ loggerService })
        await expect(separateService.request().get(server.url).circuitBreaker(shared).execute()).resolves.toEqual({
          ok: true
        })
        await waitFor(() => events.length === 2, 'shared and isolated breaker events')
        expect(events.map(({ name }) => name)).toEqual([shared.name, shared.name])
      })

      expect(server.attempts).toHaveLength(3)
    })

    test('when a breaker name is reused with conflicting options, should reject before sending the request', async () => {
      server.alwaysReply({ status: 200 })
      await http.request().get(server.url).circuitBreaker({ name: 'conflict', minimumCalls: 1 }).execute()

      const error = await captureError(
        http.request().get(server.url).circuitBreaker({ name: 'conflict', minimumCalls: 2 }).execute()
      )

      expect(error).toBeInstanceOf(ApiInternalServerException)
      expect(error.Medatada.code).toBe('HTTP_CIRCUIT_BREAKER_CONFIG_CONFLICT')
      expect(server.attempts).toHaveLength(1)
    })

    test('when durations have equivalent normalized values, should reuse the named breaker', async () => {
      server.alwaysReply({ status: 200 })
      await http
        .request()
        .get(server.url)
        .circuitBreaker({ name: 'normalized-duration', openDuration: '500ms' })
        .execute()
      await http.request().get(server.url).circuitBreaker({ name: 'normalized-duration', openDuration: 500 }).execute()
      expect(server.attempts).toHaveLength(2)
    })

    test('when an open circuit reaches openDuration, should allow a successful half-open probe to close it', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true } })
      const options = { name: 'half-open-success', minimumCalls: 1, failureRateThreshold: 100, openDuration: 50 }

      await withCircuitBreakerEvents(async (events) => {
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await new Promise((resolve) => setTimeout(resolve, 75))
        await expect(http.request().get(server.url).circuitBreaker(options).execute()).resolves.toEqual({ ok: true })
        await waitFor(() => events.length === 3, 'open, half-open and closed events')
        expect(events.map(({ type }) => type)).toEqual(['circuit-open', 'circuit-half-open', 'circuit-closed'])
        expect(events[1]).toMatchObject({ from: 'open', to: 'half-open' })
        expect(events[2]).toMatchObject({ from: 'half-open', to: 'closed' })
      })

      expect(server.attempts).toHaveLength(2)
    })

    test('when a half-open probe fails, should reopen and reject following calls', async () => {
      server.replyWith({ status: 503 }, { status: 503 }).alwaysReply({ status: 200, body: { ok: true } })
      const options = { name: 'half-open-failure', minimumCalls: 1, failureRateThreshold: 100, openDuration: 50 }

      await withCircuitBreakerEvents(async (events) => {
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await new Promise((resolve) => setTimeout(resolve, 75))
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        const rejected = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        expect(rejected.Medatada.code).toBe('CIRCUIT_OPEN')
        await waitFor(() => events.length === 4, 'reopen and rejection events')
        expect(events.map(({ type }) => type)).toEqual([
          'circuit-open',
          'circuit-half-open',
          'circuit-open',
          'circuit-rejected'
        ])
      })

      expect(server.attempts).toHaveLength(2)
    })

    test('when multiple half-open probes complete, should close from their aggregate failure rate', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true } })
      const options = {
        name: 'half-open-aggregate',
        minimumCalls: 1,
        failureRateThreshold: 75,
        openDuration: 50,
        halfOpenMaxCalls: 2
      }

      await withCircuitBreakerEvents(async (events) => {
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await new Promise((resolve) => setTimeout(resolve, 75))
        server.replyWith({ status: 200, body: { ok: true }, delayMs: 100 }, { status: 503, delayMs: 100 })

        const firstProbe = http.request().get(server.url).circuitBreaker(options).execute()
        await waitFor(() => server.attempts.length === 2, 'the first half-open probe')
        const secondProbe = captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await waitFor(() => server.attempts.length === 3, 'the second half-open probe')
        const rejected = await captureError(http.request().get(server.url).circuitBreaker(options).execute())

        expect(rejected.Medatada.code).toBe('CIRCUIT_OPEN')
        await expect(firstProbe).resolves.toEqual({ ok: true })
        expect((await secondProbe).statusCode).toBe(503)
        await waitFor(() => events.length === 4, 'aggregate probe events')
        expect(events.map(({ type }) => type)).toEqual([
          'circuit-open',
          'circuit-half-open',
          'circuit-rejected',
          'circuit-closed'
        ])
      })

      expect(server.attempts).toHaveLength(3)
    })

    test('when a request admitted while closed finishes after another call opens the breaker, should not close it again', async () => {
      server.replyWith({ status: 200, body: { ok: true }, delayMs: 100 }, { status: 503 })
      const options = { name: 'stale-in-flight-call', minimumCalls: 1, failureRateThreshold: 100, openDuration: 2_000 }

      await withCircuitBreakerEvents(async (events) => {
        const delayedCall = http.request().get(server.url).circuitBreaker(options).execute()
        await waitFor(() => server.attempts.length === 1, 'the in-flight request')
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        const rejected = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        expect(rejected.Medatada.code).toBe('CIRCUIT_OPEN')

        await expect(delayedCall).resolves.toEqual({ ok: true })
        const stillRejected = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        expect(stillRejected.Medatada.code).toBe('CIRCUIT_OPEN')
        await waitFor(() => events.length === 3, 'open transition and both rejections')
        expect(events.map(({ type }) => type)).toEqual(['circuit-open', 'circuit-rejected', 'circuit-rejected'])
      })

      expect(server.attempts).toHaveLength(2)
    })

    test('when halfOpenMaxCalls is one, should reject concurrent extra probes without reaching the server', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true }, delayMs: 100 })
      const options = {
        name: 'half-open-concurrency',
        minimumCalls: 1,
        failureRateThreshold: 100,
        openDuration: 50,
        halfOpenMaxCalls: 1
      }

      await withCircuitBreakerEvents(async (events) => {
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await new Promise((resolve) => setTimeout(resolve, 75))
        const probe = http.request().get(server.url).circuitBreaker(options).execute()
        await waitFor(() => server.attempts.length === 2, 'the half-open probe to reach the server')
        const rejected = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        expect(rejected.Medatada.code).toBe('CIRCUIT_OPEN')
        await expect(probe).resolves.toEqual({ ok: true })
        await waitFor(() => events.length === 4, 'half-open probe events')
        expect(events.map(({ type }) => type)).toEqual([
          'circuit-open',
          'circuit-half-open',
          'circuit-rejected',
          'circuit-closed'
        ])
        expect(events[2]).toMatchObject({ type: 'circuit-rejected', retryAfterMs: 0 })
      })

      expect(server.attempts).toHaveLength(2)
    })

    test('when a half-open probe reaches the Axios timeout, should release the probe and reopen the breaker', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true }, delayMs: 200 })
      const options = { name: 'half-open-timeout', minimumCalls: 1, failureRateThreshold: 100, openDuration: 50 }

      await withCircuitBreakerEvents(async (events) => {
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await new Promise((resolve) => setTimeout(resolve, 75))
        const timeout = await captureError(http.request().get(server.url).timeout(25).circuitBreaker(options).execute())
        expect(timeout).toBeInstanceOf(ApiTimeoutException)
        const rejected = await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        expect(rejected.Medatada.code).toBe('CIRCUIT_OPEN')
        await waitFor(() => events.length === 4, 'timeout probe transitions and rejection')
        expect(events.map(({ type }) => type)).toEqual([
          'circuit-open',
          'circuit-half-open',
          'circuit-open',
          'circuit-rejected'
        ])
      })

      expect(server.attempts).toHaveLength(2)
    })

    test('when a caller cancels a half-open probe, should release the probe permit without recording failure', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true }, delayMs: 100 })
      const options = { name: 'cancelled-probe', minimumCalls: 1, failureRateThreshold: 100, openDuration: 50 }
      const controller = new AbortController()

      await withCircuitBreakerEvents(async (events) => {
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await new Promise((resolve) => setTimeout(resolve, 75))
        const probe = http.request().get(server.url, { signal: controller.signal }).circuitBreaker(options).execute()
        await waitFor(() => server.attempts.length === 2, 'the cancellable half-open probe')
        controller.abort()
        await captureError(probe)

        await expect(http.request().get(server.url).circuitBreaker(options).execute()).resolves.toEqual({ ok: true })
        await waitFor(() => events.length === 3, 'half-open cancellation and successful replacement probe')
        expect(events.map(({ type }) => type)).toEqual(['circuit-open', 'circuit-half-open', 'circuit-closed'])
      })

      expect(server.attempts).toHaveLength(3)
    })

    test('when the caller cancels an in-flight request, should not count it as a breaker failure', async () => {
      server.alwaysReply({ status: 200, body: { ok: true }, delayMs: 100 })
      const options = { name: 'caller-cancel', minimumCalls: 1, failureRateThreshold: 100 }
      const controller = new AbortController()

      await withCircuitBreakerEvents(async (events) => {
        const request = http.request().get(server.url, { signal: controller.signal }).circuitBreaker(options).execute()
        await waitFor(() => server.attempts.length === 1, 'the cancellable HTTP request')
        controller.abort()
        const error = await captureError(request)
        expect(error).toBeInstanceOf(ApiRequestCancelledException)
        expect(error.statusCode).toBe(ApiRequestCancelledException.STATUS)
        expect(error.Medatada.code).toBe('REQUEST_CANCELLED')

        server.alwaysReply({ status: 200, body: { ok: true } })
        await expect(http.request().get(server.url).circuitBreaker(options).execute()).resolves.toEqual({ ok: true })
        await new Promise((resolve) => setTimeout(resolve, 15))
        expect(events).toEqual([])
      })

      expect(server.attempts).toHaveLength(2)
    })

    test('when retries encounter an opened breaker, should stop retrying before another upstream call', async () => {
      server.alwaysReply({ status: 503 })
      const options = { name: 'retry-breaker', minimumCalls: 1, failureRateThreshold: 100, openDuration: 2_000 }

      await withCircuitBreakerEvents(async (events) => {
        const error = await captureError(
          http.request().get(server.url).circuitBreaker(options).retry({ retries: 3 }).execute()
        )
        expect(error).toBeInstanceOf(ApiServiceUnavailableException)
        expect(error.metadata).toMatchObject({ code: 'CIRCUIT_OPEN', policy: options.name })
        await waitFor(() => events.length === 2, 'breaker open and rejection events')
        expect(events.map(({ type }) => type)).toEqual(['circuit-open', 'circuit-rejected'])
      })

      expect(server.attempts).toHaveLength(1)
    })

    test('when retries run under a distributed deadline, should not reset the budget or downstream deadline header', async () => {
      server.replyWith({ status: 503, delayMs: 100 }).alwaysReply({ status: 200, delayMs: 2_000 })
      const deadlineMs = 1_000
      const deadline = Deadline.fromTimeout(deadlineMs)
      const propagatedDeadline = String(TimeoutBudget.getPropagatedDeadline(deadline))
      const options = { name: 'deadline-breaker', minimumCalls: 10 }

      const { result: error, elapsedMs } = await measure(() =>
        deadline.run(() =>
          captureError(http.request().get(server.url).circuitBreaker(options).retry({ retries: 3 }).execute())
        )
      )

      expect(error.statusCode).toBe(408)
      expect(server.attempts).toHaveLength(2)
      expect(server.attempts.every(({ headers }) => headers['x-request-deadline'] === propagatedDeadline)).toBe(true)
      expect(elapsedMs).toBeLessThan(deadlineMs + TIMING_TOLERANCE_MS)
    })

    test('when the distributed deadline has expired before send, should not touch the breaker or upstream', async () => {
      const options = { name: 'expired-deadline', minimumCalls: 1, failureRateThreshold: 100 }
      const expiredDeadline = Deadline.fromTimeout(-1)

      await withCircuitBreakerEvents(async (events) => {
        const error = await expiredDeadline.run(() =>
          captureError(http.request().get(server.url).circuitBreaker(options).execute())
        )
        expect(error.statusCode).toBe(408)
        await new Promise((resolve) => setTimeout(resolve, 15))
        expect(events).toEqual([])
      })

      expect(server.attempts).toHaveLength(0)
    })

    test('when a local request size limit is exceeded, should not count it as an upstream breaker failure', async () => {
      server.alwaysReply({ status: 200, body: { ok: true } })
      const options = { name: 'local-size-limit', minimumCalls: 1, failureRateThreshold: 100 }

      await withCircuitBreakerEvents(async (events) => {
        const error = await captureError(
          http
            .request()
            .post(server.url, { payload: 'x'.repeat(ByteSize.fromKilobytes(4)) })
            .maxRequestSize(ByteSize.fromKilobytes(1))
            .circuitBreaker(options)
            .execute()
        )
        expect(error).toBeInstanceOf(ApiPayloadTooLargeException)
        await expect(http.request().get(server.url).circuitBreaker(options).execute()).resolves.toEqual({ ok: true })
        await new Promise((resolve) => setTimeout(resolve, 15))
        expect(events).toEqual([])
      })

      expect(server.attempts).toHaveLength(1)
    })

    test('when an upstream response exceeds maxResponseSize, should count it as a dependency failure', async () => {
      server.alwaysReply({ status: 200, body: { data: 'x'.repeat(ByteSize.fromKilobytes(4)) } })
      const options = { name: 'response-size-limit', minimumCalls: 1, failureRateThreshold: 100, openDuration: 2_000 }

      await withCircuitBreakerEvents(async (events) => {
        const error = await captureError(
          http.request().get(server.url).maxResponseSize(ByteSize.fromKilobytes(1)).circuitBreaker(options).execute()
        )
        expect(error).toBeInstanceOf(ApiBadGatewayException)
        const rejected = await captureError(
          http.request().get(server.url).maxResponseSize(ByteSize.fromKilobytes(1)).circuitBreaker(options).execute()
        )
        expect(rejected.Medatada.code).toBe('CIRCUIT_OPEN')
        await waitFor(() => events.length === 2, 'response-size failure and rejection events')
        expect(events.map(({ type }) => type)).toEqual(['circuit-open', 'circuit-rejected'])
      })

      expect(server.attempts).toHaveLength(1)
    })

    test('when breaker name or options are invalid, should reject before contacting the upstream', async () => {
      expect(() => http.request().get(server.url).circuitBreaker({ name: '   ' })).toThrow(ApiInternalServerException)

      const error = await captureError(
        http.request().get(server.url).circuitBreaker({ name: 'invalid-options', failureRateThreshold: 0 }).execute()
      )
      expect(error).toBeInstanceOf(ApiInternalServerException)
      expect(error.Medatada.code).toBe('HTTP_CIRCUIT_BREAKER_INVALID_OPTIONS')
      expect(server.attempts).toHaveLength(0)
    })

    test('when response schema validation fails after a successful upstream call, should not count a breaker failure', async () => {
      server.alwaysReply({ status: 200, body: { id: 'invalid' } })
      const schema = Schema.object({ id: Schema.number() })
      const options = { name: 'schema-failure', minimumCalls: 1, failureRateThreshold: 100 }

      await withCircuitBreakerEvents(async (events) => {
        const error = await captureError(
          http.request().get(server.url).circuitBreaker(options).schema(schema).execute()
        )
        expect(error).toBeInstanceOf(ApiBadGatewayException)
        server.alwaysReply({ status: 200, body: { id: 1 } })
        await expect(http.request().get(server.url).circuitBreaker(options).execute()).resolves.toEqual({ id: 1 })
        await new Promise((resolve) => setTimeout(resolve, 15))
        expect(events).toEqual([])
      })

      expect(server.attempts).toHaveLength(2)
    })

    test('when the breaker opens and a fallback is configured, should run the fallback once after retries stop', async () => {
      server.alwaysReply({ status: 503 })
      const options = { name: 'fallback-breaker', minimumCalls: 1, failureRateThreshold: 100, openDuration: 2_000 }
      let fallbackCalls = 0

      await withCircuitBreakerEvents(async (events) => {
        const result = await http
          .request()
          .get<{ id: string }>(server.url)
          .circuitBreaker(options)
          .retry({ retries: 3 })
          .fallback({
            handleIf: (error) =>
              error instanceof ApiServiceUnavailableException && error.Medatada.code === 'CIRCUIT_OPEN',
            handler: (error) => {
              fallbackCalls++
              expect(error).toBeInstanceOf(ApiServiceUnavailableException)
              expect(error.metadata).toMatchObject({ policy: options.name, retryAfterMs: expect.any(Number) })
              return { id: 'cached' }
            }
          })
          .execute()
        expect(result).toEqual({ id: 'cached' })
        expect(fallbackCalls).toBe(1)
        await waitFor(() => events.length === 2, 'breaker events before fallback completion')
        expect(events.map(({ type }) => type)).toEqual(['circuit-open', 'circuit-rejected'])
      })

      expect(server.attempts).toHaveLength(1)
    })

    test('when subscribed after a breaker transition, should receive only subsequent events without replay', async () => {
      server.alwaysReply({ status: 503 })
      const options = { name: 'no-event-replay', minimumCalls: 1, failureRateThreshold: 100, openDuration: 2_000 }
      await captureError(http.request().get(server.url).circuitBreaker(options).execute())

      await withCircuitBreakerEvents(async (events) => {
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await waitFor(() => events.length === 1, 'the post-subscription rejection event')
        expect(events).toEqual([{ type: 'circuit-rejected', name: options.name, retryAfterMs: expect.any(Number) }])
      })
    })

    test('when an unrelated policy emits on the shared channel, should not leak into HTTP breaker events', async () => {
      const externalPolicy = new CircuitBreakerPolicy({ name: 'unrelated-policy' })

      await withCircuitBreakerEvents(async (events) => {
        externalPolicy.trip()
        await new Promise((resolve) => setTimeout(resolve, 15))
        expect(events).toEqual([])
      })
    })

    test('when multiple event subscribers are added and removed, should deliver each event once and stop after unsubscribe', async () => {
      server.alwaysReply({ status: 503 })
      const options = { name: 'event-subscribers', minimumCalls: 1, failureRateThreshold: 100, openDuration: 2_000 }
      const firstEvents: CircuitBreakerEvent[] = []
      const secondEvents: CircuitBreakerEvent[] = []
      const firstSubscription = circuitBreakerEvents.events$.subscribe((event) => firstEvents.push(event))
      const secondSubscription = circuitBreakerEvents.events$.subscribe((event) => secondEvents.push(event))

      try {
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await waitFor(() => firstEvents.length === 1 && secondEvents.length === 1, 'both event subscribers')
        firstSubscription.unsubscribe()
        await captureError(http.request().get(server.url).circuitBreaker(options).execute())
        await waitFor(() => secondEvents.length === 2, 'the remaining event subscriber')
        await new Promise((resolve) => setTimeout(resolve, 15))
        expect(firstEvents).toHaveLength(1)
        expect(secondEvents.map(({ type }) => type)).toEqual(['circuit-open', 'circuit-rejected'])
      } finally {
        firstSubscription.unsubscribe()
        secondSubscription.unsubscribe()
      }

      expect(server.attempts).toHaveLength(1)
    })
  })

  describe('fallback', () => {
    test('when retries are configured, should call fallback once with the final error after retries fail', async () => {
      server.alwaysReply({ status: 503 })
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })

      const result = await http.request().get(server.url).fallback({ handler }).retry({ retries: 2 }).execute()

      expect(result).toEqual({ cached: true })
      expect(handler).toHaveBeenCalledTimes(1)
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ status: 503 }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(server.attempts).toHaveLength(3)
    })

    test('when a retry succeeds, should return its response without running fallback', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { id: 1 } })
      const handler = TestUtils.mockReturnValue<{ id: number }>({ id: 0 })

      const result = await http.request().get(server.url).retry({ retries: 1 }).fallback({ handler }).execute()

      expect(result).toEqual({ id: 1 })
      expect(handler).not.toHaveBeenCalled()
      expect(server.attempts).toHaveLength(2)
    })

    test('when fallback is reconfigured during an in-flight execution, should use the original handler', async () => {
      server.alwaysReply({ status: 503, delayMs: 100 })
      const originalHandler = TestUtils.mockReturnValue<{ source: string }>({ source: 'original' })
      const replacementHandler = TestUtils.mockReturnValue<{ source: string }>({ source: 'replacement' })
      const request = http.request().get(server.url).fallback({ handler: originalHandler })

      const execution = request.execute()
      await new Promise<void>((resolve) => setTimeout(resolve, 20))
      request.fallback({ handler: replacementHandler })

      const result = await execution

      expect(result).toEqual({ source: 'original' })
      expect(originalHandler).toHaveBeenCalledTimes(1)
      expect(replacementHandler).not.toHaveBeenCalled()
    })

    test('when the retry budget prevents another attempt, should still run fallback once', async () => {
      server.alwaysReply({ status: 503, headers: { 'retry-after': '10' } })
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })

      const result = await http
        .request()
        .get(server.url)
        .retry({ retries: 3, retryBudgetMs: 1000 })
        .fallback({ handler })
        .execute()

      expect(result).toEqual({ cached: true })
      expect(handler).toHaveBeenCalledTimes(1)
      expect(server.attempts).toHaveLength(1)
      TestUtils.expectToHaveBeenCalledWith(loggerService.warn, {
        message: 'Retry budget exhausted'
      })
    })

    test('when a network error has no response and handleIf rejects it, should convert the HTTP error safely', async () => {
      server.replyWith({ destroySocket: true })
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })

      const error = await captureError(
        http
          .request()
          .get(server.url)
          .fallback({ handleIf: () => false, handler })
          .execute()
      )

      expect(error).toBeInstanceOf(ApiInternalServerException)
      expect(handler).not.toHaveBeenCalled()
      expect(server.attempts).toHaveLength(1)
    })

    test('when handleIf rejects an error, should preserve normal HTTP error conversion', async () => {
      server.alwaysReply({ status: 503 })
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })

      const error = await captureError(
        http
          .request()
          .get(server.url)
          .fallback({ handleIf: () => false, handler })
          .execute()
      )

      expect(error).toBeInstanceOf(ApiServiceUnavailableException)
      expect(handler).not.toHaveBeenCalled()
      expect(server.attempts).toHaveLength(1)
    })

    test('when a client error occurs, should not use the fallback by default', async () => {
      server.alwaysReply({ status: 400 })
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })

      const error = await captureError(http.request().get(server.url).fallback({ handler }).execute())

      expect(error.statusCode).toBe(400)
      expect(handler).not.toHaveBeenCalled()
    })

    test('when the caller signal is already aborted, should not use fallback by default', async () => {
      const controller = new AbortController()
      controller.abort()
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })

      await expect(
        http.request().get(server.url, { signal: controller.signal }).fallback({ handler }).execute()
      ).rejects.toThrow()

      expect(handler).not.toHaveBeenCalled()
      expect(server.attempts).toHaveLength(0)
    })

    test('when the caller signal is already aborted, should not use fallback even if handleIf matches', async () => {
      const controller = new AbortController()
      controller.abort()
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })

      await expect(
        http
          .request()
          .get(server.url, { signal: controller.signal })
          .fallback({ handleIf: () => true, handler })
          .execute()
      ).rejects.toThrow()

      expect(handler).not.toHaveBeenCalled()
      expect(server.attempts).toHaveLength(0)
    })

    test('when the caller aborts while fallback selection is running, should report cancellation consistently', async () => {
      server.alwaysReply({ status: 503 })
      const requestController = new AbortController()
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })

      const error = await captureError(
        http
          .request()
          .get(server.url, { signal: requestController.signal })
          .fallback({
            handleIf: () => {
              requestController.abort()
              return true
            },
            handler
          })
          .execute()
      )

      expect(error).toBeInstanceOf(ApiRequestCancelledException)
      expect(error.statusCode).toBe(ApiRequestCancelledException.STATUS)
      expect(error.Medatada.code).toBe('REQUEST_CANCELLED')
      expect(handler).not.toHaveBeenCalled()
    })

    test('when the caller cancels while fallback is running, should abort fallback and reject execution', async () => {
      server.alwaysReply({ status: 503 })
      const requestController = new AbortController()
      const fallbackStarted = new AbortController()
      const started = new Promise<void>((resolve) =>
        fallbackStarted.signal.addEventListener('abort', () => resolve(), { once: true })
      )
      const handler = TestUtils.mockImplementation<Promise<{ cached: boolean }>>((...args: unknown[]) => {
        const context = args[1]

        if (typeof context !== 'object' || context === null || !('signal' in context)) {
          TestUtils.fail('Fallback handler did not receive its execution context')
        }

        const { signal } = context

        if (!(signal instanceof AbortSignal)) TestUtils.fail('Fallback handler did not receive an AbortSignal')

        fallbackStarted.abort()

        return new Promise<{ cached: boolean }>((resolve) => {
          const timeout = setTimeout(() => resolve({ cached: true }), 50)
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timeout)
              resolve({ cached: true })
            },
            { once: true }
          )
        })
      })
      const execution = http
        .request()
        .get(server.url, { signal: requestController.signal })
        .fallback({ handler })
        .execute()

      await started
      requestController.abort()

      const error = await captureError(execution)
      expect(error).toBeInstanceOf(ApiRequestCancelledException)
      expect(error.statusCode).toBe(ApiRequestCancelledException.STATUS)
      expect(error.Medatada.code).toBe('REQUEST_CANCELLED')
      expect(handler).toHaveBeenCalledTimes(1)
    })

    test('when an upstream 429 occurs, should allow the fallback by default', async () => {
      server.alwaysReply({ status: 429 })
      const handler = TestUtils.mockResolvedValue<{ cached: boolean }>({ cached: true })

      const result = await http.request().get(server.url).fallback({ handler }).execute()

      expect(result).toEqual({ cached: true })
      expect(handler).toHaveBeenCalledTimes(1)
      expect(server.attempts).toHaveLength(1)
    })

    test('when a network error occurs, should allow the fallback by default', async () => {
      server.replyWith({ destroySocket: true })
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })

      const result = await http.request().get(server.url).fallback({ handler }).execute()

      expect(result).toEqual({ cached: true })
      expect(handler).toHaveBeenCalledTimes(1)
      expect(server.attempts).toHaveLength(1)
    })

    test('when handleIf selects a client error, should allow replacing it', async () => {
      server.alwaysReply({ status: 400 })
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })

      const result = await http
        .request()
        .get(server.url)
        .fallback({
          handleIf: (error) => error instanceof ApiBadRequestException,
          handler
        })
        .execute()

      expect(result).toEqual({ cached: true })
      expect(handler).toHaveBeenCalledTimes(1)
      expect(server.attempts).toHaveLength(1)
    })

    test('when the upstream response fails schema validation, should not call fallback', async () => {
      server.alwaysReply({ status: 200, body: { id: 'invalid' } })
      const handler = TestUtils.mockReturnValue<{ id: number }>({ id: 1 })

      const error = await captureError(
        http
          .request()
          .get(server.url)
          .schema(Schema.object({ id: Schema.number() }))
          .fallback({ handler })
          .execute()
      )

      expect(error).toBeInstanceOf(ApiBadGatewayException)
      expect(handler).not.toHaveBeenCalled()
    })

    test('when fallback returns a value with a response schema, should validate and return its transformed value', async () => {
      server.alwaysReply({ status: 503 })

      type FallbackInput = {
        id: number
      }

      const { handler }: HttpFallbackInput<FallbackInput> = {
        handler: TestUtils.mockReturnValue<FallbackInput>({ id: 42 })
      }

      const schema = Schema.object({
        id: Schema.string()
          .or(Schema.number())
          .transform((id) => Number(id))
      })

      const result = await http.request().get(server.url).schema(schema).fallback({ handler }).execute()

      expect(result).toEqual({ id: 42 })
      expect(handler).toHaveBeenCalledTimes(1)
    })

    test('when fallback schema validation exceeds the deadline, should reject at the deadline', async () => {
      server.alwaysReply({ status: 503 })
      const handler = TestUtils.mockReturnValue<{ id: number }>({ id: 1 })
      const schema = Schema.object({ id: Schema.number() }).refine(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 300))
        return true
      }, 'validation completed')
      const deadlineMs = 100

      const { result: error, elapsedMs } = await measure(() =>
        Deadline.fromTimeout(deadlineMs).run(() =>
          captureError(http.request().get(server.url).schema(schema).fallback({ handler }).execute())
        )
      )

      expect(error).toBeInstanceOf(ApiTimeoutException)
      expect(error.Medatada.code).toBe('REQUEST_DEADLINE_EXPIRED')
      expect(elapsedMs).toBeLessThan(deadlineMs + TIMING_TOLERANCE_MS)
    })

    test('when fallback schema validation exceeds timeoutMs, should reject at the fallback timeout', async () => {
      server.alwaysReply({ status: 503 })
      const handler = TestUtils.mockReturnValue<{ id: number }>({ id: 1 })
      const schema = Schema.object({ id: Schema.number() }).refine(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 300))
        return true
      }, 'validation completed')
      const timeoutMs = 100

      const { result: error, elapsedMs } = await measure(() =>
        captureError(http.request().get(server.url).schema(schema).fallback({ handler, timeoutMs }).execute())
      )

      expect(error).toBeInstanceOf(ApiTimeoutException)
      expect(error.Medatada.code).toBe('HTTP_FALLBACK_TIMEOUT')
      expect(elapsedMs).toBeLessThan(timeoutMs + TIMING_TOLERANCE_MS)
    })

    test('when fallback is configured before schema, should still validate and transform its value', async () => {
      server.alwaysReply({ status: 503 })
      const schema = Schema.object({ id: Schema.string().transform((id) => id.toUpperCase()) })
      const handler = TestUtils.mockReturnValue<unknown>({ id: 'fallback', extra: true })

      const result = await http.request().get(server.url).fallback({ handler }).schema(schema).execute()

      expect(result).toEqual({ id: 'FALLBACK' })
    })

    test('when fallback data fails response schema validation, should throw an internal error', async () => {
      server.alwaysReply({ status: 503 })
      const handler = TestUtils.mockReturnValue<{ id: number }>({ id: -1 })
      const schema = Schema.object({ id: Schema.number().positive() })

      const error = await captureError(http.request().get(server.url).schema(schema).fallback({ handler }).execute())

      expect(error).toBeInstanceOf(ApiInternalServerException)
      expect(error.statusCode).toBe(500)
      expect(error.metadata).toMatchObject({
        code: 'HTTP_FALLBACK_SCHEMA_VALIDATOR_NOT_MATCH',
        fallbackIssues: expect.any(Array)
      })
    })

    test('when fallback returns a promise, should await and return its value', async () => {
      server.alwaysReply({ status: 503 })
      const fallbackResult = { cached: true }
      const handler = TestUtils.mockResolvedValue<{ cached: boolean }>(fallbackResult)

      const result = await http.request().get(server.url).fallback({ handler }).execute()

      expect(result).toBe(fallbackResult)
      expect(handler).toHaveBeenCalledTimes(1)
    })

    test('when fallback timeout exceeds the inbound deadline, should use the remaining deadline', async () => {
      server.alwaysReply({ status: 503 })
      const handler = TestUtils.mockImplementation<Promise<{ cached: boolean }>>((...args: unknown[]) => {
        const context = args[1]

        if (typeof context !== 'object' || context === null || !('signal' in context)) {
          TestUtils.fail('Fallback handler did not receive its execution context')
        }

        const { signal } = context

        if (!(signal instanceof AbortSignal)) TestUtils.fail('Fallback handler did not receive an AbortSignal')

        return new Promise<{ cached: boolean }>((resolve) => {
          signal.addEventListener('abort', () => resolve({ cached: true }), { once: true })
        })
      })
      const deadlineMs = 500

      const { result: error, elapsedMs } = await measure(() =>
        Deadline.fromTimeout(deadlineMs).run(() =>
          captureError(
            http
              .request()
              .get(server.url)
              .fallback({ handler, timeoutMs: deadlineMs * 2 })
              .execute()
          )
        )
      )

      expect(error).toBeInstanceOf(ApiTimeoutException)
      expect(error.Medatada.code).toBe('REQUEST_DEADLINE_EXPIRED')
      expect(handler).toHaveBeenCalledTimes(1)
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ status: 503 }),
        expect.objectContaining({ signal: expect.objectContaining({ aborted: true }) })
      )
      expect(elapsedMs).toBeLessThan(deadlineMs + TIMING_TOLERANCE_MS)
    })

    test('when no request deadline is active, should use the configured fallback timeout', async () => {
      server.alwaysReply({ status: 503 })
      const fallbackAborted = new AbortController()
      const handler = TestUtils.mockImplementation<Promise<{ cached: boolean }>>((...args: unknown[]) => {
        const context = args[1]

        if (typeof context !== 'object' || context === null || !('signal' in context)) {
          TestUtils.fail('Fallback handler did not receive its execution context')
        }

        const { signal } = context

        if (!(signal instanceof AbortSignal)) TestUtils.fail('Fallback handler did not receive an AbortSignal')

        signal.addEventListener('abort', () => fallbackAborted.abort(), { once: true })

        return new Promise<{ cached: boolean }>(() => {})
      })

      const { result: error, elapsedMs } = await measure(() =>
        captureError(http.request().get(server.url).fallback({ handler, timeoutMs: 50 }).execute())
      )

      expect(error).toBeInstanceOf(ApiTimeoutException)
      expect(error.Medatada.code).toBe('HTTP_FALLBACK_TIMEOUT')
      expect(fallbackAborted.signal.aborted).toBe(true)
      expect(elapsedMs).toBeLessThan(50 + TIMING_TOLERANCE_MS)
    })

    test('when no deadline and no fallback timeout are set, should limit the fallback to DEPENDENCY_TIMEOUT_MS', async () => {
      server.alwaysReply({ status: 503 })
      const handler = TestUtils.mockImplementation<Promise<string>>(() => new Promise<string>(() => {}))

      const { result: error, elapsedMs } = await measure(() =>
        captureError(http.request().get(server.url).fallback({ handler }).execute())
      )

      expect(error).toBeInstanceOf(ApiTimeoutException)
      expect(error.metadata).toEqual(
        expect.objectContaining({ code: 'HTTP_FALLBACK_TIMEOUT', timeoutMs: TimeoutBudget.DEPENDENCY_TIMEOUT_MS })
      )
      expect(elapsedMs).toBeLessThan(TimeoutBudget.DEPENDENCY_TIMEOUT_MS + TIMING_TOLERANCE_MS)
    })

    test('when the deadline outlasts DEPENDENCY_TIMEOUT_MS and no fallback timeout is set, should stop at DEPENDENCY_TIMEOUT_MS', async () => {
      server.alwaysReply({ status: 503 })
      const handler = TestUtils.mockImplementation<Promise<string>>(() => new Promise<string>(() => {}))

      const error = await Deadline.fromTimeout(TimeoutBudget.DEPENDENCY_TIMEOUT_MS * 3).run(() =>
        captureError(http.request().get(server.url).fallback({ handler }).execute())
      )

      expect(error).toBeInstanceOf(ApiTimeoutException)
      expect(error.metadata).toEqual(
        expect.objectContaining({ code: 'HTTP_FALLBACK_TIMEOUT', timeoutMs: TimeoutBudget.DEPENDENCY_TIMEOUT_MS })
      )
    })

    test('when no deadline is active, should allow a fallback timeout longer than DEPENDENCY_TIMEOUT_MS', async () => {
      server.alwaysReply({ status: 503 })
      const handler = TestUtils.mockImplementation<Promise<string>>(
        () =>
          new Promise<string>((resolve) =>
            setTimeout(() => resolve('slow fallback'), TimeoutBudget.DEPENDENCY_TIMEOUT_MS + 200)
          )
      )

      await expect(
        http
          .request()
          .get(server.url)
          .fallback({ handler, timeoutMs: TimeoutBudget.DEPENDENCY_TIMEOUT_MS * 2 })
          .execute()
      ).resolves.toBe('slow fallback')
    })

    test('when fallback timeout is invalid, should throw an internal error immediately', () => {
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })

      expect(() => http.request().get(server.url).fallback({ handler, timeoutMs: 0 })).toThrow(
        ApiInternalServerException
      )
    })

    test('when the request consumes the deadline down to the response margin, should not run fallback', async () => {
      // The attempt is cut at the deadline minus the margin, leaving no time for the fallback.
      server.alwaysReply({ status: 503, delayMs: 1000 })
      const handler = TestUtils.mockResolvedValue<string>('fallback')

      const error = await Deadline.fromTimeout(500).run(() =>
        captureError(http.request().get(server.url).fallback({ handler }).execute())
      )

      expect(error).toBeInstanceOf(ApiTimeoutException)
      expect(error.Medatada.code).toBe('REQUEST_DEADLINE_EXPIRED')
      expect(handler).not.toHaveBeenCalled()
    })

    test('when the inbound deadline is already expired, should not run fallback or call the dependency', async () => {
      server.alwaysReply({ status: 503 })
      const handler = TestUtils.mockReturnValue<{ cached: boolean }>({ cached: true })
      const deadline = new Deadline(Date.now() - 1)

      const error = await deadline.run(() =>
        captureError(http.request().get(server.url).fallback({ handler }).execute())
      )

      expect(error).toBeInstanceOf(ApiTimeoutException)
      expect(handler).not.toHaveBeenCalled()
      expect(server.attempts).toHaveLength(0)
    })

    test('when the verb changes after fallback, should keep the previous fallback (no silent reset)', async () => {
      server.alwaysReply({ status: 503 })
      const handler = TestUtils.mockReturnValue<{ a: number }>({ a: 1 })

      const result = await http
        .request()
        .get<{ a: number }>(server.url)
        .fallback({ handler })
        .post<{ b: string }>(server.url, {})
        .execute()

      expect(result).toEqual({ a: 1 })
      expect(handler).toHaveBeenCalled()
    })

    test('when the request body exceeds maxRequestSize, should not use the fallback by default', async () => {
      server.alwaysReply({ status: 200 })
      const handler = TestUtils.mockReturnValue<string>('fallback')

      const error = await captureError(
        http
          .request()
          .post(server.url, { data: 'x'.repeat(ByteSize.fromKilobytes(4)) })
          .maxRequestSize(ByteSize.fromKilobytes(1))
          .fallback({ handler })
          .execute()
      )

      expect(error).toBeInstanceOf(ApiPayloadTooLargeException)
      expect(handler).not.toHaveBeenCalled()
      expect(server.attempts).toHaveLength(0)
    })

    test('when the fallback runs, should receive the converted exception without the request credentials', async () => {
      server.alwaysReply({ status: 503 })

      const fallbackParams: HttpFallbackInput<unknown> = {
        handleIf: TestUtils.mockReturnValue<boolean>(true),
        handler: TestUtils.mockReturnValue<string>('fallback')
      }

      await expect(
        http
          .request()
          .get(server.url)
          .header('authorization', 'Bearer header-secret')
          .fallback(fallbackParams)
          .execute()
      ).resolves.toBe('fallback')

      const handleIfError = TestUtils.getMockCalls(fallbackParams, 'handleIf').first().params(0)
      const handlerError = TestUtils.getMockCalls(fallbackParams, `handler`).first().params(0)

      expect(handlerError).toBeInstanceOf(ApiServiceUnavailableException)
      expect(handleIfError).toBeInstanceOf(ApiServiceUnavailableException)

      expect(JSON.stringify(handlerError.metadata)).not.toContain('header-secret')
    })

    test('when the fallback handler fails, should propagate its error', async () => {
      server.alwaysReply({ status: 503 })
      const handlerError = new ApiServiceUnavailableException({ message: 'Fallback dependency unavailable' })
      const handler = TestUtils.mockRejectedValue<{ cached: boolean }>(handlerError)

      await expect(http.request().get(server.url).fallback({ handler }).execute()).rejects.toBe(handlerError)
      expect(server.attempts).toHaveLength(1)
    })

    test('when the fallback handler throws synchronously, should propagate its application exception', async () => {
      server.alwaysReply({ status: 503 })
      const handlerError = new ApiInternalServerException({ message: 'Cache lookup failed' })
      const handler = TestUtils.mockImplementation<{ cached: boolean }>(() => {
        throw handlerError
      })

      await expect(http.request().get(server.url).fallback({ handler }).execute()).rejects.toBe(handlerError)
      expect(server.attempts).toHaveLength(1)
    })
  })

  describe('connection refused', () => {
    const getFreePort = async (): Promise<number> => {
      const probe = createServer()
      await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
      const { port } = probe.address() as AddressInfo
      await new Promise<void>((resolve) => probe.close(() => resolve()))
      return port
    }

    test('when the dependency recovers after ECONNREFUSED, should retry and succeed', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(0.5)
      const port = await getFreePort()
      const restarted = createServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
      })
      const startLater = setTimeout(() => restarted.listen(port, '127.0.0.1'), 300)

      try {
        const result = await new HttpResilienceService({ loggerService })
          .request()
          .get(`http://127.0.0.1:${port}`)
          .retry({ retries: 2 })
          .execute()

        expect(result).toEqual({ ok: true })
      } finally {
        clearTimeout(startLater)
        restarted.closeAllConnections()
        await new Promise<void>((resolve) => restarted.close(() => resolve()))
      }
    })

    test('when ECONNREFUSED persists through all retries, should convert it to 503', async () => {
      const port = await getFreePort()

      const error = await captureError(
        new HttpResilienceService({ loggerService })
          .request()
          .get(`http://127.0.0.1:${port}`)
          .retry({ retries: 2 })
          .execute()
      )

      expect(error).toBeInstanceOf(ApiServiceUnavailableException)
      TestUtils.expectToHaveBeenCalledWith(loggerService.warn, {
        message: 'All retry attempts failed after 2 retries'
      })
    })
  })

  describe('Retry-After', () => {
    test('when Retry-After is a number, should wait that duration instead of the backoff', async () => {
      server
        .replyWith({ status: 429, headers: { 'retry-after': '1' } })
        .alwaysReply({ status: 200, body: { ok: true } })

      const result = await http.request().get(server.url).retry({ retries: 1 }).execute()

      expect(result).toEqual({ ok: true })
      expect(server.attempts[1].at - server.attempts[0].at).toBeGreaterThanOrEqual(1000)
    })

    test('when Retry-After is an HTTP-date, should wait until that date', async () => {
      const retryAt = new Date(Date.now() + 2000).toUTCString()
      server.replyWith({ status: 503, headers: { 'retry-after': retryAt } }).alwaysReply({ status: 200 })

      await http.request().get(server.url).retry({ retries: 1 }).execute()

      expect(server.attempts[1].at - server.attempts[0].at).toBeGreaterThanOrEqual(900)
    })

    test('when Retry-After exceeds the retry budget, should fail fast', async () => {
      server.alwaysReply({ status: 429, headers: { 'retry-after': '10' } })

      const { result: error, elapsedMs } = await measure(() =>
        captureError(http.request().get(server.url).retry({ retries: 3 }).execute())
      )

      expect(error).toBeInstanceOf(ApiServiceUnavailableException)
      expect(server.attempts).toHaveLength(1)
      expect(elapsedMs).toBeLessThan(TIMING_TOLERANCE_MS)
      TestUtils.expectToHaveBeenCalledWith(loggerService.warn, {
        message: `Retry budget exhausted`,
        metadata: {
          retryAfter: 10_000
        }
      })
    })

    test('when Retry-After is invalid, should fall back to the backoff', async () => {
      server.replyWith({ status: 503, headers: { 'retry-after': 'soon' } }).alwaysReply({ status: 200 })

      await http.request().get(server.url).retry({ retries: 1 }).execute()

      expect(server.attempts).toHaveLength(2)
      expect(server.attempts[1].at - server.attempts[0].at).toBeLessThan(TIMING_TOLERANCE_MS)
    })
  })

  describe('retry budget', () => {
    test('when a retry budget is configured, should keep attempts and backoff within it', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(1)
      server.alwaysReply({ status: 503, delayMs: 600 })
      const retryBudgetMs = 3000

      const { result: error, elapsedMs } = await measure(() =>
        captureError(http.request().get(server.url).retry({ retries: 3, retryBudgetMs }).execute())
      )

      expect(server.attempts.length).toBeGreaterThanOrEqual(2)
      expect(elapsedMs).toBeLessThan(retryBudgetMs + TIMING_TOLERANCE_MS)
      expect(error).toBeInstanceOf(BaseException)
    })

    test('when the retry budget is shorter than the request timeout, should cap the first attempt', async () => {
      server.alwaysReply({ status: 200, delayMs: 800 })
      const retryBudgetMs = 100

      const { result: error, elapsedMs } = await measure(() =>
        captureError(http.request().get(server.url).retry({ retries: 2, retryBudgetMs }).execute())
      )

      expect(error.statusCode).toBe(408)
      expect(server.attempts).toHaveLength(1)
      expect(elapsedMs).toBeLessThan(retryBudgetMs + TIMING_TOLERANCE_MS)
    })

    test('when calculating the retry budget, should account for every attempt', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(0.1)
      server.alwaysReply({ status: 503, delayMs: 100 })
      const retryBudgetMs = 1200

      const { elapsedMs } = await measure(() =>
        captureError(http.request().get(server.url).retry({ retries: 5, retryBudgetMs }).execute())
      )

      expect(server.attempts).toHaveLength(3)
      expect(elapsedMs).toBeLessThan(retryBudgetMs + TIMING_TOLERANCE_MS)
    })

    test('when jitter changes the retry delay, should schedule using the actual delay', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(0.1)
      server.alwaysReply({ status: 503, delayMs: 100 })

      await captureError(http.request().get(server.url).retry({ retries: 3 }).execute())

      expect(server.attempts).toHaveLength(4)
    })

    test('when a retry attempt would exceed the budget, should abort it', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(1)
      server.replyWith({ status: 503, delayMs: 600 }).alwaysReply({ status: 200, delayMs: 2000 })
      const retryBudgetMs = 3000

      const { result: error, elapsedMs } = await measure(() =>
        captureError(http.request().get(server.url).retry({ retries: 3, retryBudgetMs }).execute())
      )

      expect(server.attempts).toHaveLength(2)
      expect(error.statusCode).toBe(408)
      expect(elapsedMs).toBeLessThan(retryBudgetMs + TIMING_TOLERANCE_MS)
    })

    test('when retryBudgetMs exceeds DEPENDENCY_TIMEOUT_MS, should cap it', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(1)
      server.alwaysReply({ status: 503, delayMs: 1500 })
      const dependencyTimeoutMs = TimeoutBudget.DEPENDENCY_TIMEOUT_MS

      const { elapsedMs } = await measure(() =>
        captureError(http.request().get(server.url).retry({ retries: 3, retryBudgetMs: 10_000 }).execute())
      )

      expect(dependencyTimeoutMs).toBe(4000)
      expect(server.attempts).toHaveLength(2)
      expect(elapsedMs).toBeLessThan(dependencyTimeoutMs + TIMING_TOLERANCE_MS)
    })

    test('when the inbound deadline expires during retries, should stop retrying', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(0.1)
      server.alwaysReply({ status: 503, delayMs: 100 })

      const deadlineMs = 1000 + TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS

      const { elapsedMs } = await measure(() =>
        Deadline.fromTimeout(deadlineMs).run(() =>
          captureError(http.request().get(server.url).retry({ retries: 3 }).execute())
        )
      )

      expect(server.attempts).toHaveLength(3)
      expect(elapsedMs).toBeLessThan(deadlineMs)
    })

    test('when the remaining deadline is within the response margin, should not call the dependency', async () => {
      server.alwaysReply({ status: 200 })

      const error = await Deadline.fromTimeout(TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS / 2).run(() =>
        captureError(http.request().get(server.url).execute())
      )

      expect(error).toBeInstanceOf(ApiTimeoutException)
      expect(error.Medatada.code).toBe('REQUEST_DEADLINE_EXPIRED')
      expect(server.attempts).toHaveLength(0)
    })

    test('when an inbound deadline is active, should end the attempt before the response margin', async () => {
      server.alwaysReply({ status: 200, delayMs: 1000 })
      const deadlineMs = 500

      const { result: error, elapsedMs } = await measure(() =>
        Deadline.fromTimeout(deadlineMs).run(() => captureError(http.request().get(server.url).execute()))
      )

      expect(error).toBeInstanceOf(ApiTimeoutException)
      expect(elapsedMs).toBeLessThan(deadlineMs - TimeoutBudget.RESPONSE_SAFETY_MARGIN_MS + TIMING_TOLERANCE_MS)
    })

    test('when the inbound deadline limits the retry window, should not retry beyond it', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(1)
      server.alwaysReply({ status: 503, delayMs: 300 })
      const deadlineMs = 1500

      const { elapsedMs } = await measure(() =>
        Deadline.fromTimeout(deadlineMs).run(() =>
          captureError(http.request().get(server.url).retry({ retries: 3 }).execute())
        )
      )

      expect(server.attempts).toHaveLength(1)
      expect(elapsedMs).toBeLessThan(deadlineMs)
    })
  })

  describe('timeout', () => {
    test('when a timeout is configured on the HttpResilienceService instance, should respect it', async () => {
      const service = new HttpResilienceService({
        loggerService,
        circuitBreakerEvents: new CircuitBreakerHttpEvents(loggerService),
        options: {
          timeout: 300
        }
      })
      server.alwaysReply({ status: 200, delayMs: 1000 })

      const { elapsedMs } = await measure(() => captureError(service.request().get(server.url).execute()))

      expect(elapsedMs).toBeLessThan(300 + TIMING_TOLERANCE_MS)
    })

    test('when .timeout() is configured on the request, should convert its timeout to a 408', async () => {
      server.alwaysReply({ status: 200, delayMs: 1000 })

      const { result: error, elapsedMs } = await measure(() =>
        captureError(http.request().get(server.url).timeout(300).execute())
      )

      expect(error.statusCode).toBe(408)
      expect(elapsedMs).toBeLessThan(300 + TIMING_TOLERANCE_MS)
    })

    test('when the inbound deadline is shorter than .timeout(), should cap the request timeout', async () => {
      server.alwaysReply({ status: 200, delayMs: 1500 })

      const { elapsedMs } = await measure(() =>
        Deadline.fromTimeout(400).run(() => captureError(http.request().get(server.url).timeout(3000).execute()))
      )

      expect(elapsedMs).toBeLessThan(400 + TIMING_TOLERANCE_MS)
    })

    test('when raw Axios timeout is zero, should still cap the request to an active deadline', async () => {
      server.alwaysReply({ status: 200, delayMs: 1500 })
      const deadlineMs = 1200

      const { result: error, elapsedMs } = await measure(() =>
        Deadline.fromTimeout(deadlineMs).run(() =>
          captureError(http.request().get(server.url, { timeout: 0 }).execute())
        )
      )

      expect(error).toBeInstanceOf(ApiTimeoutException)
      expect(server.attempts).toHaveLength(1)
      expect(elapsedMs).toBeLessThan(deadlineMs + TIMING_TOLERANCE_MS)
    })

    test('when the inbound deadline has expired, should fail fast with a timeout error', async () => {
      server.alwaysReply({ status: 200, delayMs: 1500 })

      const { result: error, elapsedMs } = await measure(() =>
        new Deadline(Date.now() - 1).run(() => captureError(http.request().get(server.url).execute()))
      )

      expect(error.statusCode).toBe(408)
      expect(server.attempts).toHaveLength(0)
      expect(elapsedMs).toBeLessThan(TIMING_TOLERANCE_MS)
    })
  })

  describe('context propagation', () => {
    test('when forwarding request context, should always propagate traceid and authorization only when requested', async () => {
      const context = { correlationId: 'correlationId-123', authorization: 'Bearer token' }

      const deadline = new Deadline(Date.now() + 10_000)

      await deadline.run(() =>
        RequestContextStore.run(context, async () => {
          await http
            .request()
            .get(server.url)
            .header('X-Request-Deadline', String(deadline.expiresAt + 60_000))
            .execute()
          await http.request().get(server.url).propagateAuthorization().execute()
        })
      )

      expect(server.attempts[0].headers[CORRELATION_ID_HEADER]).toBe('correlationId-123')
      expect(server.attempts[0].headers['x-request-deadline']).toBe(
        String(TimeoutBudget.getPropagatedDeadline(deadline))
      )
      expect(server.attempts[0].headers.authorization).toBeUndefined()
      expect(server.attempts[1].headers.authorization).toBe('Bearer token')
    })
  })

  describe('header casing', () => {
    test('when headers use different casing for the same key, should send one header with the latest value', async () => {
      await http
        .request()
        .get(server.url)
        .headers({ 'X-Trace': 'from headers' })
        .header('x-trace', 'from header')
        .execute()

      expect(server.attempts[0].headers['x-trace']).toBe('from header')
    })
  })

  describe('sensitive data', () => {
    test('when logging a failed request as curl, should mask sensitive fields, headers, and query params', async () => {
      server.alwaysReply({ status: 400 })
      const payload = { name: 'john', password: 'super-secret', cpf: '12345678900', token: 'token-secret' }

      const error = await captureError(
        http
          .request()
          .post(`${server.url}/login?api_key=query-secret&page=1`, payload)
          .headers({
            Authorization: 'Bearer header-secret',
            Cookie: 'session=cookie-secret',
            'x-api-key': 'api-key-secret',
            'x-request-source': 'visible'
          })
          .execute()
      )
      const curl = (error.cause as CustomAxiosError).curl

      expect(curl).toEqual(expect.stringContaining('john'))
      expect(curl).toEqual(expect.stringContaining('page=1'))
      expect(curl).toEqual(expect.stringContaining('visible'))
      ;[
        'super-secret',
        '12345678900',
        'token-secret',
        'header-secret',
        'cookie-secret',
        'api-key-secret',
        'query-secret'
      ].forEach((secret) => {
        expect(curl).not.toContain(secret)
      })
    })
  })

  describe('concurrency', () => {
    test('when requests run under different deadlines concurrently, should isolate each deadline', async () => {
      server.alwaysReply({ status: 200, body: { ok: true }, delayMs: 800 })

      const [shortDeadlineError, longDeadlineResult] = await Promise.all([
        Deadline.fromTimeout(500).run(() => captureError(http.request().get(`${server.url}/short-deadline`).execute())),
        Deadline.fromTimeout(1500).run(() => http.request().get(`${server.url}/long-deadline`).execute())
      ])

      expect(shortDeadlineError.statusCode).toBe(408)
      expect(longDeadlineResult).toEqual({ ok: true })
      expect(server.attempts.map(({ path }) => path).sort((a, b) => a!.localeCompare(b!))).toEqual([
        '/long-deadline',
        '/short-deadline'
      ])
    })

    test('when requests run in parallel on the same instance, should isolate retry configuration', async () => {
      server.alwaysReply({ status: 503 })

      await Promise.all([
        captureError(http.request().get(`${server.url}/a`).retry({ retries: 2 }).execute()),
        captureError(http.request().get(`${server.url}/b`).execute()),
        captureError(
          http
            .request()
            .get(`${server.url}/c`)
            .retry({ retries: 2, retryStatusCodes: [418] })
            .execute()
        ),
        captureError(http.request().get(`${server.url}/d`).retry({ retries: 1 }).execute())
      ])

      const attemptsByPath = (path: string) => server.attempts.filter((attempt) => attempt.path === path)
      expect(attemptsByPath('/a')).toHaveLength(3)
      expect(attemptsByPath('/b')).toHaveLength(1)
      expect(attemptsByPath('/c')).toHaveLength(1)
      expect(attemptsByPath('/d')).toHaveLength(2)
    })
  })

  describe('error conversion', () => {
    test('when the upstream body has description and message, should use the description', async () => {
      server.alwaysReply({ status: 503, body: { description: 'from description', message: 'from message' } })

      const error = await captureError(http.request().get(server.url).execute())

      expect(error.message).toBe('from description')
    })

    test('when the error message is generic, should prefer the upstream response message', async () => {
      const requestError = Object.assign(
        new CustomAxiosError('Request failed with status code 503', 'ERR_BAD_RESPONSE'),
        {
          response: { status: 503, data: { message: 'upstream message' } }
        }
      )
      const request = new HttpBuilder(
        axios.create(),
        async () => {
          throw requestError
        },
        undefined
      )

      const error = await captureError(request.get(server.url).execute())

      expect(error.statusCode).toBe(503)
      expect(error.message).toBe('upstream message')
    })

    it.each([
      [400, ApiBadRequestException],
      [404, ApiNotFoundException],
      [409, ApiConflictException],
      [422, ApiUnprocessableEntityException],
      [502, ApiBadGatewayException],
      [503, ApiServiceUnavailableException],
      [418, ApiInternalServerException]
    ])('should convert status %i to %p', async (status, ExceptionClass) => {
      server.alwaysReply({ status })

      const error = await captureError(http.request().get(server.url).execute())

      expect(error).toBeInstanceOf(ExceptionClass)
    })

    test('when upstream returns 401, should convert it to 503 (dependency credentials invalid)', async () => {
      server.alwaysReply({ status: 401 })

      const error = await captureError(http.request().get(server.url).execute())

      expect(error).toBeInstanceOf(ApiServiceUnavailableException)
      expect(error.statusCode).toBe(503)
      expect(error.Medatada.upstreamStatus).toBe(401)
    })

    test('when upstream returns 403, should convert it to 503 (dependency credentials invalid)', async () => {
      server.alwaysReply({ status: 403 })

      const error = await captureError(http.request().get(server.url).execute())

      expect(error).toBeInstanceOf(ApiServiceUnavailableException)
      expect(error.statusCode).toBe(503)
      expect(error.Medatada.upstreamStatus).toBe(403)
    })

    test('when upstream returns 401 with propagateAuth and a user token, should keep 401', async () => {
      server.alwaysReply({ status: 401 })
      const context = { correlationId: 'correlationId', authorization: 'Bearer user-token' }

      const error = await RequestContextStore.run(context, () =>
        captureError(http.request().get(server.url).propagateAuthorization().execute())
      )

      expect(error).toBeInstanceOf(ApiUnauthorizedException)
      expect(error.statusCode).toBe(401)
      expect(error.Medatada.upstreamStatus).toBe(401)
    })

    test('when upstream returns 403 with propagateAuth and a user token, should keep 403', async () => {
      server.alwaysReply({ status: 403 })
      const context: RequestContext = { correlationId: 'correlationId', authorization: 'Bearer user-token' }

      const error = await RequestContextStore.run(context, () =>
        captureError(http.request().get(server.url).propagateAuthorization().execute())
      )

      expect(error).toBeInstanceOf(ApiForbiddenException)
      expect(error.statusCode).toBe(403)
      expect(error.Medatada.upstreamStatus).toBe(403)
    })

    test('when upstream returns 401 with propagateAuth but no user token, should convert to 503', async () => {
      server.alwaysReply({ status: 401 })
      const context: RequestContext = { correlationId: 'trace' }

      const error = await RequestContextStore.run(context, () =>
        captureError(http.request().get(server.url).propagateAuthorization().execute())
      )

      expect(error).toBeInstanceOf(ApiServiceUnavailableException)
      expect(error.statusCode).toBe(503)
      expect(error.Medatada.upstreamStatus).toBe(401)
    })

    it.each([
      ['message', { message: 'from message' }, 'from message'],
      ['description', { description: 'from description' }, 'from description'],
      ['error.message', { error: { message: 'from error.message' } }, 'from error.message'],
      ['statusText when the body has no message', {}, 'Not Found']
    ])('should extract the error message from %s', async (_, body, expectedMessage) => {
      server.alwaysReply({ status: 404, body })

      const error = await captureError(http.request().get(server.url).execute())

      expect(error.message).toBe(expectedMessage)
    })

    test('when an upstream returns 429, should convert it to 503 and retain the original status in logs', async () => {
      server.alwaysReply({ status: 429, body: { message: 'rate limited' } })

      const error = await captureError(http.request().get(server.url).execute())

      expect(error).toBeInstanceOf(ApiServiceUnavailableException)
      expect(error.statusCode).toBe(503)
      expect(error.message).toBe('rate limited')
      expect(error.Medatada.upstreamStatus).toBe(429)
    })

    test('when converting an Axios error, should preserve it and its request metadata on the exception', async () => {
      server.alwaysReply({ status: 404 })

      const error = await captureError(http.request().delete(`${server.url}/users/1`).execute())

      expect(error.cause).toBeDefined()
      expect(error.metadata).toEqual(
        TestUtils.objectContaining<ParametersType>({
          url: `${server.url}/users/1`,
          method: 'DELETE',
          operation: 'HttpBuilder'
        })
      )
    })
  })

  describe('http verbs', () => {
    it.each(['put', 'patch'] as const)('should send %s with the same body on every retry', async (verb) => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true } })
      const payload = { name: 'john' }

      const result = await http.request()[`${verb}`](server.url, payload).retry({ retries: 1 }).execute()

      expect(result).toEqual({ ok: true })
      expect(server.attempts).toHaveLength(2)
      server.attempts.forEach((attempt) => {
        expect(attempt.method).toBe(verb.toUpperCase())
        expect(JSON.parse(attempt.body)).toEqual(payload)
      })
    })

    test('when retrying a DELETE request, should send it without a body', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 204 })

      await http.request().delete(server.url).retry({ retries: 1 }).execute()

      expect(server.attempts).toHaveLength(2)
      server.attempts.forEach((attempt) => {
        expect(attempt.method).toBe('DELETE')
        expect(attempt.body).toBe('')
      })
    })
  })

  describe('payload size limits', () => {
    const bodyOfSize = (size: number) => ({ data: 'x'.repeat(size) })

    test('when a default response limit is configured, should apply it to the HttpResilienceService instance', () => {
      const service = new HttpResilienceService({ loggerService })

      expect(HttpResilienceService.DEFAULT_MAX_RESPONSE_SIZE_BYTES).toBe(ByteSize.fromMegabytes(10))
      expect(HttpResilienceService.DEFAULT_MAX_REQUEST_SIZE_BYTES).toBe(ByteSize.fromMegabytes(10))
      expect(service['axios'].defaults.maxContentLength).toBe(HttpResilienceService.DEFAULT_MAX_RESPONSE_SIZE_BYTES)
      expect(service['axios'].defaults.maxBodyLength).toBe(HttpResilienceService.DEFAULT_MAX_REQUEST_SIZE_BYTES)
    })

    test('when the response is below the limit, should accept it', async () => {
      server.alwaysReply({ status: 200, body: bodyOfSize(ByteSize.fromKilobytes(1)) })

      const result = await http.request().get(server.url).maxResponseSize(ByteSize.fromKilobytes(2)).execute()

      expect(result).toEqual(bodyOfSize(ByteSize.fromKilobytes(1)))
    })

    test('when the response exceeds the limit, should fail with 502 without retrying', async () => {
      server.alwaysReply({ status: 200, body: bodyOfSize(ByteSize.fromKilobytes(4)) })

      const error = await captureError(
        http.request().get(server.url).maxResponseSize(ByteSize.fromKilobytes(1)).retry({ retries: 3 }).execute()
      )

      expect(error).toBeInstanceOf(ApiBadGatewayException)
      expect(error.statusCode).toBe(502)
      expect(error.message).toContain('maxContentLength')
      expect(server.attempts).toHaveLength(1)
    })

    test('when an oversized response has a retryable 5xx status, should not retry it', async () => {
      server.alwaysReply({ status: 200, body: bodyOfSize(ByteSize.fromKilobytes(4)) })

      await captureError(
        http
          .request()
          .get(server.url)
          .maxResponseSize(ByteSize.fromKilobytes(1))
          .retry({ retries: 3, retryStatusCodes: [500, 502] })
          .execute()
      )

      expect(server.attempts).toHaveLength(1)
    })

    test('when a gzip response is decompressed, should enforce the limit on its decompressed size', async () => {
      server.alwaysReply({ status: 200, body: bodyOfSize(ByteSize.fromKilobytes(64)), gzip: true })

      const error = await captureError(
        http.request().get(server.url).maxResponseSize(ByteSize.fromKilobytes(16)).execute()
      )

      expect(error.statusCode).toBe(502)
    })

    test('when the request overrides the response limit, should allow a larger limit than the instance default', async () => {
      const service = new HttpResilienceService({
        loggerService,
        circuitBreakerEvents: new CircuitBreakerHttpEvents(loggerService),
        options: {
          maxContentLength: ByteSize.fromKilobytes(1)
        }
      })
      server.alwaysReply({ status: 200, body: bodyOfSize(ByteSize.fromKilobytes(4)) })

      const instanceError = await captureError(service.request().get(server.url).execute())
      const result = await service.request().get(server.url).maxResponseSize(ByteSize.fromKilobytes(8)).execute()

      expect(instanceError.statusCode).toBe(502)
      expect(result).toEqual(bodyOfSize(ByteSize.fromKilobytes(4)))
    })

    test('when the limit is configured through the verb options, should apply it', async () => {
      server.alwaysReply({ status: 200, body: bodyOfSize(ByteSize.fromKilobytes(4)) })

      const error = await captureError(
        http
          .request()
          .get(server.url, { maxContentLength: ByteSize.fromKilobytes(1) })
          .execute()
      )

      expect(error.statusCode).toBe(502)
    })

    test('when a request body exceeds the limit, should fail with 500 without sending or retrying it', async () => {
      server.alwaysReply({ status: 503 })

      const error = await captureError(
        http
          .request()
          .post(server.url, bodyOfSize(ByteSize.fromKilobytes(4)))
          .maxRequestSize(ByteSize.fromKilobytes(1))
          .retry({ retries: 3 })
          .execute()
      )

      expect(error).toBeInstanceOf(ApiPayloadTooLargeException)
      expect(error.message).toContain('maxBodyLength')
      expect(server.attempts).toHaveLength(0)
      expect(loggerService.warn).not.toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('Retry scheduled') })
      )
    })

    it.each([Infinity, -1])('should allow an unlimited size with %p and log a warning', async (unlimited) => {
      const service = new HttpResilienceService({
        loggerService,
        circuitBreakerEvents: new CircuitBreakerHttpEvents(loggerService),
        options: {
          maxContentLength: ByteSize.fromKilobytes(1),
          maxBodyLength: 1
        }
      })
      server.alwaysReply({ status: 200, body: bodyOfSize(ByteSize.fromKilobytes(4)) })

      const result = await service
        .request()
        .post(server.url, bodyOfSize(ByteSize.fromKilobytes(1)))
        .maxResponseSize(unlimited)
        .maxRequestSize(unlimited)
        .execute()

      expect(result).toEqual(bodyOfSize(ByteSize.fromKilobytes(4)))
      TestUtils.expectToHaveBeenCalledWith(loggerService.warn, {
        message: 'HTTP request without payload size limit',
        metadata: { unlimited: ['response', 'request'], url: server.url, method: 'POST' }
      })
    })

    test('when an unlimited request is retried, should log the warning only once', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true } })

      await http.request().get(server.url).maxResponseSize(Infinity).retry({ retries: 1 }).execute()

      const warnings = loggerService.warn.mock.calls.filter(
        ([log]) => log.message === 'HTTP request without payload size limit'
      )
      expect(server.attempts).toHaveLength(2)
      expect(warnings).toHaveLength(1)
    })

    test('when response limits are configured, should not log the unlimited warning', async () => {
      await http.request().get(server.url).execute()

      expect(loggerService.warn).not.toHaveBeenCalledWith(
        expect.objectContaining({ message: 'HTTP request without payload size limit' })
      )
    })

    it.each([0, -2, 1.5, NaN])('should reject an invalid size %p', (invalid) => {
      expect(() => http.request().get(server.url).maxResponseSize(invalid)).toThrow(ApiInternalServerException)
      expect(() => http.request().get(server.url).maxRequestSize(invalid)).toThrow(ApiInternalServerException)
    })
  })

  describe('response schema', () => {
    const UserSchema = Schema.object({
      id: Schema.number(),
      name: Schema.string().transform((name) => name.toUpperCase())
    })

    test('when the response matches the schema, should return its transformed value without unknown keys', async () => {
      server.alwaysReply({ status: 200, body: { id: 1, name: 'john', extra: 'ignored' } })

      const user: { id: number; name: string } = await http.request().get(server.url).schema(UserSchema).execute()

      expect(user).toEqual({ id: 1, name: 'JOHN' })
    })

    test('when the response fails schema validation, should throw 502 with issues in upstreamIssues only', async () => {
      server.alwaysReply({ status: 200, body: { id: 'not-a-number', name: 'john' } })

      const error = await captureError(http.request().get(server.url).schema(UserSchema).execute())

      expect(error).toBeInstanceOf(ApiBadGatewayException)
      expect(error.statusCode).toBe(502)
      expect(error.Medatada.details).toBeUndefined()
      expect(error.metadata).toEqual(
        expect.objectContaining({
          url: server.url,
          method: 'GET',
          status: 200,
          upstreamIssues: [expect.objectContaining({ path: ['id'], code: 'invalid_type' })]
        })
      )
    })

    test('when the response does not match the schema, should not retry', async () => {
      server.alwaysReply({ status: 200, body: { id: 'not-a-number', name: 'john' } })

      await captureError(http.request().get(server.url).retry({ retries: 3 }).schema(UserSchema).execute())

      expect(server.attempts).toHaveLength(1)
    })

    test('when the upstream returns an error response, should not validate its body against the success schema', async () => {
      server.alwaysReply({ status: 404, body: { message: 'user not found' } })

      const error = await captureError(http.request().get(server.url).schema(UserSchema).execute())

      expect(error).toBeInstanceOf(ApiNotFoundException)
      expect(error.message).toBe('user not found')
    })

    test('when a retry succeeds, should validate the successful response', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { id: 1, name: 'john' } })

      const user = await http.request().get(server.url).retry({ retries: 1 }).schema(UserSchema).execute()

      expect(user).toEqual({ id: 1, name: 'JOHN' })
      expect(server.attempts).toHaveLength(2)
    })

    test('when the response schema has async refinements, should validate them', async () => {
      const AsyncSchema = Schema.object({ id: Schema.number() }).refine(async ({ id }) => id > 0, 'id must be positive')
      server.alwaysReply({ status: 200, body: { id: -1 } })

      const error = await captureError(http.request().get(server.url).schema(AsyncSchema).execute())

      expect(error.statusCode).toBe(502)
    })

    test('when the request verb changes, should keep the response schema (no silent reset)', async () => {
      server.alwaysReply({ status: 200, body: { id: 1, name: 'john' } })

      const user = await http.request().get(server.url).schema(UserSchema).post(server.url, {}).execute()

      expect(user).toEqual({ id: 1, name: 'JOHN' })
    })

    test('when the request verb changes and response does not match schema, should throw 502', async () => {
      server.alwaysReply({ status: 200, body: { anything: true } })

      const error = await captureError(http.request().get(server.url).schema(UserSchema).post(server.url, {}).execute())

      expect(error).toBeInstanceOf(ApiBadGatewayException)
      expect(error.statusCode).toBe(502)
    })

    test('when deriving a builder, should not affect its source builder', async () => {
      server.alwaysReply({ status: 200, body: { anything: true } })
      const base = http.request().get(server.url)

      await captureError(base.schema(UserSchema).execute())
      const result = await base.execute()

      expect(result).toEqual({ anything: true })
    })
  })

  describe('builder composition', () => {
    test('when deriving multiple builders from the same base, should not leak headers, timeout, or retry settings', async () => {
      server.alwaysReply({ status: 503, delayMs: 400 })
      const base = http.request().headers({ 'x-base': 'base' })

      const derivedWithOverrides = base.get(`${server.url}/a`).header('x-a', 'a').timeout(200).retry({ retries: 2 })
      const derivedPlain = base.get(`${server.url}/b`)

      const errorA = await captureError(derivedWithOverrides.execute())
      const errorB = await captureError(derivedPlain.execute())

      const attemptsA = server.attempts.filter((attempt) => attempt.path === '/a')
      const attemptsB = server.attempts.filter((attempt) => attempt.path === '/b')

      expect(errorA.statusCode).toBe(408)
      expect(attemptsA).toHaveLength(3)
      expect(attemptsA[0].headers['x-a']).toBe('a')

      expect(errorB.statusCode).toBe(503)
      expect(attemptsB).toHaveLength(1)
      expect(attemptsB[0].headers['x-base']).toBe('base')
      expect(attemptsB[0].headers['x-a']).toBeUndefined()
    })

    test('when switching verbs on the base builder, should keep its configured options', async () => {
      server.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true } })

      const result = await http
        .request()
        .header('x-base', 'base')
        .retry({ retries: 1 })
        .get(`${server.url}/first`)
        .post(`${server.url}/second`, { id: 1 })
        .execute()

      expect(result).toEqual({ ok: true })
      expect(server.attempts).toHaveLength(2)
      server.attempts.forEach((attempt) => {
        expect(attempt.method).toBe('POST')
        expect(attempt.path).toBe('/second')
        expect(attempt.headers['x-base']).toBe('base')
      })
    })
  })

  describe('retry interruption', () => {
    it.each([
      ['a non-retryable status', { status: 400 }],
      ['a status outside the custom retryable list', { status: 404 }]
    ])(
      'when a retry fails with %s mid-sequence, should stop without exhausting the attempts',
      async (_, finalReply) => {
        const retryInput = finalReply.status === 404 ? { retries: 3, retryStatusCodes: [503] } : { retries: 3 }

        server.replyWith({ status: 503 }, finalReply).alwaysReply({ status: 200 })

        const error = await captureError(http.request().get(server.url).retry(retryInput).execute())

        expect(error.statusCode).toBe(finalReply.status)
        expect(server.attempts).toHaveLength(2)
        expect(loggerService.warn).not.toHaveBeenCalledWith(
          expect.objectContaining({ message: expect.stringContaining('All retry attempts failed') })
        )
      }
    )

    test('when a mid-sequence failure maps to a different status, should convert it like a first-attempt failure', async () => {
      server.replyWith({ status: 503 }, { status: 418 }).alwaysReply({ status: 200 })

      const error = await captureError(
        http
          .request()
          .get(server.url)
          .retry({ retries: 3, retryStatusCodes: [503] })
          .execute()
      )

      expect(server.attempts).toHaveLength(2)
      expect(error).toBeInstanceOf(ApiInternalServerException)
      expect(error.statusCode).toBe(500)
    })

    test('when the budget aborts the last possible retry, should log the budget exhaustion without the attempts-exhausted log', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(1)
      server.alwaysReply({ status: 503, delayMs: 600 })
      const retryBudgetMs = 3000

      await captureError(http.request().get(server.url).retry({ retries: 3, retryBudgetMs }).execute())

      TestUtils.expectToHaveBeenCalledWith(loggerService.warn, {
        message: expect.stringContaining('Retry budget exhausted')
      })
    })
  })

  describe('retry configuration chaining', () => {
    test('when .retry() is called twice, the last retries value should win', async () => {
      server.alwaysReply({ status: 503 })

      await captureError(http.request().get(server.url).retry({ retries: 1 }).retry({ retries: 3 }).execute())

      expect(server.attempts).toHaveLength(4)
    })

    test('when the second .retry() omits retryStatusCodes, should keep the previously configured list', async () => {
      server.replyWith({ status: 418 }, { status: 503 }).alwaysReply({ status: 200 })

      const error = await captureError(
        http
          .request()
          .get(server.url)
          .retry({ retries: 3, retryStatusCodes: [418] })
          .retry({ retries: 3 })
          .execute()
      )

      expect(server.attempts).toHaveLength(2)
      expect(error.statusCode).toBe(503)
    })

    test('when the second .retry() omits retryBudgetMs, should keep the previously configured budget', async () => {
      TestUtils.spyOn(Math, 'random').mockReturnValue(1)
      server.alwaysReply({ status: 503, delayMs: 600 })

      const { elapsedMs } = await measure(() =>
        captureError(
          http.request().get(server.url).retry({ retries: 5, retryBudgetMs: 1500 }).retry({ retries: 5 }).execute()
        )
      )

      expect(elapsedMs).toBeLessThan(1500 + TIMING_TOLERANCE_MS)
      expect(server.attempts.length).toBeLessThan(6)
    })
  })

  describe('same-builder concurrency', () => {
    test('when the same builder is executed concurrently, both executions should complete independently', async () => {
      server.alwaysReply({ status: 200, body: { ok: true } })
      const request = http.request().get(`${server.url}/same`).header('x-shared', 'yes')

      const [first, second] = await Promise.all([request.execute(), request.execute()])

      expect(first).toEqual({ ok: true })
      expect(second).toEqual({ ok: true })
      expect(server.attempts).toHaveLength(2)
      server.attempts.forEach((attempt) => {
        expect(attempt.path).toBe('/same')
        expect(attempt.headers['x-shared']).toBe('yes')
      })
    })

    test('when headers are changed between two executions, the in-flight request should not be affected', async () => {
      server.alwaysReply({ status: 200, body: { ok: true }, delayMs: 200 })
      const request = http.request().get(server.url)

      const [inFlight] = await Promise.all([
        request.execute(),
        new Promise<void>((resolve) =>
          setTimeout(() => {
            request.header('x-late', 'late')
            resolve()
          }, 50)
        )
      ])
      const lateRequest = request.header('x-late', 'late')
      await lateRequest.execute()

      expect(inFlight).toEqual({ ok: true })
      expect(server.attempts[0].headers['x-late']).toBeUndefined()
      expect(server.attempts[1].headers['x-late']).toBe('late')
    })

    test('configuration methods return a copy and do not mutate the original builder', async () => {
      server.alwaysReply({ status: 200, body: { ok: true } })
      const base = http.request().get(server.url)

      const withHeader = base.header('x-extra', 'extra')
      const withTimeout = base.timeout(500)
      const withRetry = base.retry({ retries: 1 })

      // Original builder must be unchanged
      await base.execute()
      expect(server.attempts[0].headers['x-extra']).toBeUndefined()
      expect(server.attempts[0].headers['x-timeout']).toBeUndefined()

      // Copies carry their own configuration
      await withHeader.execute()
      expect(server.attempts[1].headers['x-extra']).toBe('extra')

      await withTimeout.execute()
      expect(server.attempts[2].headers['x-extra']).toBeUndefined()

      await withRetry.execute()
      expect(server.attempts[3].headers['x-extra']).toBeUndefined()
    })
  })

  describe('deadline header casing', () => {
    test('when a user header sets the deadline with different casing, should replace it case-insensitively', async () => {
      const deadline = new Deadline(Date.now() + 10_000)
      server.alwaysReply({ status: 200 })

      await deadline.run(() =>
        http
          .request()
          .get(server.url)
          .header('X-Request-DEADLINE', String(deadline.expiresAt + 60_000))
          .execute()
      )

      const deadlineHeaders = Object.keys(server.attempts[0].headers).filter((name) =>
        name.toLowerCase().includes('deadline')
      )
      expect(deadlineHeaders).toHaveLength(1)
      expect(server.attempts[0].headers[deadlineHeaders[0]]).toBe(String(TimeoutBudget.getPropagatedDeadline(deadline)))
    })
  })

  describe('429 with retries', () => {
    test('when retries are exhausted on 429, should still convert the final error to 503 keeping the upstream status', async () => {
      server.alwaysReply({ status: 429, body: { message: 'rate limited' } })

      const error = await captureError(
        http
          .request()
          .get(server.url)
          .retry({ retries: 2, retryStatusCodes: [429] })
          .execute()
      )

      expect(server.attempts).toHaveLength(3)
      expect(error).toBeInstanceOf(ApiServiceUnavailableException)
      expect(error.statusCode).toBe(503)
      expect(error.Medatada.upstreamStatus).toBe(429)
      TestUtils.expectToHaveBeenCalledWith(loggerService.warn, {
        message: 'All retry attempts failed after 2 retries'
      })
    })
  })

  describe('retry scheduled logging', () => {
    test('when multiple retries are scheduled, should log each one exactly once', async () => {
      server.replyWith({ status: 503 }, { status: 503 }).alwaysReply({ status: 200 })

      await http.request().get(server.url).retry({ retries: 2 }).execute()

      const scheduledLogs = jest
        .mocked(loggerService.warn)
        .mock.calls.filter(([log]) => String(log?.message).startsWith('Retry scheduled'))
      expect(scheduledLogs).toHaveLength(2)
      expect(scheduledLogs.map(([log]) => log?.message)).toEqual([
        'Retry scheduled: attempt 1',
        'Retry scheduled: attempt 2'
      ])
    })
  })

  describe('payload limit on retry attempts', () => {
    test('when a retry attempt exceeds the response limit, should fail with 502 without further retries', async () => {
      server
        .replyWith({ status: 503, body: { message: 'try again' } })
        .alwaysReply({ status: 200, body: { data: 'x'.repeat(ByteSize.fromKilobytes(4)) } })

      const error = await captureError(
        http.request().get(server.url).maxResponseSize(ByteSize.fromKilobytes(1)).retry({ retries: 3 }).execute()
      )

      expect(server.attempts).toHaveLength(2)
      expect(error).toBeInstanceOf(ApiBadGatewayException)
      expect(error.statusCode).toBe(502)
    })
  })

  describe('schema with compressed responses', () => {
    const UserSchema = Schema.object({ id: Schema.number(), name: Schema.string() })

    test('when a gzipped response matches the schema, should decompress and validate it', async () => {
      server.alwaysReply({ status: 200, body: { id: 1, name: 'john' }, gzip: true })

      const user = await http.request().get(server.url).schema(UserSchema).execute()

      expect(user).toEqual({ id: 1, name: 'john' })
    })

    test('when a gzipped response fails schema validation, should throw 502', async () => {
      server.alwaysReply({ status: 200, body: { id: 'oops' }, gzip: true })

      const error = await captureError(http.request().get(server.url).schema(UserSchema).execute())

      expect(error).toBeInstanceOf(ApiBadGatewayException)
      expect(error.statusCode).toBe(502)
    })
  })
})

const captureError = async (promise: Promise<unknown>): Promise<BaseException> => {
  try {
    await promise
  } catch (error) {
    return error as BaseException
  }
  TestUtils.fail('expected request to fail')
}

const measure = async <T>(callback: () => Promise<T>): Promise<{ result: T; elapsedMs: number }> => {
  const startedAt = Date.now()
  const result = await callback()
  return { result, elapsedMs: Date.now() - startedAt }
}
