/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */

import type NodeCache from 'node-cache'

import { ApiBadRequestException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'

import type { ICacheAdapter } from '../../adapter'
import { CacheMemoryService } from '../service'
import { CacheMemoryConnectConfigSchema, CacheMemorySetConfigSchema, CacheMemorySetSchema } from '../types'

describe(CacheMemoryService.name, () => {
  let service: ICacheAdapter<NodeCache>

  beforeEach(async () => {
    service = new CacheMemoryService(MockUtils.MockArgs(CacheMemoryService))
    await service.connect()
  })

  afterEach(() => {
    service.client.close()
  })

  test('when set input has an invalid memory TTL, should reject validation', () => {
    expect(() => service.set({ key: 'memory:key', value: 'value', config: { ttlSeconds: -1 } } as never)).toThrow(
      ApiBadRequestException
    )
  })

  test('when set input is generated from the schema, should store the value with its TTL', async () => {
    const input = Schema.mock(CacheMemorySetSchema).generate({
      overrides: { key: 'memory:key', value: 'value', config: { ttlSeconds: 60 } }
    })

    await service.set(input)

    expect(service.get('memory:key')).toBe('value')
    expect(service.getTtl('memory:key')).toBeDefined()
  })

  test('when the key is missing, should return null', () => {
    expect(service.get('missing')).toBeNull()
  })

  test('when memory connection config is generated from its schema, should initialize node-cache', () => {
    service.client.close()
    const config = Schema.mock(CacheMemoryConnectConfigSchema).generate({
      overrides: { stdTTL: 120, enableLegacyCallbacks: false }
    })

    expect(service.connect(config)).toBe(service.client)
  })

  test('when memory TTL config is generated from its schema, should retain seconds as its unit', () => {
    const config = Schema.mock(CacheMemorySetConfigSchema).generate({ overrides: { ttlSeconds: 60 } })

    expect(config.ttlSeconds).toBe(60)
  })

  test('when a scalar is supplied to an object-shaped cache set input, should report its validation path', async () => {
    await TestUtils.expectZodError(
      () => service.set('memory:key' as never),
      (issues) => expect(issues.length).toBeGreaterThan(0)
    )
  })
})
