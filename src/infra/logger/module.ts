/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/logger.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'

import { ISecretsAdapter, SecretsModule } from '@/infra/secrets'

import { ILoggerAdapter } from './adapter'
import { LoggerService } from './service'
import { LogLevelEnum } from './types'

@Module({
  imports: [SecretsModule],
  providers: [
    {
      provide: ILoggerAdapter,
      useFactory: async ({ LOG_LEVEL }: ISecretsAdapter) => {
        const logger = new LoggerService()
        await logger.connect(LogLevelEnum[`${LOG_LEVEL}` as keyof typeof LogLevelEnum])
        return logger
      },
      inject: [ISecretsAdapter]
    }
  ],
  exports: [ILoggerAdapter]
})
export class LoggerModule {}
