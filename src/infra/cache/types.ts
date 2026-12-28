/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { Redis } from 'ioredis'
import type NodeCache from 'node-cache'

import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'

import type { ILoggerAdapter } from '../logger'
import type { CacheMemoryConnectConfigInput, CacheMemorySetConfigInput, CacheMemorySetInput } from './memory/types'
import { CacheMemorySetConfigSchema, CacheMemorySetSchema } from './memory/types'
import type { CacheRedisSetConfigInput, CacheRedisSetInput } from './redis/types'
import { CacheRedisSetConfigSchema, CacheRedisSetSchema } from './redis/types'

export const CacheKeyArgumentSchema = Schema.string()
export const CacheValueArgumentSchema = Schema.string()
export const CacheEvalArgumentSchema = Schema.union([Schema.string(), Schema.number()])

export const CacheKeyValueSchema = Schema.object({
  key: CacheKeyArgumentSchema,
  value: CacheValueArgumentSchema
}).strict()

export const CacheSetItemSchema = Schema.object({
  key: Schema.string(),
  val: Schema.unknown(),
  ttl: Schema.number().nonnegative().optional()
}).strict()

export const CacheSetIfAbsentSchema = Schema.object({
  key: CacheKeyArgumentSchema,
  value: CacheValueArgumentSchema,
  ttlSeconds: Schema.number().int().positive()
}).strict()

export const CacheEvalSchema = Schema.object({
  script: Schema.string(),
  keys: Schema.array(Schema.string()),
  args: Schema.array(CacheEvalArgumentSchema)
}).strict()

export const CacheSetConfigSchema = Schema.union([CacheRedisSetConfigSchema, CacheMemorySetConfigSchema])

export const CacheSetSchema = Schema.union([CacheRedisSetSchema, CacheMemorySetSchema])

export type CacheKeyArgument = InferSchema<typeof CacheKeyArgumentSchema>
export type CacheValueArgument = InferSchema<typeof CacheValueArgumentSchema>
export type CacheEvalArgument = InferSchema<typeof CacheEvalArgumentSchema>
export type CacheKeyValue = InferSchema<typeof CacheKeyValueSchema>
export type CacheSetItem = InferSchema<typeof CacheSetItemSchema>
export type CacheSetIfAbsentInput = InferSchema<typeof CacheSetIfAbsentSchema>
export type CacheEvalInput = InferSchema<typeof CacheEvalSchema>
export type CacheSetConfigInput = InferSchema<typeof CacheSetConfigSchema>
export type CacheSetInput = InferSchema<typeof CacheSetSchema>
export type { CacheMemorySetConfigInput, CacheMemorySetInput, CacheRedisSetConfigInput, CacheRedisSetInput }

export type CacheServiceArgs<IClient extends Redis | NodeCache> = {
  readonly logger: ILoggerAdapter
  readonly client: IClient
}

export type CacheConnectConfigInput = CacheMemoryConnectConfigInput

export type CacheClient = NodeCache | Redis
