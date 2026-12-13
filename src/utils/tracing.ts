/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/tracing.md
 */
import type { RequestOptions, ServerResponse } from 'node:http'
import { ClientRequest, IncomingMessage } from 'node:http'

import type { Span } from '@opentelemetry/api'
import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-grpc'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-grpc'
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import { MongoDBInstrumentation } from '@opentelemetry/instrumentation-mongodb'
import type { PgResponseHookInformation } from '@opentelemetry/instrumentation-pg'
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg'
import { RedisInstrumentation } from '@opentelemetry/instrumentation-redis'
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import type { NodeSDKConfiguration } from '@opentelemetry/sdk-node'
import { NodeSDK } from '@opentelemetry/sdk-node'

import { LoggerService } from '@/infra/logger/service'

import { name } from '../../package.json'
import { ApiBadRequestException, ApiInternalServerException } from './exception'
import { generalizePath, TRACEID_HEADER } from './request'
import { UUIDUtils } from './uuid'

const logger = new LoggerService()
diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.ERROR)

const tracerExporter = new OTLPTraceExporter({
  timeoutMillis: 30000
})

const metricExporter = new OTLPMetricExporter({
  timeoutMillis: 30000
})

const metricReader = new PeriodicExportingMetricReader({
  exporter: metricExporter,
  exportIntervalMillis: 30000,
  exportTimeoutMillis: 25000
})

const isSpan = (span: Span): span is Span => {
  return span && typeof span.updateName === 'function'
}

const updateSpanName = (span: Span, request: IncomingMessage | ClientRequest): string => {
  const spanContext = span.spanContext()
  const baseName = `${spanContext.spanId}`

  const headers = getHeaders(request)

  if (request instanceof ClientRequest) {
    const protocol = request.protocol || 'http'
    const host = request.host || headers?.host || 'unknown-host'
    const path = generalizePath(request.path || '/') || '/'
    return `${baseName} => ${protocol}//${host}${path}`
  }

  if (request instanceof IncomingMessage) {
    const urlPath = request.url?.split('?')[0] || '/'
    return generalizePath(urlPath) || '/'
  }
  throw new ApiInternalServerException({
    message: 'Unsupported request type for span name update',
    metadata: {
      context: 'tracing.updateSpanName',
      code: null
    }
  })
}

const httpInstrumentation = new HttpInstrumentation({
  ignoreIncomingRequestHook: (request: IncomingMessage) => {
    const path = request.url
    return ['/health', '/health/live', '/health/ready', `/health/startup`, '/favicon.ico', '/api-docs'].some(
      (ignorePath) => path?.startsWith(ignorePath)
    )
  },
  ignoreOutgoingRequestHook: (request: RequestOptions) => {
    const path = request.path
    return ['/favicon.ico', '/v1/metrics', '/v1/traces'].some((ignorePath) => path?.startsWith(ignorePath))
  },
  responseHook: (span: Span, response: IncomingMessage | ServerResponse) => {
    if (!isSpan(span)) return

    try {
      const req = (response as ServerResponse)?.req || (response as unknown as { request: unknown })?.['request']
      if (req) {
        span.updateName(updateSpanName(span, req))
      }

      const statusCode = response.statusCode || (response as ServerResponse).statusCode
      if (statusCode) {
        span.setAttribute('http.status_code', statusCode)
      }
    } catch (error) {
      logger.warn({ message: 'Error in HTTP response hook:', metadata: { cause: error } })
    }
  },
  requestHook: (span: Span, request: ClientRequest | IncomingMessage) => {
    if (!isSpan(span)) return

    try {
      const existingTraceId = getTraceId(request)

      if (!existingTraceId) {
        setTraceId(request)
      } else {
        span.setAttribute(TRACEID_HEADER, existingTraceId)
      }

      span.updateName(updateSpanName(span, request))

      const method = request.method
      if (method) {
        span.setAttribute('http.method', method)
      }

      const url = (request as IncomingMessage)?.url || (request as ClientRequest)?.path
      if (url) {
        span.setAttribute('http.url', url)
      }
    } catch (error) {
      logger.warn({ message: 'Error in HTTP request hook:', metadata: { cause: error } })
    }
  }
})

