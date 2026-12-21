/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/tracing.md
 */
import type { IncomingMessage } from 'node:http'
import { ClientRequest } from 'node:http'

import type { Span } from '@opentelemetry/api'
import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-grpc'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-grpc'
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import { MongoDBInstrumentation } from '@opentelemetry/instrumentation-mongodb'
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg'
import { RedisInstrumentation } from '@opentelemetry/instrumentation-redis'
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node'
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import type { NodeSDKConfiguration } from '@opentelemetry/sdk-node'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { bold, red } from 'colorette'
import { ServerResponse } from 'http'

import { LoggerService } from '@/infra/logger/service'

import { name } from '../../package.json'
import { ApiInternalServerException } from './exception'
import { generalizePath, TRACEID_HEADER } from './request'
import { UUIDUtils } from './uuid'

const logger = new LoggerService()
diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.ERROR)

const IGNORED_INCOMING_PATHS = ['/health', '/favicon.ico', '/api-docs']

const metricReader = new PeriodicExportingMetricReader({
  exporter: new OTLPMetricExporter({ timeoutMillis: 30000 }),
  exportIntervalMillis: 30000,
  exportTimeoutMillis: 25000
})

const readHeader = (request: IncomingMessage | ClientRequest, headerName: string): string | undefined => {
  if (request instanceof ClientRequest) {
    const value = request.getHeader(headerName)
    return typeof value === 'string' ? value : undefined
  }

  const value = request.headers[headerName]
  return Array.isArray(value) ? value[0] : value
}

const writeHeader = (request: IncomingMessage | ClientRequest, headerName: string, value: string): void => {
  if (request instanceof ClientRequest) {
    request.setHeader(headerName, value)
    return
  }

  request.headers[headerName] = value
}

const normalizePath = (url = '/'): string => generalizePath(url.split('?')[0]) || '/'

const buildSpanName = (request: IncomingMessage | ClientRequest): string => {
  if (request instanceof ClientRequest) {
    const { method, protocol, host, path } = request
    return `${method} ${protocol}//${host}${normalizePath(path)}`
  }

  return `${request.method ?? 'GET'} ${normalizePath(request.url)}`
}

const httpInstrumentation = new HttpInstrumentation({
  ignoreIncomingRequestHook: (request) => IGNORED_INCOMING_PATHS.some((path) => request.url?.startsWith(path)),
  responseHook: (span, response) => {
    try {
      const request = getOriginRequest(response)
      if (request) span.updateName(buildSpanName(request))
    } catch (error) {
      logger.warn({ message: 'Error in HTTP response hook', metadata: { cause: error } })
    }
  },
  requestHook: (span, request) => {
    try {
      const existingTraceId = readHeader(request, TRACEID_HEADER)

      if (existingTraceId) {
        span.setAttribute(TRACEID_HEADER, existingTraceId)
      } else {
        writeHeader(request, TRACEID_HEADER, UUIDUtils.v4())
      }

      span.updateName(buildSpanName(request))
    } catch (error) {
      logger.warn({ message: 'Error in HTTP request hook', metadata: { cause: error } })
    }
  }
})

const redisInstrumentation = new RedisInstrumentation({
  requireParentSpan: false,
  responseHook: (span: Span, cmdName: string) => {
    try {
      span.updateName(`db.redis.${cmdName}`)
    } catch (error) {
      logger.warn({ message: 'Error in Redis response hook', metadata: { cause: error } })
    }
  }
})

const mongodbInstrumentation = new MongoDBInstrumentation({
  enhancedDatabaseReporting: true,
  requireParentSpan: false
})

const pgInstrumentation = new PgInstrumentation({
  requireParentSpan: false,
  responseHook: (span, responseInfo) => {
    try {
      span.updateName(`db.postgres.${responseInfo.data.command}`)
    } catch (error) {
      logger.warn({ message: 'Error in PostgreSQL response hook', metadata: { cause: error } })
    }
  }
})

const sdkConfig: Partial<NodeSDKConfiguration> = {
  traceExporter: new OTLPTraceExporter({ timeoutMillis: 30000 }),
  metricReaders: [metricReader],
  instrumentations: [
    httpInstrumentation,
    redisInstrumentation,
    mongodbInstrumentation,
    pgInstrumentation,
    new RuntimeNodeInstrumentation()
  ],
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
      new ApiInternalServerException({
        message: 'Tracing start error',
        metadata: { cause: error, code: 'TRACING_START_ERROR' }
      })
    )
  }
}

export const shutdown = async (): Promise<void> => {
  if (!isInitialized) {
    logger.warn({ message: 'Tracing not initialized, skipping shutdown' })
    return
  }

  try {
    await sdk.shutdown()
    isInitialized = false
    logger.log(bold(red('🎯 tracing disconnected')))
  } catch (error) {
    logger.error(
      new ApiInternalServerException({
        message: 'Tracing shutdown error',
        metadata: { cause: error, code: 'TRACING_SHUTDOWN_ERROR' }
      })
    )
    throw error
  }
}

start()

const getOriginRequest = (response: IncomingMessage | ServerResponse): IncomingMessage | ClientRequest | undefined => {
  if (response instanceof ServerResponse) return response.req

  const origin = Reflect.get(response, 'req')
  return origin instanceof ClientRequest ? origin : undefined
}
