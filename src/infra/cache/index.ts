/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/cache.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
export { ICacheAdapter } from './adapter'
export type {
  CacheEvalArgument,
  CacheEvalInput,
  CacheKeyArgument,
  CacheKeyValue,
  CacheMemorySetConfigInput,
  CacheMemorySetInput,
  CacheRedisSetConfigInput,
  CacheRedisSetInput,
  CacheSetConfigInput,
  CacheSetIfAbsentInput,
  CacheSetInput,
  CacheSetItem,
  CacheValueArgument
} from './types'