const redisInstrumentation = new RedisInstrumentation({
  requireParentSpan: false,
  responseHook: (span: Span, cmdName: string) => {
    if (!isSpan(span)) return

    try {
      span.updateName(`db.redis.${cmdName}`)
    } catch (error) {
      logger.warn({ message: 'Error in Redis response hook:', metadata: { cause: error } })
    }
  }
})

const mongodbInstrumentation = new MongoDBInstrumentation({
  enhancedDatabaseReporting: true,
  requireParentSpan: false,
  responseHook: (span: Span) => {
    if (!isSpan(span)) return

    try {
      const operationName =
        (span as { attributes?: Record<string, string> })?.['attributes']?.['db.operation.name'] ?? `cmd`
      span.updateName(`db.mongodb.${operationName}`)
    } catch (error) {
      logger.warn({ message: 'Error in MongoDB response hook:', metadata: { cause: error } })
    }
  }
})

const pgInstrumentation = new PgInstrumentation({
  requireParentSpan: false,
  responseHook: (span: Span, responseInfo: PgResponseHookInformation) => {
    if (!isSpan(span)) return

    try {
      span.updateName(`db.postgres.${responseInfo.data.command}`)
    } catch (error) {
      logger.warn({ message: 'Error in PostgreSQL response hook:', metadata: { cause: error } })
    }
  }
})

const sdkConfig: Partial<NodeSDKConfiguration> = {
  traceExporter: tracerExporter,
  metricReaders: [metricReader],
  instrumentations: [httpInstrumentation, redisInstrumentation, mongodbInstrumentation, pgInstrumentation],
  serviceName: name
}

const sdk = new NodeSDK(sdkConfig)

let isInitialized = false

const start = (): void => {
  if (isInitialized) {
    logger.warn({ message: 'Tracing already started' })
    return
  }

  try {
    sdk.start()
    isInitialized = true
    logger.log('✅ Tracing started successfully (exporter: otlp-grpc)')
  } catch (error) {
    logger.error(
      new ApiBadRequestException({
        message: 'Tracing start error',
        metadata: { cause: error, code: 'TRACING_START_ERROR' }
      })
    )
  }
}

const shutdown = async (): Promise<void> => {
  if (!isInitialized) {
    logger.warn({ message: 'Tracing not initialized, skipping shutdown' })
    return
  }

  try {
    await sdk.shutdown()
    isInitialized = false
    logger.log('✅ Tracing terminated gracefully')
  } catch (error) {
    logger.error(
      new ApiBadRequestException({ message: 'Tracing shutdown error', metadata: { cause: error, code: null } })
    )
    throw error
  }
}

start()

process.on('SIGTERM', async () => {
  logger.log('Received SIGTERM, shutting down tracing...')
  await shutdown().finally(() => process.exit(0))
})

process.on('SIGINT', async () => {
  logger.log('Received SIGINT, shutting down tracing...')
  await shutdown().finally(() => process.exit(0))
})

const getHeaders = (request: IncomingMessage | ClientRequest): Record<string, string | string[] | undefined> => {
  if ('getHeader' in request) {
    return request.getHeaders() as Record<string, string | string[] | undefined>
  }
  return request.headers
}

const getTraceId = (request: IncomingMessage | ClientRequest) => {
  if ('getHeader' in request) {
    return request.getHeader(TRACEID_HEADER) as string
  }
  return request.headers?.[TRACEID_HEADER] as string
}

const setTraceId = (request: IncomingMessage | ClientRequest) => {
  const newTraceId = UUIDUtils.v4()
  if ('setHeader' in request) {
    request.setHeader(TRACEID_HEADER, newTraceId)
    return
  }

  request.headers = {
    ...request.headers,
    [TRACEID_HEADER]: newTraceId
  }
}
