/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Injectable, OnApplicationShutdown } from '@nestjs/common'
import { bold, red } from 'colorette'
import Redis, { ChainableCommander } from 'ioredis'

import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { ApiInternalServerException, toError } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import type { AnyType, OmitProperties } from '@/utils/types'

import { ICacheAdapter } from '../adapter'
import type {
  CacheEvalInput,
  CacheKeyArgument,
  CacheKeyValue,
  CacheServiceArgs,
  CacheSetIfAbsentInput,
  CacheSetItem
} from '../types'
import {
  CacheEvalSchema,
  CacheKeyArgumentSchema,
  CacheKeyValueSchema,
  CacheSetIfAbsentSchema,
  CacheSetItemSchema
} from '../types'
import type { CacheRedisKeyArgument, CacheRedisSetInput, CacheRedisValueArgument } from './types'
import { CacheRedisKeyArgumentSchema, CacheRedisSetSchema, CacheRedisValueArgumentSchema } from './types'

@Injectable()
@WithErrorOperation()
export class CacheRedisService implements ICacheAdapter<Redis>, OnApplicationShutdown {
  private readonly args: OmitProperties<CacheServiceArgs<Redis>, `client`>
  client!: Redis

  constructor(args: CacheServiceArgs<Redis>) {
    this.client = args.client
    this.args = args
  }

  @ValidateSchema(Schema.array(CacheSetItemSchema))
  async mSet(items: CacheSetItem[]): Promise<boolean> {
    if (items.length === 0) return true

    const pipeline = this.client.pipeline()

    for (const { key, val, ttl } of items) {
      const serialized = typeof val === 'string' ? val : JSON.stringify(val)
      if (ttl != null && ttl > 0) {
        pipeline.set(key, serialized, 'EX', ttl)
      } else {
        pipeline.set(key, serialized)
      }
    }

    const results = await pipeline.exec()
    return results !== null && results.every(([err]) => err === null)
  }

  @ValidateSchema(CacheRedisSetSchema)
  async set(input: CacheRedisSetInput): Promise<void> {
    const args: (string | number)[] = []

    const config = input.config
    if (config && 'ttlSeconds' in config) args.push('EX', config.ttlSeconds)
    if (config && 'ttlMilliseconds' in config) args.push('PX', config.ttlMilliseconds)

    await this.client.call('SET', input.key, input.value, ...args)
  }

  async ping(): Promise<string> {
    let timer: NodeJS.Timeout | undefined
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ApiInternalServerException({ message: 'Redis ping timeout' })), 2000)
      })
      const result = await Promise.race([this.client.ping(), timeout])
      return result as string
    } catch (error) {
      this.args.logger.error(new ApiInternalServerException(toError(error)))
      return 'DOWN'
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  @ValidateSchema(CacheRedisKeyArgumentSchema, CacheRedisKeyArgumentSchema)
  async hGet(key: CacheRedisKeyArgument, field: CacheRedisKeyArgument): Promise<string | null> {
    return this.client.hget(key, field)
  }

  @ValidateSchema(CacheRedisKeyArgumentSchema, CacheRedisKeyArgumentSchema, CacheRedisValueArgumentSchema)
  async hSet(
    key: CacheRedisKeyArgument,
    field: CacheRedisKeyArgument,
    value: CacheRedisValueArgument
  ): Promise<number> {
    return this.client.hset(key, field, value)
  }

  @ValidateSchema(CacheRedisKeyArgumentSchema)
  async hGetAll(key: CacheRedisKeyArgument): Promise<Record<string, string>> {
    return this.client.hgetall(key)
  }

  @ValidateSchema(Schema.array(CacheKeyArgumentSchema))
  async mGet(keys: CacheKeyArgument[]): Promise<(string | null)[]> {
    if (keys.length === 0) return []
    return this.client.mget(...keys)
  }

  @ValidateSchema(CacheKeyArgumentSchema)
  async getTtl(key: CacheKeyArgument): Promise<number | undefined> {
    const ttlMilliseconds = await this.client.pttl(key)
    return ttlMilliseconds >= 0 ? ttlMilliseconds : undefined
  }

  async connect(): Promise<Redis> {
    if (this.client.status !== 'ready') {
      const { promise, resolve, reject } = Promise.withResolvers<void>()
      const onReady = () => resolve()
      const onError = (error: Error) => reject(error)

      this.client.once('ready', onReady)
      this.client.once('error', onError)

      try {
        await promise
      } finally {
        this.client.off('ready', onReady)
        this.client.off('error', onError)
      }
    }

    this.args.logger.log('🎯 redis connected!\n')
    return this.client
  }

  @ValidateSchema(CacheRedisKeyArgumentSchema)
  async get(key: CacheRedisKeyArgument): Promise<string | null> {
    return this.client.get(key)
  }

  @ValidateSchema(Schema.union([CacheKeyArgumentSchema, Schema.array(CacheKeyArgumentSchema)]))
  async del(key: CacheKeyArgument | CacheKeyArgument[]): Promise<boolean> {
    if (Array.isArray(key) && key.length === 0) return false
    const deleted = Array.isArray(key) ? await this.client.del(...key) : await this.client.del(key)
    return deleted > 0
  }

  async multiExec(commands: Array<[string, ...AnyType[]]>): Promise<void> {
    if (!commands?.length) return

    const multi: ChainableCommander = this.client.multi()
    for (const command of commands) {
      const [cmd, ...args] = command
      multi.call(cmd, ...args)
    }

    const results = await multi.exec()
    if (!results) {
      throw new ApiInternalServerException({
        message: 'Cache multiExec aborted',
        metadata: { commands, code: 'CACHE_MULTI_EXEC_ABORTED' }
      })
    }

    for (const [err, result] of results) {
      if (err) {
        throw new ApiInternalServerException({
          message: 'Cache multiExec command failed',
          metadata: { error: err, result, commands, code: 'CACHE_MULTI_EXEC_COMMAND_FAILED' }
        })
      }
    }
  }

  @ValidateSchema(Schema.array(CacheKeyValueSchema))
  async setMulti(values: CacheKeyValue[]): Promise<void> {
    if (values.length === 0) return

    const multi: ChainableCommander = this.client.multi()
    for (const { key, value } of values) {
      multi.set(key, value)
    }
    await multi.exec()
  }

  @ValidateSchema(CacheKeyArgumentSchema, Schema.number().int().positive())
  async pExpire(key: CacheKeyArgument, milliseconds: number): Promise<boolean> {
    return (await this.client.pexpire(key, milliseconds)) === 1
  }

  @ValidateSchema(CacheKeyArgumentSchema)
  async has(key: CacheKeyArgument): Promise<boolean> {
    const exists = await this.client.exists(String(key))
    return exists > 0
  }

  @ValidateSchema(CacheSetIfAbsentSchema)
  async setIfAbsent({ key, value, ttlSeconds }: CacheSetIfAbsentInput): Promise<boolean> {
    const result = await this.client.set(key, value, 'EX', ttlSeconds, 'NX')
    return result === 'OK'
  }

  @ValidateSchema(CacheEvalSchema)
  async eval({ script, keys, args }: CacheEvalInput): Promise<unknown> {
    return this.client.eval(script, keys.length, ...keys, ...args)
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.client.status === 'end') return

    if (this.client.status !== 'ready') {
      this.client.disconnect()
      return
    }

    try {
      await this.client.quit()
      this.args.logger.log(bold(red('🎯 redis disconnected')))
    } catch (error) {
      this.args.logger.error(new ApiInternalServerException(toError(error)))
      this.client.disconnect()
    }
  }
}
