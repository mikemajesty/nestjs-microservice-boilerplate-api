/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Schema } from '@/utils/schema'
import { MockInfraUtils, TestUtils } from '@/utils/test'
import { TestRedisContainer } from '@/utils/test/e2e'

import type { ICacheAdapter } from '../../adapter'
import { CacheSetIfAbsentSchema } from '../../types'
import { CacheRedisService } from '../service'
import { CacheRedisSetMillisecondsConfigSchema, CacheRedisSetSchema } from '../types'

describe(CacheRedisService.name, () => {
  const redisContainer = new TestRedisContainer()
  let service: ICacheAdapter

  beforeAll(async () => {
    await redisContainer.start()
    service = new CacheRedisService({ logger: MockInfraUtils.Logger(), client: redisContainer.getClient() })
  })

  afterEach(async () => {
    await redisContainer.getClient().flushdb()
  })

  afterAll(async () => {
    await redisContainer.close()
  })

  test('when a Redis TTL is zero, should reject validation', async () => {
    await TestUtils.expectZodError(
      () => service.set({ key: 'redis:key', value: 'value', config: { ttlSeconds: 0 } } as never),
      (issues) => expect(issues).toHaveLength(1)
    )
  })

  test('when a Redis set input is generated from its schema, should store the value with its TTL', async () => {
    const input = Schema.mock(CacheRedisSetSchema).generate({
      overrides: { key: 'redis:key', value: 'value', config: { ttlSeconds: 60 } }
    })

    await service.set(input)

    await expect(redisContainer.getClient().get('redis:key')).resolves.toBe('value')
    await expect(redisContainer.getClient().ttl('redis:key')).resolves.toBeGreaterThan(0)
  })

  test('when Redis set config uses milliseconds, should store the value with a millisecond TTL', async () => {
    const config = Schema.mock(CacheRedisSetMillisecondsConfigSchema).generate({
      overrides: { ttlMilliseconds: 60_000 }
    })

    await service.set({ key: 'redis:px', value: 'value', config })

    await expect(redisContainer.getClient().pttl('redis:px')).resolves.toBeGreaterThan(0)
  })

  test('when setIfAbsent is called for an existing key, should preserve its value and return false', async () => {
    const input = Schema.mock(CacheSetIfAbsentSchema).generate({
      overrides: { key: 'redis:unique', value: 'first', ttlSeconds: 60 }
    })
    await expect(service.setIfAbsent(input)).resolves.toBe(true)

    await expect(service.setIfAbsent({ ...input, value: 'second' })).resolves.toBe(false)
    await expect(redisContainer.getClient().get('redis:unique')).resolves.toBe('first')
  })
})
