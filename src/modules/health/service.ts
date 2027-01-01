import type { Server } from 'node:net'
import type { PerformanceEntry } from 'node:perf_hooks'
import { constants, monitorEventLoopDelay, performance, PerformanceObserver } from 'node:perf_hooks'

import type { OnModuleDestroy } from '@nestjs/common'
import type { Connection, mongo } from 'mongoose'
import { ConnectionStates } from 'mongoose'
import os from 'os'
import type { Pool } from 'pg'
import { currentLoad } from 'systeminformation'
import type { DataSource } from 'typeorm'
import type { PostgresDriver } from 'typeorm/driver/postgres/PostgresDriver'
import v8 from 'v8'

import type { ICacheAdapter } from '@/infra/cache'
import type { ILoggerAdapter, LogMessageOptions } from '@/infra/logger'
import type { ISecretsAdapter } from '@/infra/secrets'
import { ByteSize } from '@/utils/byte-size'
import { ApiInternalServerException } from '@/utils/exception'
import { SingleFlight } from '@/utils/single-flight'
import type { OmitProperties } from '@/utils/types'

import { version } from '../../../package.json'
import type { IHealthAdapter, IHealthCacheAdapter } from './interfaces'
import type {
  ByteSizeFormatted,
  CpuCoreLoad,
  DependenciesSnapshot,
  DependencyCheck,
  EventLoopLagOutput,
  GcOutput,
  HeapSpaceOutput,
  HostCpuOutput,
  Load,
  LoadStatus,
  MemoryOutput,
  MetricsOutput,
  MongoCacheMemoryOutput,
  MongoConnectionOutput,
  PercentFormatted,
  PostgresConnectionOutput,
  PostgresPoolOutput,
  ProcessOutput,
  RedisInfoOutput
} from './types'
import { HealthStatus } from './types'

// Below the probes' 5s timeoutSeconds: a slow dependency answers DOWN instead of failing the probe.
const CHECK_TIMEOUT_MS = 2000
const EVENT_LOOP_RESOLUTION_MS = 20

// Micro-cache: public health routes cost at most one collection per TTL, however many requests arrive.
// Readiness stays far below the probes' 10s period, so a failure still shows up almost immediately.
const DEPENDENCIES_CACHE_TTL_SECONDS = 2
// Below the dashboard's 30s refresh, so every refresh still gets a new sample.
const METRICS_CACHE_TTL_SECONDS = 5

export type HealthServiceArgs = {
  readonly mongo: Connection
  readonly postgres: DataSource
  readonly redis: ICacheAdapter
  readonly logger: ILoggerAdapter
  readonly secrets: ISecretsAdapter
  readonly nodeCache: IHealthCacheAdapter
}

export class HealthService implements IHealthAdapter, OnModuleDestroy {
  private readonly args: HealthServiceArgs

  private readonly singleFlight = new SingleFlight()

  private readonly eventLoopHistogram = monitorEventLoopDelay({ resolution: EVENT_LOOP_RESOLUTION_MS })
  private readonly gcObserver: PerformanceObserver
  private gc: GcOutput = HealthService.emptyGc()
  private windowStartedAt = performance.now()
  private cpuBaseline = process.cpuUsage()
  private readonly MEMORY_WARN_PERCENT = 80

