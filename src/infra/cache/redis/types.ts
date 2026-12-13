/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'

export const CacheRedisKeyArgumentSchema = Schema.string()
export const CacheRedisValueArgumentSchema = Schema.string()

/** Redis SET TTL in seconds. */
export const CacheRedisSetSecondsConfigSchema = Schema.object({
  ttlSeconds: Schema.number().int().positive()
}).strict()

/** Redis SET TTL in milliseconds. */
export const CacheRedisSetMillisecondsConfigSchema = Schema.object({
  ttlMilliseconds: Schema.number().int().positive()
}).strict()

export const CacheRedisSetNoTtlConfigSchema = Schema.object({}).strict()

/** Redis SET configuration with one optional, explicit expiration unit. */
export const CacheRedisSetConfigSchema = Schema.union([
  CacheRedisSetSecondsConfigSchema,
  CacheRedisSetMillisecondsConfigSchema,
  CacheRedisSetNoTtlConfigSchema
])

export const CacheRedisSetSchema = Schema.object({
  key: CacheRedisKeyArgumentSchema,
  value: CacheRedisValueArgumentSchema,
  config: CacheRedisSetConfigSchema.optional()
}).strict()

export type CacheRedisKeyArgument = InferSchema<typeof CacheRedisKeyArgumentSchema>
export type CacheRedisValueArgument = InferSchema<typeof CacheRedisValueArgumentSchema>
export type CacheRedisSetSecondsConfigInput = InferSchema<typeof CacheRedisSetSecondsConfigSchema>
export type CacheRedisSetMillisecondsConfigInput = InferSchema<typeof CacheRedisSetMillisecondsConfigSchema>
export type CacheRedisSetConfigInput = InferSchema<typeof CacheRedisSetConfigSchema>
export type CacheRedisSetInput = InferSchema<typeof CacheRedisSetSchema>
