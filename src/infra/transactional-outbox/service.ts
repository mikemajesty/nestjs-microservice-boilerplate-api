/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/transactional-outbox.md
 */
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import type { SchedulerRegistry } from '@nestjs/schedule'

import type { ILoggerAdapter } from '@/infra/logger'
import { WithErrorOperation } from '@/utils/decorators'
import { ApiInternalServerException } from '@/utils/exception'
import { type InferSchema, Schema } from '@/utils/schema'
import { OmitProperties } from '@/utils/types'

import type { ITransactionalOutboxSweeperAdapter } from './adapter'

/** With `0` or `NaN`, `setInterval` fires every ~1ms. */
export const TransactionalOutboxSweeperServiceConfigSchema = Schema.object({
  intervalMs: Schema.number().int().positive(),
  dbConnectionName: Schema.string().trim().min(1)
}).strict()

export type TransactionalOutboxSweeperServiceConfig = InferSchema<typeof TransactionalOutboxSweeperServiceConfigSchema>

export type TransactionalOutboxSweeperServiceArgs = {
  readonly sweeper: ITransactionalOutboxSweeperAdapter
  readonly logger: ILoggerAdapter
  readonly scheduler: SchedulerRegistry
  readonly config: TransactionalOutboxSweeperServiceConfig
  readonly database: `mongo` | `postgres`
}

/**
 * Schedules the outbox sweeper on a fixed interval.
 *
 * Runs never overlap: a tick that fires while a sweep is in progress is
 * skipped. On shutdown, the interval is cleared and the in-flight sweep is
 * awaited, so it does not fail against a closing database connection.
 */
@WithErrorOperation()
export class TransactionalOutboxSweeperService implements OnModuleInit, OnModuleDestroy {
  private readonly args: OmitProperties<TransactionalOutboxSweeperServiceArgs, `config`>

  private readonly intervalName: string

  private readonly intervalMs: number

  private inFlight: Promise<void> | null = null

  private stopped = false

  constructor(args: TransactionalOutboxSweeperServiceArgs) {
    const { intervalMs, dbConnectionName } = TransactionalOutboxSweeperServiceConfigSchema.parse(args.config)
    this.intervalMs = intervalMs
    this.intervalName = `transactional-outbox-sweeper:${dbConnectionName}`
    this.args = args
  }

  onModuleInit(): void {
    const interval = setInterval(() => this.tick(), this.intervalMs)
    interval.unref()
    this.args.scheduler.addInterval(this.intervalName, interval)
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true
    this.args.scheduler.deleteInterval(this.intervalName)
    await this.inFlight
  }

  private tick(): void {
    if (this.inFlight || this.stopped) return

    this.inFlight = this.runOnce().finally(() => {
      this.inFlight = null
    })
  }

  private async runOnce(): Promise<void> {
    this.args.logger.info({
      message: `Sweeper started for database ${this.args.database}, running every ${this.intervalMs} ms`
    })
    try {
      let total = 0
      let batch: number

      do {
        batch = (await this.args.sweeper.sweepExhausted()).length
        total += batch
      } while (batch === this.args.sweeper.batchSize && !this.stopped)

      if (total > 0) {
        this.args.logger.warn({
          message: `outbox sweeper moved ${total} event(s) to FAILED/EXHAUSTED`,
          metadata: { code: 'OUTBOX_SWEEPER_SWEPT', count: total }
        })
      }
    } catch (error) {
      this.args.logger.error(
        new ApiInternalServerException({
          message: 'outbox sweeper failed',
          metadata: { cause: error, code: 'OUTBOX_SWEEPER_FAILED' }
        })
      )
    }
  }
}
