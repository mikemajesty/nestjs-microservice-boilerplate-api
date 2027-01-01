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
import { initI18n } from './utils/i18n'
import { Locale } from './utils/locale'
import { PasswordUtils } from './utils/password'
import { CORRELATION_ID_HEADER, REQUEST_ID_HEADER, TRACE_ID_HEADER } from './utils/request'
import type { RequestContext } from './utils/request/context'
import { RequestContextStore } from './utils/request/context'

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

  const { locale } = initI18n('en-US')

  loggerService.info({ message: `Zod locale: '${locale}' initialized` })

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
        frameAncestors: ["'none'"],
        frameSrc: ["'none'"],
        upgradeInsecureRequests: [],
        imgSrc: [`'self'`, 'data:', 'blob:', 'validator.swagger.io'],
        scriptSrc: [`'self'`]
      }
    },
    xFrameOptions: {
      action: 'deny'
    },
    hsts: {
      maxAge: 31_536_000,
      includeSubDomains: true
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
  }

  await app.listen(secret.PORT, '0.0.0.0', () => {
    loggerService.log(`🟢 ${name} listening at ${bold(secret.PORT)} on ${bold(secret.ENV?.toUpperCase())} 🟢`)
    if (!secret.IS_PRODUCTION) {
      logInfraUrls(loggerService, secret)
      loggerService.log(`🟢 Swagger listening at ${bold(`${secret.HOST}/api-docs`)} 🟢`)
    }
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

  fastify.addHook('onSend', (_request, reply, _payload, done) => {
    if (!reply.hasHeader('cache-control')) {
      reply.header('Cache-Control', 'no-store')
    }

    const { traceId } = RequestContextStore.getCurrent()

    if (traceId && !reply.hasHeader(TRACE_ID_HEADER)) {
      reply.header(TRACE_ID_HEADER, traceId)
    }

    done()
  })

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

      const rawRequest = request.raw as FastifyRequest['raw'] & {
        [REQUEST_ID_HEADER]: string
        [CORRELATION_ID_HEADER]: string
        [TRACE_ID_HEADER]: string
        spanId: string
      }

      const requestContext: RequestContext = {
        correlationId: rawRequest[CORRELATION_ID_HEADER],
        requestId: rawRequest[REQUEST_ID_HEADER],
        traceId: rawRequest[TRACE_ID_HEADER],
        authorization: request.headers.authorization,
        spanId: rawRequest.spanId
      }

      reply.header(CORRELATION_ID_HEADER, requestContext.correlationId)
      reply.header(REQUEST_ID_HEADER, requestContext.requestId)
      request.id = rawRequest[REQUEST_ID_HEADER]

      Locale.runRequest(request, () =>
        RequestContextStore.run(requestContext, () => {
          done()
        })
      )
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
  logger.log(`\n\n                                          🗄️ ${bold('DATABASES')}`)
  logger.log(`  🔵 Postgres   ${bold(PasswordUtils.maskPasswordUrl(POSTGRES_URL))}`)
  logger.log(`  🔶 PgAdmin    ${bold(POSTGRES_PGADMIN_URL)}`)
  logger.log(`  🔵 Mongo      ${bold(PasswordUtils.maskPasswordUrl(MONGO_URL))}`)
  logger.log(`  🔶 Mongo Express ${bold(PasswordUtils.maskPasswordUrl(MONGO_EXPRESS_URL))}`)
  logger.log(`\n\n                                          📊${bold('OBSERVABILITY')}`)
  logger.log(`  ⚪ Grafana    ${bold(PasswordUtils.maskPasswordUrl(GRAFANA_URL))}`)
  logger.log(`  ⚪ Zipkin     ${bold(ZIPKIN_URL)}`)
  logger.log(`  ⚪ Prometheus ${bold(PasswordUtils.maskPasswordUrl(PROMETHEUS_URL))}\n`)
}

type RequestMetricsState = { startTime: bigint; route: string }

type LanguageQuery = {
  lang?: string
}
