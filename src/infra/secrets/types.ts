/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/secrets.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { LogLevelEnum } from '@/infra/logger/types'
import { Schema } from '@/utils/schema'
import type { ZodInferSchema } from '@/utils/types'

import type { ISecretsAdapter } from './adapter'

export enum EnvEnum {
  LOCAL = 'local',
  TEST = 'test',
  DEV = 'dev',
  HML = 'hml',
  PRD = 'prod'
}

export const SecretsSchema = () =>
  Schema.object<ZodInferSchema<ISecretsAdapter>>({
    ENV: Schema.enum(EnvEnum),
    HTTP_REQUEST_TIMEOUT_MS: Schema.number()
      .or(Schema.string())
      .transform((value) => Number(value))
      .refine((timeout) => Number.isInteger(timeout) && timeout > 0, {
        message: 'timeoutMustBePositiveInteger'
      })
      .default(5000),
    HOST: Schema.string(),
    IS_LOCAL: Schema.boolean(),
    CORS_ORIGINS: Schema.string().transform((v) =>
      v
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
    ),
    IS_DOCUMENTDB: Schema.boolean().optional(),
    IS_PRODUCTION: Schema.boolean(),
    JWT_SECRET_KEY: Schema.string(),
    LOG_LEVEL: Schema.enum(LogLevelEnum),
    MONGO: Schema.object({
      MONGO_URL: Schema.string(),
      MONGO_DATABASE: Schema.string(),
      MONGO_EXPRESS_URL: Schema.url()
    }),
    POSTGRES: Schema.object({
      POSTGRES_URL: Schema.url(),
      POSTGRES_PGADMIN_URL: Schema.url()
    }),
    PORT: Schema.number()
      .or(Schema.string())
      .transform((value) => Number(value)),
    PROMETHEUS_URL: Schema.url(),
    GRAFANA_URL: Schema.url(),
    REDIS_URL: Schema.url(),
    TOKEN_EXPIRATION: Schema.number()
      .or(Schema.string())
      .transform((value) => Number(value)),
    REFRESH_TOKEN_EXPIRATION: Schema.number()
      .or(Schema.string())
      .transform((value) => Number(value)),
    ZIPKIN_URL: Schema.url(),
    EMAIL: Schema.object({
      HOST: Schema.string(),
      PORT: Schema.number()
        .or(Schema.string())
        .transform((value) => Number(value)),
      USER: Schema.string(),
      PASS: Schema.string(),
      FROM: Schema.email()
    }),
    AUTH: Schema.object({
      GOOGLE: Schema.object({
        CLIENT_ID: Schema.string(),
        CLIENT_SECRET: Schema.string(),
        REDIRECT_URL: Schema.url()
      })
    }),
    JWT_REFRESH_SECRET_KEY: Schema.string()
  })
