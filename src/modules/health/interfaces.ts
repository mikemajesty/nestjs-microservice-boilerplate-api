/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/module.md
 */
import type { Server } from 'node:net'

import type { Redis } from 'ioredis'
import type { Connection } from 'mongoose'
import type { DataSource } from 'typeorm'

import type { ICacheAdapter } from '@/infra/cache'

import type { DependenciesSnapshot, MetricsOutput } from './types'

export abstract class IHealthAdapter {
  abstract mongo: Connection
  abstract postgres: DataSource
  abstract redis: ICacheAdapter<Redis>
  abstract cache: IHealthCacheAdapter
  abstract checkDependencies(): Promise<DependenciesSnapshot>
  abstract getMetrics(server: Server): Promise<MetricsOutput>
}

/**
 * Health-scoped cache token. Reuses the ICacheAdapter signatures but exposes only what health
 * needs, and gets its own instance so it never collides with the shared ICacheAdapter token.
 */
export abstract class IHealthCacheAdapter {
  abstract get: ICacheAdapter['get']
  abstract set: ICacheAdapter['set']
}
