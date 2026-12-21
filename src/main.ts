/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/setup/main.md
 */
import './utils/tracing'

import { fastifyCompress } from '@fastify/compress'
import { fastifyHelmet } from '@fastify/helmet'
import type { StaticDocumentSpec } from '@fastify/swagger'
import { fastifySwagger } from '@fastify/swagger'
import { fastifySwaggerUi } from '@fastify/swagger-ui'
import { RequestMethod, VersioningType } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import { metrics } from '@opentelemetry/api'
import { bold } from 'colorette'
import type { FastifyInstance, FastifyReply, FastifyRequest, HookHandlerDoneFunction } from 'fastify'
import fs from 'fs'
import yaml from 'js-yaml'
import path from 'path'

import { ILoggerAdapter } from '@/infra/logger/adapter'
import { ISecretsAdapter } from '@/infra/secrets'
import { ExceptionHandlerFilter } from '@/middlewares/filters'
import { ByteSize } from '@/utils/byte-size'

import { name, version } from '../package.json'
import { AppModule } from './app.module'
import { EnvEnum } from './infra/secrets/types'
import { GracefulCrashUtils } from './utils/graceful-crash'
import { Locale } from './utils/locale'
import { PasswordUtils } from './utils/password'
import { type AppFastifyRequest, ensureTraceId, TRACEID_HEADER } from './utils/request'
import { RequestContextStore } from './utils/request/context'
import { initI18n } from './utils/schema'

const gracefulCrash = new GracefulCrashUtils().register()

async function bootstrap() {
  const app = await NestFactory.create(
    AppModule,
    new FastifyAdapter({
      bodyLimit: ByteSize.fromMegabytes(10)
    }),
    {
      abortOnError: false,
      routeConflictPolicy: { duplicate: 'error', shadow: 'warn' },
      routeResolutionStrategy: 'specificity',
      bufferLogs: true
    }
  )

  const loggerService = app.get(ILoggerAdapter)
  gracefulCrash.attach(app, loggerService)

  loggerService.setApplication(name)
  app.useLogger(loggerService)

  app.useGlobalFilters(new ExceptionHandlerFilter(loggerService))

  app.setGlobalPrefix('api', {
    exclude: [
      { path: 'alert', method: RequestMethod.POST },
      { path: '/', method: RequestMethod.GET },
      { path: 'health', method: RequestMethod.GET },
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
      { path: 'health/startup', method: RequestMethod.GET },
      { path: 'health/metrics', method: RequestMethod.GET },
      { path: 'health/dashboard', method: RequestMethod.GET }
    ]
  })

  app.enableShutdownHooks()
  app.enableVersioning({ type: VersioningType.URI })

  await initI18n('en-US')

  const secret = app.get(ISecretsAdapter)

  app.enableCors({
    origin: secret.IS_PRODUCTION ? secret.CORS_ORIGINS : true
  })

  const fastify = app.getHttpAdapter().getInstance() as FastifyInstance

  setupRequestHooks(fastify)

  const styleSrc = {
    [EnvEnum.PRD]: [`'self'`]
  }[secret.ENV] ?? [`'self'`, `'unsafe-inline'`]

  await fastify.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: [`'self'`],
        styleSrc,
        frameSrc: ["'none'"],
        upgradeInsecureRequests: [],
        imgSrc: [`'self'`, 'data:', 'blob:', 'validator.swagger.io'],
        scriptSrc: [`'self'`]
      }
    },
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true
    }
  })

  await fastify.register(fastifyCompress, {
    encodings: ['gzip', 'deflate'],
    threshold: ByteSize.fromKilobytes(1)
  })

  if (!secret.IS_PRODUCTION) {
    try {
      const swaggerDocument = yaml.load(
        fs.readFileSync(path.join(__dirname, '../api-spec/tsp-output/@typespec/openapi3/openapi.api.1.0.yaml'), 'utf8')
      ) as StaticDocumentSpec['document']

      await fastify.register(fastifySwagger, {
        mode: 'static',
        specification: {
          document: swaggerDocument
        }
      })

      await fastify.register(fastifySwaggerUi, {
        routePrefix: '/api-docs',
        uiConfig: {
          docExpansion: 'list',
          deepLinking: false
        }
      })
    } catch (error) {
      loggerService.warn({ message: 'Failed to load Swagger documentation', metadata: { cause: error } })
    }

    logInfraUrls(loggerService, secret)
  }

  await app.listen(secret.PORT, '0.0.0.0', () => {
    loggerService.log(`🟢 ${name} listening at ${bold(secret.PORT)} on ${bold(secret.ENV?.toUpperCase())} 🟢`)
    if (!secret.IS_PRODUCTION) loggerService.log(`🟢 Swagger listening at ${bold(`${secret.HOST}/api-docs`)} 🟢`)
  })
}

