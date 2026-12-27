/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/secrets.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'

import { ApiInternalServerException } from '@/utils/exception'
import { ZodException, ZodExceptionIssue } from '@/utils/schema'

import { ISecretsAdapter } from './adapter'
import { SecretsService } from './service'
import { SecretsSchema } from './types'

@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: ['.env']
    })
  ],
  providers: [
    {
      provide: ISecretsAdapter,
      useFactory: (config: ConfigService) => {
        const secrets = new SecretsService(config).build()
        const secretsSchema = SecretsSchema()

        try {
          return Object.freeze(secretsSchema.parse(secrets))
        } catch (error) {
          const zodError = error as ZodException
          const message = zodError.issues
            .map((i: ZodExceptionIssue) => `${SecretsService.name}.${i.path.join('.')}: ${i.message}`)
            .join(',')
          throw new ApiInternalServerException({
            message,
            metadata: { operation: SecretsService.name, code: 'INVALID_SECRETS' }
          })
        }
      },
      inject: [ConfigService]
    }
  ],
  exports: [ISecretsAdapter]
})
export class SecretsModule {}
