import type { INestApplication } from '@nestjs/common'

import type { ErrorType } from '@/infra/logger'
import type { ILoggerAdapter } from '@/infra/logger/adapter'

export class GracefulCrashUtils {
  private static readonly LOG_FLUSH_DELAY_MS = 100
  private static readonly SHUTDOWN_TIMEOUT_MS = 5000

  private app?: INestApplication
  private logger?: ILoggerAdapter
  private isShuttingDown = false

  register(): this {
    process.on('uncaughtException', this.handle)
    process.on('unhandledRejection', this.handle)
    return this
  }

  attach(app: INestApplication, logger: ILoggerAdapter): void {
    this.app = app
    this.logger = logger
  }

  handle = async (error: unknown): Promise<void> => {
    const isFirst = !this.isShuttingDown
    this.isShuttingDown = true

    const forceExit = isFirst ? setTimeout(() => process.exit(1), GracefulCrashUtils.SHUTDOWN_TIMEOUT_MS) : undefined

    this.log(error)

    if (!isFirst) return

    try {
      await this.app?.close()
    } catch (closeError) {
      this.log(closeError)
    }

    clearTimeout(forceExit)
    setTimeout(() => process.exit(1), GracefulCrashUtils.LOG_FLUSH_DELAY_MS)
  }

  private log(error: unknown): void {
    try {
      if (this.logger) this.logger.error(error as ErrorType)
      else console.error(error)
    } catch (logError) {
      console.error(error, logError)
    }
  }
}
