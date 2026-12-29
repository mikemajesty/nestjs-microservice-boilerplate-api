/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { Redis } from 'ioredis'

import type { AnyType } from '@/utils/types'

import type { CacheRedisKeyArgument } from './redis/types'
import type {
  CacheClient,
  CacheConnectConfigInput,
  CacheEvalInput,
  CacheKeyArgument,
  CacheKeyValue,
  CacheSetIfAbsentInput,
  CacheSetInput,
  CacheSetItem,
  CacheValueArgument
} from './types'

export abstract class ICacheAdapter<T extends CacheClient = Redis> {
  client!: T

  /** Checks provider health and returns its status. */
  abstract ping(): Promise<string> | string

  /** Connects the provider and returns its client. */
  abstract connect(config?: CacheConnectConfigInput): Promise<T> | T

  /** Returns the remaining TTL in milliseconds, or undefined when the key is missing or never expires. */
  abstract getTtl(key: CacheKeyArgument): number | undefined | Promise<number | undefined>

  /** Stores a value, optionally applying the selected provider's set options. */
  abstract set(input: CacheSetInput): Promise<void> | void

  /** Deletes one or more keys and returns whether any key was removed. */
  abstract del(key: CacheKeyArgument | CacheKeyArgument[]): Promise<boolean> | boolean

  /** Reads a string value, returning null when the key does not exist. */
  abstract get(key: CacheKeyArgument): Promise<string | null> | string | null

  /** Sets multiple key/value pairs atomically when the provider supports it. */
  abstract setMulti(values: CacheKeyValue[]): Promise<void>

  /** Sets a key's expiration in milliseconds and reports whether the key existed. */
  abstract pExpire(key: CacheKeyArgument, milliseconds: number): Promise<boolean> | boolean

  /** Executes a batch of provider commands. Redis-only; memory may throw ApiNotImplementedException. */
  abstract multiExec(commands: Array<[string, ...AnyType[]]>): Promise<void>

  /** Reads one Redis hash field. Redis-only; memory may throw ApiNotImplementedException. */
  abstract hGet(key: CacheRedisKeyArgument, field: CacheRedisKeyArgument): Promise<string | null> | void

  /** Writes one Redis hash field and returns Redis's new-field count. Redis-only. */
  abstract hSet(
    key: CacheRedisKeyArgument,
    field: CacheRedisKeyArgument,
    value: CacheValueArgument
  ): Promise<number> | void

  /** Reads all fields in a Redis hash. Redis-only; memory may throw ApiNotImplementedException. */
  abstract hGetAll(key: CacheRedisKeyArgument): Promise<Record<string, string>> | void

  /** Stores multiple values and returns whether the batch succeeded. */
  abstract mSet(items: CacheSetItem[]): boolean | Promise<boolean>

  /** Reads multiple values in key order, returning null for missing keys. */
  abstract mGet(keys: CacheKeyArgument[]): Promise<(string | null)[]> | (string | null)[]

  /** Checks whether a key exists. */
  abstract has(key: CacheKeyArgument): boolean | Promise<boolean>

  /** Stores a value only if the key is absent and returns whether it was stored. Redis-only. */
  abstract setIfAbsent(input: CacheSetIfAbsentInput): Promise<boolean>

  /** Executes a Redis Lua script. Redis-only; memory may throw ApiNotImplementedException. */
  abstract eval(input: CacheEvalInput): Promise<unknown>
}
