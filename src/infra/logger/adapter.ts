/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/logger.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { AppHttpLogger, ErrorType, LogLevelEnum, LogMessageOptions } from './types'

export abstract class ILoggerAdapter<T extends AppHttpLogger = AppHttpLogger> {
  /** Returns the configured underlying logger. */
  abstract logger: T

  /** Configures the logger level and initializes its transport. */
  abstract connect<TLevel = LogLevelEnum>(logLevel?: TLevel): void

  /** Sets the application name attached to emitted log records. */
  abstract setApplication(app: string): void

  /** Writes an application-level log message. */
  abstract log(message: string): void

  /** Writes a debug message with optional metadata. */
  abstract debug({ message, metadata }: LogMessageOptions): void

  /** Writes an informational message with optional metadata. */
  abstract info({ message, metadata }: LogMessageOptions): void

  /** Writes a warning message with optional metadata. */
  abstract warn({ message, metadata }: LogMessageOptions): void

  /** Writes an error and optional message. */
  abstract error(error: ErrorType, message?: string | string[]): void

  /** Writes a fatal error and optional message. */
  abstract fatal(error: ErrorType, message?: string | string[]): void
}
