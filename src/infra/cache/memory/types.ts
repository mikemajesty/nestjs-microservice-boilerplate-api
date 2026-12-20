/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'

export const CacheMemoryKeyArgumentSchema = Schema.string()
export const CacheMemoryValueArgumentSchema = Schema.string()

/** In-memory cache set options. TTL is measured in seconds. */
export const CacheMemorySetConfigSchema = Schema.object({
  ttlSeconds: Schema.number().nonnegative().optional()
}).strict()

export const CacheMemorySetSchema = Schema.object({
  key: CacheMemoryKeyArgumentSchema,
  value: CacheMemoryValueArgumentSchema,
  config: CacheMemorySetConfigSchema.optional()
}).strict()

/** Supported node-cache options for direct CacheMemoryService configuration. */
export const CacheMemoryConnectConfigSchema = Schema.object({
  forceString: Schema.boolean().optional(),
  objectValueSize: Schema.number().nonnegative().optional(),
  promiseValueSize: Schema.number().nonnegative().optional(),
  arrayValueSize: Schema.number().nonnegative().optional(),
  stdTTL: Schema.number().nonnegative().optional(),
  checkperiod: Schema.number().nonnegative().optional(),
  useClones: Schema.boolean().optional(),
  errorOnMissing: Schema.boolean().optional(),
  deleteOnExpire: Schema.boolean().optional(),
  enableLegacyCallbacks: Schema.boolean().optional(),
  maxKeys: Schema.number().int().min(-1).optional()
}).strict()

export type CacheMemoryKeyArgument = InferSchema<typeof CacheMemoryKeyArgumentSchema>
export type CacheMemoryValueArgument = InferSchema<typeof CacheMemoryValueArgumentSchema>
export type CacheMemorySetConfigInput = InferSchema<typeof CacheMemorySetConfigSchema>
export type CacheMemorySetInput = InferSchema<typeof CacheMemorySetSchema>
export type CacheMemoryConnectConfigInput = InferSchema<typeof CacheMemoryConnectConfigSchema>
