/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Injectable } from '@nestjs/common'
import NodeCache from 'node-cache'

import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { ApiNotImplementedException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { AnyType, OmitProperties } from '@/utils/types'

import { ICacheAdapter } from '../adapter'
import type {
  CacheEvalInput,
  CacheKeyArgument,
  CacheKeyValue,
  CacheServiceArgs,
  CacheSetIfAbsentInput,
  CacheSetItem,
  CacheValueArgument
} from '../types'
import { CacheKeyArgumentSchema, CacheSetItemSchema } from '../types'
import type { CacheMemoryConnectConfigInput, CacheMemorySetInput } from './types'
import { CacheMemoryConnectConfigSchema, CacheMemorySetSchema } from './types'

@Injectable()
@WithErrorOperation()
export class CacheMemoryService implements ICacheAdapter<NodeCache> {
  client!: NodeCache

  private readonly args: OmitProperties<CacheServiceArgs<NodeCache>, `client`>

  constructor(args: CacheServiceArgs<NodeCache>) {
    this.client = args.client
    this.args = args
  }

  @ValidateSchema(CacheKeyArgumentSchema)
  getTtl(key: CacheKeyArgument): number | undefined {
    const expiresAt = this.client.getTtl(this.toMemoryKey(key))
    if (expiresAt === undefined || expiresAt === 0) return undefined
    return Math.max(0, expiresAt - Date.now())
  }

  @ValidateSchema(CacheMemoryConnectConfigSchema.optional())
  connect(config?: CacheMemoryConnectConfigInput): NodeCache {
    const options = config === undefined ? { stdTTL: 3600, checkperiod: 3600 } : config
    this.client = new NodeCache(options)
    this.args.logger.debug({ message: 'memory cache connected', metadata: { code: 'CACHE_MEMORY_CONNECTED' } })
    return this.client
  }

  ping(): string {
    return 'PONG'
  }

  @ValidateSchema(Schema.array(CacheSetItemSchema))
  mSet(items: CacheSetItem[]): boolean {
    const serializedItems = items.map(({ key, val, ttl }) => ({
      key,
      val: typeof val === 'string' ? val : JSON.stringify(val),
      ttl
    }))
    return this.client.mset(serializedItems)
  }

  @ValidateSchema(Schema.array(CacheKeyArgumentSchema))
  mGet(keys: CacheKeyArgument[]): (string | null)[] {
    const stringKeys = keys.map((key) => this.toMemoryKey(key))
    const result = this.client.mget(stringKeys)
    return stringKeys.map((key) => (result[key] as string | undefined) ?? null)
  }

  @ValidateSchema(CacheKeyArgumentSchema)
  has(key: CacheKeyArgument): boolean {
    return this.client.has(this.toMemoryKey(key))
  }

  @ValidateSchema(CacheMemorySetSchema)
  set(input: CacheMemorySetInput): void {
    const { key, value, config } = input
    const memoryKey = this.toMemoryKey(key)
    if (config?.ttlSeconds !== undefined) {
      this.client.set(memoryKey, value, config.ttlSeconds)
    } else {
      this.client.set(memoryKey, value)
    }
  }

  @ValidateSchema(Schema.union([CacheKeyArgumentSchema, Schema.array(CacheKeyArgumentSchema)]))
  del(key: CacheKeyArgument | CacheKeyArgument[]): boolean {
    if (Array.isArray(key)) {
      if (key.length === 0) return false
      return this.client.del(key.map((item) => this.toMemoryKey(item))) > 0
    }

    return this.client.del(this.toMemoryKey(key)) > 0
  }

  @ValidateSchema(CacheKeyArgumentSchema)
  get(key: CacheKeyArgument): string | null {
    const value = this.client.get(this.toMemoryKey(key))
    return value === undefined ? null : (value as string)
  }

  @ValidateSchema(CacheKeyArgumentSchema, Schema.number().int().positive())
  pExpire(key: CacheKeyArgument, milliseconds: number): boolean {
    return this.client.ttl(this.toMemoryKey(key), milliseconds / 1000)
  }

  hGet(_key: CacheKeyArgument, _field: CacheKeyArgument): never {
    throw this.throwError('hGet')
  }

  hSet(_key: CacheKeyArgument, _field: CacheKeyArgument, _value: CacheValueArgument): never {
    throw this.throwError('hSet')
  }

  hGetAll(_key: CacheKeyArgument): never {
    throw this.throwError('hGetAll')
  }

  setMulti(_values: CacheKeyValue[]): never {
    throw this.throwError('setMulti')
  }

  setIfAbsent(_input: CacheSetIfAbsentInput): never {
    throw this.throwError('setIfAbsent')
  }

  eval(_input: CacheEvalInput): never {
    throw this.throwError('eval')
  }

  multiExec(_commands: Array<[string, ...AnyType[]]>): never {
    throw this.throwError('multiExec')
  }

  private toMemoryKey(key: CacheKeyArgument): string {
    return String(key)
  }

  private throwError(method: string): ApiNotImplementedException {
    return new ApiNotImplementedException({
      message: `${method} is not supported by ${this.constructor.name}`,
      metadata: {
        code: 'METHOD_NOT_IMPLEMENTED',
        operation: `${this.constructor.name}.${method}`,
        details: [
          `The ${method} operation requires backend features that are not available in an in-memory cache.`,
          'node-cache stores plain key/value pairs and does not support atomic or structured commands.',
          `Use the Redis (CacheRedisService) when ${method} is required.`
        ]
      }
    })
  }
}