  constructor(args: HealthServiceArgs) {
    this.eventLoopHistogram.enable()

    this.gcObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as GcPerformanceEntry[]) {
        const kind = entry.detail?.kind
        this.gc.count++
        if (kind === constants.NODE_PERFORMANCE_GC_MINOR) this.gc.minor++
        if (kind === constants.NODE_PERFORMANCE_GC_MAJOR) this.gc.major++
        this.gc.totalPauseMs += entry.duration
        this.gc.maxPauseMs = Math.max(this.gc.maxPauseMs, entry.duration)
      }
    })
    this.gcObserver.observe({ entryTypes: ['gc'] })
    this.args = args
  }

  onModuleDestroy(): void {
    this.eventLoopHistogram.disable()
    this.gcObserver.disconnect()
  }

  checkDependencies(): Promise<DependenciesSnapshot> {
    return this.cached({
      key: 'health:dependencies',
      ttlSeconds: DEPENDENCIES_CACHE_TTL_SECONDS,
      operation: async () => {
        const [mongo, postgres, redis] = await Promise.all([this.checkMongo(), this.checkPostgres(), this.checkRedis()])
        return { checkedAt: new Date().toISOString(), dependencies: { mongo, postgres, redis } }
      }
    })
  }

  getMetrics(server: Server): Promise<MetricsOutput> {
    return this.cached({
      key: 'health:metrics',
      ttlSeconds: METRICS_CACHE_TTL_SECONDS,
      operation: () => this.collectMetrics(server)
    })
  }

  checkMongo(): Promise<DependencyCheck> {
    return this.runCheck('checkMongo', async () => {
      const db = this.connectedMongoDb()

      if (!db) {
        this.logWarn({ message: `mongo is not connected` })
        return false
      }

      await db.command({ ping: 1, maxTimeMS: CHECK_TIMEOUT_MS })
      return true
    })
  }

  checkPostgres(): Promise<DependencyCheck> {
    return this.runCheck('checkPostgres', async () => {
      const result = await this.queryPostgres('SELECT 1')
      return result.length > 0
    })
  }

  checkRedis(): Promise<DependencyCheck> {
    return this.runCheck('checkRedis', async () => (await this.args.redis.ping()) === 'PONG')
  }

  getMemory(): MemoryOutput {
    const processMemory = process.memoryUsage()
    const heapStats = v8.getHeapStatistics()
    // 0 when there is no constraint; very large values also mean "unlimited".
    const constrained = process.constrainedMemory()
    const limit = constrained > 0 && constrained < Number.MAX_SAFE_INTEGER ? constrained : null

    const heapPercent = round((heapStats.used_heap_size / heapStats.heap_size_limit) * 100)
    const rssPercent = limit === null ? null : round((processMemory.rss / limit) * 100)

    this.warnHighMemory(heapPercent, rssPercent)

    return {
      process: {
        usedRam: toMb(processMemory.rss),
        heapTotal: toMb(processMemory.heapTotal),
        heapUsed: toMb(processMemory.heapUsed),
        external: toMb(processMemory.external),
        arrayBuffers: toMb(processMemory.arrayBuffers)
      },
      v8: {
        totalHeapSize: toMb(heapStats.total_heap_size),
        executableHeapSize: toMb(heapStats.total_heap_size_executable),
        heapSizeLimit: toMb(heapStats.heap_size_limit)
      },
      container: {
        limit: limit === null ? null : toMb(limit),
        rssPercent
      },
      heapSpaces: v8.getHeapSpaceStatistics().map<HeapSpaceOutput>((space) => ({
        name: space.space_name,
        size: toMb(space.space_size),
        used: toMb(space.space_used_size),
        available: toMb(space.space_available_size)
      }))
    }
  }

  // Resets the histogram, GC counters and CPU baseline together so they share the same window.
  getRuntimeWindow(): RuntimeWindowOutput {
    const now = performance.now()
    const elapsedMs = Math.max(1, now - this.windowStartedAt)
    const cpu = process.cpuUsage(this.cpuBaseline)

    // The histogram measures the time between ticks, sampling interval included: subtract it.
    const lagMs = (ns: number): number =>
      Number.isFinite(ns) ? round(Math.max(0, ns / 1_000_000 - EVENT_LOOP_RESOLUTION_MS)) : 0
    const hasSamples = this.eventLoopHistogram.count > 0

    const output: RuntimeWindowOutput = {
      seconds: round(elapsedMs / 1000),
      eventLoopLag: {
        meanMs: hasSamples ? lagMs(this.eventLoopHistogram.mean) : 0,
        maxMs: hasSamples ? lagMs(this.eventLoopHistogram.max) : 0,
        p99Ms: hasSamples ? lagMs(this.eventLoopHistogram.percentile(99)) : 0
      },
      gc: {
        ...this.gc,
        totalPauseMs: round(this.gc.totalPauseMs),
        maxPauseMs: round(this.gc.maxPauseMs)
      },
      processCpu: {
        usagePercent: round(((cpu.user + cpu.system) / 1000 / elapsedMs) * 100),
        userMs: round(cpu.user / 1000),
        systemMs: round(cpu.system / 1000)
      }
    }

    this.eventLoopHistogram.reset()
    this.gc = HealthService.emptyGc()
    this.windowStartedAt = now
    this.cpuBaseline = process.cpuUsage()
    return output
  }

  async getHostCpu(): Promise<HostCpuOutput> {
    const cpus = os.cpus().length
    const [lastMinute, lastFiveMinutes, lastFifteenMinutes] = os.loadavg()

    let cores: CpuCoreLoad[] = []
    try {
      const load = await currentLoad()
      cores = load.cpus.map((core, index) => ({
        core: index + 1,
        load: `${core.load.toFixed(2)}%` as PercentFormatted
      }))
    } catch (error) {
      this.logError(error, `getHostCpu`)
    }

    return {
      cpus,
      globalAverage: {
        lastMinute: this.getLoadAverage(lastMinute, cpus),
        lastFiveMinutes: this.getLoadAverage(lastFiveMinutes, cpus),
        lastFifteenMinutes: this.getLoadAverage(lastFifteenMinutes, cpus)
      },
      cores
    }
  }

  getHttpConnections(server: Server): Promise<number | null> {
    return new Promise((resolve) => {
      server.getConnections((error, count) => {
        if (error) {
          this.logWarn({
            message: `Unable to collect HTTP connection count: ${error.message}`
          })
          resolve(null)
          return
        }
        resolve(count)
      })
    })
  }

  async getMongoServerStatus(): Promise<MongoServerStatusOutput> {
    const db = this.connectedMongoDb()

    if (!db) {
      return MONGO_STATUS_UNAVAILABLE
    }

    try {
      const status = await this.withTimeout(
        db.command({ serverStatus: 1, maxTimeMS: CHECK_TIMEOUT_MS }),
        'Mongo serverStatus'
      )
      return this.toMongoServerStatus(status)
    } catch (error) {
      this.logError(error, `getMongoServerStatus`)
      return MONGO_STATUS_UNAVAILABLE
    }
  }

  async getPostgresConnections(): Promise<PostgresConnectionOutput | null> {
    try {
      const [connections] = await this.withTimeout(
        this.queryPostgres(`
          SELECT
            COUNT(*) FILTER (
              WHERE backend_type = 'client backend' AND datname = current_database()
            )::int AS current,
            COUNT(*) FILTER (
              WHERE backend_type = 'client backend' AND datname = current_database() AND state = 'active'
            )::int AS active,
            GREATEST(
              current_setting('max_connections')::int -
              current_setting('superuser_reserved_connections')::int -
              COUNT(*) FILTER (WHERE backend_type = 'client backend'),
              0
            )::int AS available
          FROM pg_stat_activity;
        `),
        'Postgres connections'
      )

      return {
        current: Number(connections.current),
        available: Number(connections.available),
        active: Number(connections.active)
      }
    } catch (error) {
      this.logError(error, `getPostgresConnections`)
      return null
    }
  }

  async getPostgresDatabaseSize(): Promise<string | null> {
    try {
      const [result] = await this.withTimeout(
        this.queryPostgres(`SELECT pg_database_size(current_database())::text AS "databaseSizeBytes"`),
        'Postgres database size'
      )
      return String(result.databaseSizeBytes)
    } catch (error) {
      this.logError(error, `getPostgresDatabaseSize`)
      return null
    }
  }

  getPostgresPoolMetrics(): PostgresPoolOutput | null {
    const pool = (this.args.postgres.driver as PostgresDriver).master as Pool | undefined

    if (!pool) return null

    return {
      total: pool.totalCount,
      idle: pool.idleCount,
      inUse: pool.totalCount - pool.idleCount,
      waiting: pool.waitingCount,
      max: pool.options.max
    }
  }

  async getRedisInfo(): Promise<RedisInfoOutput | null> {
    try {
      const raw = await this.withTimeout(this.args.redis.client.info(), 'Redis INFO')
      const info = new Map(
        raw
          .split(/\r?\n/)
          .filter((line) => line.includes(':') && !line.startsWith('#'))
          .map((line) => {
            const index = line.indexOf(':')
            return [line.slice(0, index), line.slice(index + 1)] as const
          })
      )
      const read = (key: string): number => Number(info.get(key) ?? 0)
      const maxMemory = read('maxmemory')

      return {
        usedMemory: toMb(read('used_memory')),
        maxMemory: maxMemory > 0 ? toMb(maxMemory) : null,
        connectedClients: read('connected_clients'),
        evictedKeys: read('evicted_keys')
      }
    } catch (error) {
      this.logError(error, `getRedisInfo`)
      return null
    }
  }

  // SET LOCAL only lasts for this transaction: Postgres cancels a slow health query
  // without changing the timeout of the rest of the application.
  private queryPostgres(sql: string) {
    return this.args.postgres.transaction(async (manager) => {
      await manager.query(`SET LOCAL statement_timeout = ${CHECK_TIMEOUT_MS}`)
      return manager.query(sql)
    })
  }

  private connectedMongoDb(): mongo.Db | undefined {
    const connected = this.args.mongo.readyState === ConnectionStates.connected
    return connected ? this.args.mongo.db : undefined
  }

  private toMongoServerStatus(status: mongo.Document): MongoServerStatusOutput {
    return {
      connection: status.connections ?? null,
      memory: this.toMongoCacheMemory(status.wiredTiger?.cache)
    }
  }

  private toMongoCacheMemory(cache: mongo.Document | undefined): MongoCacheMemoryOutput {
    if (!cache) {
      this.warnMissingWiredTigerCache()
      return MONGO_STATUS_UNAVAILABLE.memory
    }

    return {
      used: toMbOrNull(cache['bytes currently in the cache']),
      limit: toMbOrNull(cache['maximum bytes configured'])
    }
  }

  // DocumentDB does not expose WiredTiger metrics, so a missing cache is expected there.
  private warnMissingWiredTigerCache(): void {
    if (this.args.secrets.IS_DOCUMENTDB) return

    this.logWarn({
      message: 'WiredTiger cache not available - check MongoDB version/config'
    })
  }

  private getLoadAverage(load: number, cpus: number): Load {
    const thresholds: { limit: number; status: LoadStatus }[] = [
      { limit: 60, status: 'healthy 🟢' },
      { limit: 80, status: 'warning ⚠️' },
      { limit: Infinity, status: 'overloaded 🔴' }
    ]
    const percentage = (load / cpus) * 100
    const status = thresholds.find((t) => percentage < t.limit)?.status ?? 'overloaded 🔴'

    if (status !== 'healthy 🟢') {
      this.logWarn({
        message: `Host CPU ${status} - Load: ${load.toFixed(2)}, CPUs: ${cpus}, Usage: ${percentage.toFixed(1)}%`
      })
    }

    return { load, status }
  }

  private async runCheck(name: string, check: () => Promise<boolean>): Promise<DependencyCheck> {
    const startedAt = performance.now()
    const latencyMs = (): number => round(performance.now() - startedAt)
    try {
      const ok = await this.withTimeout(check(), name)
      return { status: ok ? HealthStatus.UP : HealthStatus.DOWN, latencyMs: latencyMs() }
    } catch (error) {
      this.logError(error, `runCheck`)
      return { status: HealthStatus.DOWN, latencyMs: latencyMs() }
    }
  }

  private async withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new HealthCheckException({
              message: `${label} timed out after ${CHECK_TIMEOUT_MS}ms`,
              operation: `${label}`
            })
          ),
        CHECK_TIMEOUT_MS
      )
    })
    try {
      return await Promise.race([promise, timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  private async collectMetrics(server: Server): Promise<MetricsOutput> {
    const runtime = this.getRuntimeWindow()
    const memory = this.getMemory()
    const postgresPool = this.getPostgresPoolMetrics()

    const [cpu, connections, mongo, postgresConnection, databaseSizeBytes, redis] = await Promise.all([
      this.getHostCpu(),
      this.getHttpConnections(server),
      this.getMongoServerStatus(),
      this.getPostgresConnections(),
      this.getPostgresDatabaseSize(),
      this.getRedisInfo()
    ])

    return {
      version,
      timestamp: new Date().toISOString(),
      window: { seconds: runtime.seconds },
      process: {
        hostname: os.hostname(),
        pid: process.pid,
        nodeVersion: process.version,
        environment: this.args.secrets.ENV,
        uptimeSeconds: Math.round(process.uptime()),
        cpu: runtime.processCpu
      },
      memory,
      eventLoopLag: runtime.eventLoopLag,
      gc: runtime.gc,
      network: { connections },
      cpu,
      mongo,
      postgres: { connection: postgresConnection, pool: postgresPool, databaseSizeBytes },
      redis
    }
  }

  // Cache hit: answer from memory. Miss: concurrent callers share one operation, then the result is stored.
  // Stored as JSON, so every caller gets its own copy and cannot mutate what others receive.
  // The cache is optional: if it fails, the data is still collected.
  private async cached<T>({ key, ttlSeconds, operation }: HealthCachedInput<T>): Promise<T> {
    try {
      const hit = await this.args.nodeCache.get(key)

      if (hit) {
        return JSON.parse(hit) as T
      }
    } catch (error) {
      this.logError(error, `cached.get`)
    }

    return this.singleFlight.run({
      key,
      operation: async () => {
        const value = await operation()
        try {
          await this.args.nodeCache.set({
            key,
            value: JSON.stringify(value),
            config: { ttlSeconds }
          })
        } catch (error) {
          this.logError(error, `cached.set`)
        }
        return value
      }
    })
  }

  private logError(error: unknown, operation: string): void {
    this.args.logger.error(
      new HealthCheckException({
        message: 'Health check failed',
        operation: `${this.constructor.name}.${operation}`,
        cause: error
      })
    )
  }

  private logWarn(log: OmitProperties<LogMessageOptions, `metadata`>): void {
    this.args.logger.warn({
      message: log.message,
      metadata: { operation: this.constructor.name }
    })
  }

  private static emptyGc(): GcOutput {
    return { count: 0, minor: 0, major: 0, totalPauseMs: 0, maxPauseMs: 0 }
  }

  private warnHighMemory(heapPercent: number, rssPercent: number | null): void {
    const isHigh = heapPercent >= this.MEMORY_WARN_PERCENT || (rssPercent ?? 0) >= this.MEMORY_WARN_PERCENT

    if (!isHigh) return

    this.logWarn({
      message: `⚠️ High memory usage - heap: ${heapPercent}%, container: ${rssPercent ?? 'n/a'}%`
    })
  }
}

export type MongoServerStatusOutput = {
  connection: MongoConnectionOutput | null
  memory: MongoCacheMemoryOutput
}

export type RuntimeWindowOutput = {
  seconds: number
  eventLoopLag: EventLoopLagOutput
  gc: GcOutput
  processCpu: ProcessOutput['cpu']
}

type HealthCachedInput<T> = {
  key: string
  ttlSeconds: number
  operation: () => Promise<T>
}

class HealthCheckException extends ApiInternalServerException {
  static readonly code = 'HEALTH_CHECK_FAILED'
  constructor({ message, operation, cause }: { message: string; operation: string; cause?: unknown }) {
    super({
      message,
      metadata: { operation, code: HealthCheckException.code, cause }
    })
  }
}

const toMb = (bytes: number): ByteSizeFormatted => `${ByteSize.toMegabytes(bytes).toFixed(2)} MB` as ByteSizeFormatted
const round = (value: number): number => Number(value.toFixed(2))

const toMbOrNull = (bytes: unknown): ByteSizeFormatted | null => (Number.isFinite(bytes) ? toMb(bytes as number) : null)

const MONGO_STATUS_UNAVAILABLE: MongoServerStatusOutput = { connection: null, memory: { used: null, limit: null } }

type GcPerformanceEntry = PerformanceEntry & { detail?: { kind?: number } }
