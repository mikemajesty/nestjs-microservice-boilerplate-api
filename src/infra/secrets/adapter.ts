/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/secrets.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
export abstract class ISecretsAdapter {
  ENV!: string
  /** Default HTTP request timeout in milliseconds. Route decorators may override it. */
  HTTP_REQUEST_TIMEOUT_MS!: number

  PORT!: number | string

  HOST!: string

  CORS_ORIGINS!: string[]

  LOG_LEVEL!: string

  MONGO!: {
    MONGO_URL: string
    MONGO_DATABASE: string
    MONGO_EXPRESS_URL: string
  }

  POSTGRES!: {
    POSTGRES_URL: string
    POSTGRES_PGADMIN_URL: string
  }

  EMAIL!: {
    HOST: string
    PORT: number
    USER: string
    PASS: string
    FROM: string
  }

  REDIS_URL!: string

  ZIPKIN_URL!: string

  PROMETHEUS_URL!: string
  GRAFANA_URL!: string

  TOKEN_EXPIRATION!: number
  REFRESH_TOKEN_EXPIRATION!: number

  JWT_SECRET_KEY!: string
  JWT_REFRESH_SECRET_KEY!: string

  IS_LOCAL!: boolean

  IS_DOCUMENTDB?: boolean

  IS_PRODUCTION!: boolean

  AUTH!: {
    GOOGLE: {
      CLIENT_ID: string
      CLIENT_SECRET: string
      REDIRECT_URL: string
    }
  }
}
