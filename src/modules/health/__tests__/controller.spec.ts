/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import { getConnectionToken } from '@nestjs/mongoose'

import { ICacheAdapter } from '@/infra/cache'
import { MongoConnectionName } from '@/infra/database'
import { MongoDatabasePrimaryModule } from '@/infra/database/mongo'
import { ILoggerAdapter } from '@/infra/logger'
import { EnvEnum } from '@/infra/secrets/types'
import { MockUtils, TestUtils } from '@/utils/test'
import type { AuthTestApp } from '@/utils/test/e2e'
import { AuthTestContext, TestMongoContainer } from '@/utils/test/e2e'

import { HealthController } from '../controller'
import { IHealthAdapter, IHealthCacheAdapter } from '../interfaces'
import { HealthModule } from '../module'
import type { HealthService } from '../service'
import { HealthStatus } from '../types'

describe(HealthController.name, () => {
  let context: AuthTestApp

  let cache: IHealthCacheAdapter
  let redis: ICacheAdapter

  const auth = new AuthTestContext()
  const mongoContainer = new TestMongoContainer()

  beforeAll(async () => {
    await auth.start()
    await mongoContainer.start()

    context = await auth.createApp({
      imports: [HealthModule, MongoDatabasePrimaryModule],
      configure: (builder) =>
        builder
          .overrideProvider(getConnectionToken(MongoConnectionName.PRIMARY))
          .useValue(mongoContainer.getConnection())
          .overrideProvider(ILoggerAdapter)
          .useValue(MockUtils.Infra.Logger()),
      excludeDefaultOverrides: []
    })
    redis = context.module.get(ICacheAdapter)
    cache = context.module.get(IHealthCacheAdapter)
  })

  beforeEach(async () => {
    await auth.up(context.module)
    cache.client.flushAll()
  })

  afterEach(async () => {
    await auth.down()
  })

  afterAll(async () => {
    await context?.app?.close()
    await mongoContainer.close()
    await auth.close()
  })

  describe('failures', () => {
    const fail = () => {
      throw TestUtils.thirdPartyError('cache unavailable')
    }

    it('/GET /health/ready when redis is down, should answer 503', async () => {
      MockUtils.spyOn(redis, 'ping').mockRejectedValue(TestUtils.thirdPartyError('redis unavailable'))

      await context.request.public(`get`, '/health/ready').expect(503)
    })

    it('/GET /health/ready when the health cache fails, should still check the dependencies', async () => {
      const get = MockUtils.spyOn(cache, 'get').mockImplementation(fail)
      const set = MockUtils.spyOn(cache, 'set').mockImplementation(fail)

      const response = await context.request.public(`get`, '/health/ready').expect(200)

      expect(response.body.status).toBe(HealthStatus.UP)
      expect(get).toHaveBeenCalled()
      expect(set).toHaveBeenCalled()
    })

    it('when redis ping rejects, should report only redis as DOWN', async () => {
      const healthService = context.module.get(IHealthAdapter)
      MockUtils.spyOn(redis, 'ping').mockRejectedValue(TestUtils.thirdPartyError('redis unavailable'))

      const { dependencies } = await healthService.checkDependencies()

      expect(dependencies.redis.status).toBe(HealthStatus.DOWN)
      expect(dependencies.postgres.status).toBe(HealthStatus.UP)
      expect(dependencies.mongo.status).toBe(HealthStatus.UP)
    })

    it('when redis ping never answers, should report it as DOWN after the check timeout', async () => {
      const healthService: HealthService = context.module.get(IHealthAdapter)
      MockUtils.spyOn(redis, 'ping').mockImplementation(() => new Promise<never>(() => undefined))

      const { dependencies } = await healthService.checkDependencies()

      expect(dependencies.redis.status).toBe(HealthStatus.DOWN)
      expect(dependencies.redis.latencyMs).toBeGreaterThanOrEqual(1_900)
    })

    it('when a health query is too slow, postgres should cancel it', async () => {
      const healthService: HealthService = context.module.get(IHealthAdapter)
      await expect(healthService['queryPostgres']('SELECT pg_sleep(3)')).rejects.toThrow('statement timeout')
    })
  })

  describe('micro-cache', () => {
    it('/GET /health/metrics twice within the TTL should reuse the same collection', async () => {
      const first = await context.request.authenticated('get', '/health/metrics').expect(200)
      const second = await context.request.authenticated('get', '/health/metrics').expect(200)

      expect(second.body.timestamp).toBe(first.body.timestamp)
      expect(second.body.window).toEqual(first.body.window)
    })

    it('/GET /health/metrics called concurrently should collect once (single flight)', async () => {
      const healthService: HealthService = context.module.get(IHealthAdapter)
      const collections = MockUtils.spyOn(healthService, 'getRuntimeWindow')

      const responses = await Promise.all(
        Array.from({ length: 10 }, () => context.request.authenticated('get', '/health/metrics').expect(200))
      )

      expect(collections).toHaveBeenCalledTimes(1)
      expect(new Set(responses.map((response) => response.body.timestamp)).size).toBe(1)
    })

    it('/GET /health/ready and /health/startup should share the same dependency checks', async () => {
      const healthService: HealthService = context.module.get(IHealthAdapter)
      const mongoChecks = MockUtils.spyOn(healthService, 'checkMongo')

      await Promise.all([
        context.request.public(`get`, '/health/ready').expect(200),
        context.request.public(`get`, '/health/startup').expect(200)
      ])
      await context.request.public(`get`, '/health/ready').expect(200)

      expect(mongoChecks).toHaveBeenCalledTimes(1)
    })

    it('/GET /health/ready within the TTL should keep checkedAt while timestamp follows each request', async () => {
      const first = await context.request.public(`get`, '/health/ready').expect(200)
      await new Promise((resolve) => setTimeout(resolve, 20))
      const second = await context.request.public(`get`, '/health/ready').expect(200)

      expect(second.body.checkedAt).toBe(first.body.checkedAt)
      expect(second.body.timestamp).not.toBe(first.body.timestamp)
      expect(second.body.dependencies).toEqual(first.body.dependencies)
    })

    it('/GET /health/ready after the TTL should check the dependencies again', async () => {
      const healthService: HealthService = context.module.get(IHealthAdapter)
      const mongoChecks = MockUtils.spyOn(healthService, 'checkMongo')

      await context.request.public(`get`, '/health/ready').expect(200)
      await context.request.public(`get`, '/health/ready').expect(200)
      expect(mongoChecks).toHaveBeenCalledTimes(1)

      await new Promise((resolve) => setTimeout(resolve, 2_100))
      await context.request.public(`get`, '/health/ready').expect(200)

      expect(mongoChecks).toHaveBeenCalledTimes(2)
    })
  })

  it('/GET /health/ready should report each dependency with its latency', async () => {
    const response = await context.request.public(`get`, '/health/ready').expect(200)

    const check = { status: HealthStatus.UP, latencyMs: expect.any(Number) }

    expect(response.body).toEqual({
      status: HealthStatus.UP,
      version: expect.any(String),
      timestamp: expect.any(String),
      checkedAt: expect.any(String),
      dependencies: { mongo: check, postgres: check, redis: check }
    })
  })

  it('/GET /health/metrics should return process, runtime and dependency metrics', async () => {
    const mb = expect.stringMatching(/^\d+\.\d{2} MB$/)
    const response = await context.request.authenticated('get', '/health/metrics').expect(200)
    const body = response.body

    expect(body.window.seconds).toBeGreaterThan(0)
    expect(body.process).toMatchObject({
      hostname: expect.any(String),
      pid: expect.any(Number),
      nodeVersion: process.version,
      environment: EnvEnum.TEST,
      cpu: { usagePercent: expect.any(Number), userMs: expect.any(Number), systemMs: expect.any(Number) }
    })

    expect(body.memory.process).toMatchObject({ usedRam: mb, heapTotal: mb, heapUsed: mb, external: mb })
    expect(body.memory.v8).toMatchObject({ totalHeapSize: mb, heapSizeLimit: mb })
    expect(body.memory.v8).not.toHaveProperty('usedHeapSize')
    expect(body.memory.container).toHaveProperty('limit')
    expect(body.memory.heapSpaces.length).toBeGreaterThan(0)

    expect(body.eventLoopLag.meanMs).toBeGreaterThanOrEqual(0)
    expect(body.eventLoopLag.meanMs).toBeLessThan(20)
    expect(body.gc).toMatchObject({ count: expect.any(Number), minor: expect.any(Number), major: expect.any(Number) })

    expect(body.cpu.cpus).toEqual(expect.any(Number))
    expect(Array.isArray(body.cpu.cores)).toBe(true)

    for (const core of body.cpu.cores) {
      expect(core).toMatchObject({ core: expect.any(Number), load: expect.stringMatching(/^\d+\.\d{2}%$/) })
    }

    expect(body.network.connections).toEqual(expect.any(Number))

    expect(body.mongo.connection).toMatchObject({ active: expect.any(Number), current: expect.any(Number) })
    expect(body.mongo.memory).toMatchObject({ used: mb, limit: mb })
    expect(body.postgres.connection).toMatchObject({
      active: expect.any(Number),
      available: expect.any(Number),
      current: expect.any(Number)
    })
    expect(body.postgres.pool).toMatchObject({
      total: expect.any(Number),
      idle: expect.any(Number),
      inUse: expect.any(Number),
      waiting: expect.any(Number),
      max: expect.any(Number)
    })
    expect(body.postgres.pool.inUse).toBe(body.postgres.pool.total - body.postgres.pool.idle)
    expect(body.postgres.pool.total).toBeLessThanOrEqual(body.postgres.pool.max)
    expect(Number(body.postgres.databaseSizeBytes)).toBeGreaterThan(0)
    expect(body.redis).toMatchObject({ usedMemory: mb, connectedClients: expect.any(Number) })
  })

  it('/GET /health/dashboard should return the HTML panel with a nonce-based CSP', async () => {
    const response = await context.request.public('get', '/health/dashboard').expect(200)

    expect(response.headers['content-type']).toMatch(/^text\/html/)
    const nonce = response.headers['content-security-policy']?.match(/'nonce-([^']+)'/)?.[1]
    expect(nonce).toBeDefined()
    expect(response.text).toContain(`<script nonce="${nonce}">`)
    expect(response.text).not.toContain('{{nonce}}')
  })

  it('/GET /health/live should return liveness', async () => {
    const response = await context.request.public(`get`, '/health/live').expect(200)

    expect(response.body).toMatchObject({
      status: HealthStatus.UP,
      timestamp: expect.any(String),
      uptime: expect.any(Number)
    })
  })

  it('/GET /health/startup should report all dependencies as connected', async () => {
    const response = await context.request.public(`get`, '/health/startup').expect(200)

    expect(response.body).toMatchObject({
      status: HealthStatus.UP,
      phase: 'startup',
      connections: {
        mongo: 'connected',
        postgres: 'connected',
        redis: 'connected'
      },
      message: 'All basic connections established'
    })
  })
})