bootstrap().catch(gracefulCrash.handle)

const DEVTOOLS_ROUTE = '/.well-known/appspecific/com.chrome.devtools.json'

const getPathname = (url: string | undefined): string => (url ?? '').split('?')[0]

const isNoContentRoute = (url: string | undefined): boolean => {
  const pathname = getPathname(url)
  return pathname === '/favicon.ico' || pathname === DEVTOOLS_ROUTE
}

const isSkippedRoute = (url: string | undefined): boolean => {
  const pathname = getPathname(url)

  return (
    pathname === '/' || pathname === '/health' || pathname.startsWith('/health/') || pathname.startsWith('/api-docs')
  )
}

const setupRequestHooks = (fastify: FastifyInstance) => {
  const meter = metrics.getMeter(name, version)

  const requestCounter = meter.createCounter('http_server_requests_count', {
    description: 'Total HTTP requests',
    unit: 'requests'
  })
  const requestDuration = meter.createHistogram('http_server_requests_duration', {
    description: 'Duration of HTTP requests',
    unit: 'ms'
  })
  const activeRequests = meter.createUpDownCounter('http_server_requests_active', {
    description: 'Number of active HTTP requests',
    unit: 'requests'
  })

  const metricsState = new WeakMap<object, RequestMetricsState>()

  fastify.addHook(
    'onRequest',
    (request: FastifyRequest<{ Querystring: LanguageQuery }>, reply: FastifyReply, done: HookHandlerDoneFunction) => {
      const url = request.raw.url

      if (isNoContentRoute(url)) {
        void reply.status(204).send()
        return
      }

      if (isSkippedRoute(url)) {
        return done()
      }

      const route = request.routeOptions?.url
      if (route) {
        metricsState.set(request, { startTime: process.hrtime.bigint(), route })
        activeRequests.add(1, { 'http.method': request.method, 'http.route': route })
      }

      const traceId = ensureTraceId(request as AppFastifyRequest)
      const requestContext = { [TRACEID_HEADER]: traceId, authorization: request.headers.authorization }

      reply.header('X-Trace-Id', traceId)

      Locale.runRequest(request, () => RequestContextStore.run(requestContext, done))
    }
  )

  fastify.addHook('onResponse', (request: FastifyRequest, reply: FastifyReply, done: HookHandlerDoneFunction) => {
    const state = metricsState.get(request)
    if (!state) {
      return done()
    }

    metricsState.delete(request)

    const statusCode = reply.statusCode
    const labels = {
      'http.method': request.method,
      'http.route': state.route,
      'http.status_code': statusCode,
      'http.status_class': `${Math.floor(statusCode / 100)}xx`
    }

    requestCounter.add(1, labels)
    requestDuration.record(Number(process.hrtime.bigint() - state.startTime) / 1_000_000, labels)
    activeRequests.add(-1, { 'http.method': request.method, 'http.route': state.route })
    done()
  })

  fastify.addHook('onRequestAbort', (request: FastifyRequest, done: HookHandlerDoneFunction) => {
    const state = metricsState.get(request)
    if (state) {
      metricsState.delete(request)
      activeRequests.add(-1, { 'http.method': request.method, 'http.route': state.route })
    }
    done()
  })
}

const logInfraUrls = (logger: ILoggerAdapter, secret: ISecretsAdapter) => {
  const {
    MONGO: { MONGO_URL, MONGO_EXPRESS_URL },
    POSTGRES: { POSTGRES_URL, POSTGRES_PGADMIN_URL },
    ZIPKIN_URL,
    PROMETHEUS_URL,
    GRAFANA_URL
  } = secret
  logger.log(`🔵 Postgres listening at ${bold(PasswordUtils.maskPasswordUrl(POSTGRES_URL))}`)
  logger.log(`🔶 PgAdmin listening at ${bold(POSTGRES_PGADMIN_URL)}`)
  logger.log(`🔵 Mongo listening at ${bold(PasswordUtils.maskPasswordUrl(MONGO_URL))}`)
  logger.log(`🔶 Mongo express listening at ${bold(MONGO_EXPRESS_URL)}\n`)
  logger.log(`⚪ Grafana[${bold('Graphs')}] listening at ${bold(GRAFANA_URL)}`)
  logger.log(`⚪ Zipkin[${bold('Tracing')}] listening at ${bold(ZIPKIN_URL)}`)
  logger.log(`⚪ Prometheus[${bold('Metrics')}] listening at ${bold(PROMETHEUS_URL)}\n`)
}

type RequestMetricsState = { startTime: bigint; route: string }

type LanguageQuery = {
  lang?: string
}
