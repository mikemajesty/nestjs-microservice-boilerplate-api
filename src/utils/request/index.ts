/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/request.md
 */
import 'fastify'

import type { AnyValue, Attributes, Span, SpanStatus, Tracer } from '@opentelemetry/api'
import type { FastifyRequest } from 'fastify'
import type { IncomingMessage } from 'http'
import { ClientRequest } from 'http'

import type { RoleEnum } from '@/core/role/entity/role'
import type { UserEntity } from '@/core/user/entity/user'

import type { PickProperties } from '../types'
import { UUIDUtils } from '../uuid'
import { CORRELATION_ID_HEADER } from './context'

export { CORRELATION_ID_HEADER }

export type TracingType = {
  span: Span
  tracer: Tracer
  setStatus: (status: SpanStatus) => void
  addEvent: (name: string, metadata: { action: string } & Attributes) => void
  addAttribute: (key: string, value: AnyValue) => void
  withSpan: <T>(name: string, fn: (span: Span) => Promise<T> | T) => Promise<T>
  finish: () => void
}

export type UserRequest = PickProperties<UserEntity, 'email' | 'name' | 'id'> & { sid: string; roles: RoleEnum[] }

export interface ApiRequest {
  readonly body: unknown
  tracing: TracingType
  readonly user: UserRequest
  readonly params: { [key: string]: string }
  readonly query: { [key: string]: string }
  readonly headers: Headers & { authorization: string } & Partial<CorrelationIdField>
  readonly url: string
  readonly files: {
    buffer: Buffer
    encoding: string
    fieldname: string
    mimetype: string
    originalname: string
    size: number
  }[]
}

export type ApiTracingInput = PickProperties<ApiRequest, 'user' | 'tracing'>

export type AppRequestHeaders = FastifyRequest['headers'] & { authorization?: string } & Partial<CorrelationIdField>

export type AppFastifyRequest = FastifyRequest & {
  headers: AppRequestHeaders
}

declare module 'fastify' {
  interface FastifyRequest {
    tracing?: TracingType
    user?: UserRequest
    operation?: string
  }
}

const UUID_PATH_SEGMENT = /(^|\/)[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?=\/|$)/gi
const OBJECT_ID_PATH_SEGMENT = /(^|\/)[0-9a-f]{24}(?=\/|$)/gi
const NUMBER_PATH_SEGMENT = /(^|\/)\d+(?=\/|$)/g

export const generalizePath = (path: string): string => {
  if (!path) return '/'

  return path
    .replace(UUID_PATH_SEGMENT, '$1:uuid')
    .replace(OBJECT_ID_PATH_SEGMENT, '$1:objectid')
    .replace(NUMBER_PATH_SEGMENT, '$1:number')
}

/**
 * HTTP header names for request identity and the OpenTelemetry trace identifier.
 * Keep them lowercase because Node and Fastify normalize incoming header names.
 */
export const REQUEST_ID_HEADER = 'x-request-id'
export const TRACE_ID_HEADER = 'x-trace-id'

/**
 * Shared shape for objects that carry the `x-correlation-id` header.
 */
export type CorrelationIdField = {
  [CORRELATION_ID_HEADER]: string
}

export const readHeader = (
  request: IncomingMessage | ClientRequest | AppFastifyRequest,
  headerName: string
): string | undefined => {
  if (request instanceof ClientRequest) {
    const value = request.getHeader(headerName)
    return typeof value === 'string' ? value : undefined
  }

  const value = request.headers[headerName]
  return Array.isArray(value) ? value[0] : value
}

export const writeHeader = (
  request: IncomingMessage | ClientRequest | AppFastifyRequest,
  headerName: string,
  value: string
): void => {
  if (request instanceof ClientRequest) {
    request.setHeader(headerName, value)
    return
  }

  request.headers[headerName] = value
}

/**
 * Ensures the HTTP request has correlation and request IDs, generating UUIDv4
 * values only when those headers are absent. It does not create OpenTelemetry
 * trace or span IDs; those come from the instrumented request's span context.
 * Also synchronizes `request.id` with `x-request-id`.
 */
export const ensureTraceFields = (request: ApiNodeRequest): { correlationId: string; requestId: string } => {
  const correlationId = readHeader(request, CORRELATION_ID_HEADER) ?? UUIDUtils.v4()
  const requestId = readHeader(request, REQUEST_ID_HEADER) ?? UUIDUtils.v4()

  writeHeader(request, CORRELATION_ID_HEADER, correlationId)
  writeHeader(request, REQUEST_ID_HEADER, requestId)

  request.id = requestId

  return { correlationId, requestId }
}

export type ApiNodeRequest = (AppFastifyRequest | ClientRequest | IncomingMessage) & { id?: string }

export const ALLOWED_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'location',
  'www-authenticate',
  'allow',
  'vary',
  'retry-after',
  'x-ratelimit-*',
  'access-control-*'
]

export const ALLOWED_REQUEST_HEADERS = [
  'content-type',
  'content-length',
  'user-agent',
  'origin',
  CORRELATION_ID_HEADER,
  REQUEST_ID_HEADER,
  'access-control-request-*',
  `authorization`,
  `x-api-key`
]

export function filterHeaders(headers: Record<string, unknown>, allowed: string[]) {
  return Object.fromEntries(
    Object.entries(headers).filter(([key]) => {
      const name = key.toLowerCase()
      return allowed.some((rule) => (rule.endsWith('*') ? name.startsWith(rule.slice(0, -1)) : name === rule))
    })
  )
}
