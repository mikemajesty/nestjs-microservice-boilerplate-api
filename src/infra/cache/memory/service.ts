/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 */
import { Injectable } from '@nestjs/common'
import NodeCache from 'node-cache'

import { ILoggerAdapter } from '@/infra/logger'
import { ApiNotImplementedException } from '@/utils/exception'

import { ICacheAdapter } from '../adapter'
import { CacheRedisKeyArgument } from '../redis/types'
import { CacheSetConfigInput } from '../types'
import {
  CacheMemoryKeyArgument,
  CacheMemorySetConfigInput,
  CacheMemorySetType,
  CacheMemoryValueArgument
} from './types'

@Injectable()
export class CacheMemoryService implements ICacheAdapter<NodeCache> {
  client!: NodeCache

  constructor(private readonly logger: ILoggerAdapter) {}

  getTtl(key: CacheRedisKeyArgument): number | undefined {
    return this.client.getTtl(key as CacheMemoryKeyArgument)
  }

  connect(config?: NodeCache.Options): NodeCache {
    this.client = new NodeCache(config || { stdTTL: 3600, checkperiod: 3600 })
    this.logger.log('🎯 cacheMemory connected!')
    return this.client
  }

  ping(): string {
    return 'PONG'
  }

  mSet<TSet extends CacheMemorySetType = CacheMemorySetType>(model: TSet[]): boolean {
    return this.client.mset(model)
  }

  mGet(keys: CacheRedisKeyArgument[]): (string | null)[] {
    const stringKeys = keys.map((key) => key.toString())
    const result = this.client.mget(stringKeys)
    return stringKeys.map((key) => (result[key] as string) ?? null)
  }

  has(key: string | number): boolean {
    return this.client.has(key)
  }

  set<
    TKey = CacheMemoryKeyArgument,
    TValue = CacheMemoryValueArgument,
    TConf extends CacheSetConfigInput = CacheMemorySetConfigInput
  >(key: TKey, value: TValue, config?: TConf): void {
    const options = config as CacheMemorySetConfigInput
    this.client.set(key as CacheMemoryKeyArgument, value, options?.ttlSeconds as number)
  }

  del<TKey = CacheMemoryKeyArgument | CacheMemoryKeyArgument[]>(key: TKey | TKey[]): boolean {
    if (Array.isArray(key)) {
      if (key.length === 0) return false

      return !!this.client.del(key as CacheMemoryKeyArgument[])
    }

    return !!this.client.del(key as CacheMemoryKeyArgument)
  }

  get<TKey = CacheMemoryKeyArgument>(key: TKey): string {
    return this.client.get(key as CacheMemoryKeyArgument) as string
  }

  pExpire<TCache = CacheMemoryKeyArgument>(key: TCache, ttl: number): boolean {
    return this.client.ttl(key as CacheMemoryKeyArgument, ttl)
  }

  hGet(): never {
    throw this.throwError(`hGet`)
  }

  hSet(): never {
    throw this.throwError(`hSet`)
  }

  hGetAll(): never {
    throw this.throwError(`hGetAll`)
  }

  setMulti(): never {
    throw this.throwError(`setMulti`)
  }

  setNX(): never {
    throw this.throwError(`setNX`)
  }

  eval(): never {
    throw this.throwError(`eval`)
  }

  multiExec(): never {
    throw this.throwError(`multiExec`)
  }

  throwError(method: string) {
    return new ApiNotImplementedException({
      message: `${method} is not supported by ${this.constructor.name}`,
      metadata: {
        code: `METHOD_NOT_IMPLEMENTED`,
        context: this.constructor.name,
        details: [
          `The ${method} operation requires backend features that are not available in an in-memory cache.`,
          `node-cache stores plain key/value pairs and does not support atomic or structured commands.`,
          `Use the Redis (CacheRedisService) when ${method} is required.`
        ]
      }
    })
  }
}
