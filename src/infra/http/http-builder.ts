import { HttpStatus } from '@nestjs/common'
import type { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios'

import { AxiosUtils } from '@/utils/axios'
import type { BaseException } from '@/utils/exception'
import {
  ApiBadGatewayException,
  ApiInternalServerException,
  ApiPayloadTooLargeException,
  ApiServiceUnavailableException,
  ApiTimeoutException,
  exceptionFromStatus
} from '@/utils/exception'
import { CLIENT_TIMEOUT_CODES, CONNECTION_REFUSED_CODE } from '@/utils/http-status'
import { ObjectUtils } from '@/utils/object'
import { TRACEID_HEADER } from '@/utils/request'
import { type RequestContext, RequestContextStore } from '@/utils/request/context'
import { Deadline, REQUEST_DEADLINE_HEADER, type RequestDeadline } from '@/utils/request/deadline'
import { TimeoutBudget } from '@/utils/request/timeout-budget'
import type { BaseZodType, InferSchema } from '@/utils/schema'

import type { IHttpBuilder } from './adapter'
import type { HttpData, HttpMethod, HttpRetryInput } from './types'

/** Sends one request. The default sends it straight through the Axios instance. */
export type HttpSend = (config: AxiosRequestConfig) => Promise<AxiosResponse>

export class HttpBuilder<Response = unknown> implements IHttpBuilder<Response> {
  private requestConfig: HttpBuilderRequestConfig

  constructor(
    private readonly axiosInstance: AxiosInstance,
    requestConfig?: HttpBuilderRequestConfig,
    private readonly send: HttpSend = (config) => axiosInstance(config)
  ) {
    if (requestConfig) {
      this.requestConfig = {
        ...requestConfig,
        headers: { ...requestConfig.headers },
        axiosConfig: { ...requestConfig.axiosConfig }
      }
      return
    }

    this.requestConfig = {
      method: 'GET',
      url: '',
      headers: {},
      axiosConfig: {},
      propagateAuth: false
    }
  }

  get<NextResponse = Response>(url: string, config?: AxiosRequestConfig): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.requestConfig, this.send)
    builder.requestConfig.method = 'GET'
    builder.requestConfig.url = url
    builder.requestConfig.data = undefined
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }
    builder.requestConfig.responseSchema = undefined

    return builder
  }

  post<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.requestConfig, this.send)
    builder.requestConfig.method = 'POST'
    builder.requestConfig.url = url
    builder.requestConfig.data = data
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }
    builder.requestConfig.responseSchema = undefined

    return builder
  }

  put<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.requestConfig, this.send)
    builder.requestConfig.method = 'PUT'
    builder.requestConfig.url = url
    builder.requestConfig.data = data
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }
    builder.requestConfig.responseSchema = undefined

    return builder
  }

  patch<NextResponse = Response, Request extends HttpData = HttpData>(
    url: string,
    data?: Request,
    config?: AxiosRequestConfig
  ): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.requestConfig, this.send)
    builder.requestConfig.method = 'PATCH'
    builder.requestConfig.url = url
    builder.requestConfig.data = data
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }
    builder.requestConfig.responseSchema = undefined

    return builder
  }

  delete<NextResponse = Response>(url: string, config?: AxiosRequestConfig): HttpBuilder<NextResponse> {
    const builder = new HttpBuilder<NextResponse>(this.axiosInstance, this.requestConfig, this.send)
    builder.requestConfig.method = 'DELETE'
    builder.requestConfig.url = url
    builder.requestConfig.data = undefined
    builder.requestConfig.axiosConfig = { ...builder.requestConfig.axiosConfig, ...config }
    builder.requestConfig.responseSchema = undefined

    return builder
  }

  headers(headers: Record<string, string>): this {
    this.requestConfig.headers = { ...this.requestConfig.headers, ...headers }
    return this
  }

  header(key: string, value: string): this {
    this.requestConfig.headers[`${key}`] = value
    return this
  }

  timeout(ms: number): this {
    if (!Number.isSafeInteger(ms) || ms <= 0) {
      throw new ApiInternalServerException({
        message: `timeout: expected a positive integer number of milliseconds, received ${ms}`,
        metadata: { code: `HTTP_INVALID_TIMEOUT` }
      })
    }
    this.requestConfig.axiosConfig.timeout = ms
    return this
  }

  maxResponseSize(bytes: number): this {
    this.requestConfig.axiosConfig.maxContentLength = toAxiosSizeLimit(bytes, 'maxResponseSize')
    return this
  }

  maxRequestSize(bytes: number): this {
    this.requestConfig.axiosConfig.maxBodyLength = toAxiosSizeLimit(bytes, 'maxRequestSize')
    return this
  }

  retry({ retries, retryStatusCodes, retryBudgetMs }: HttpRetryInput): this {
    if (!Number.isSafeInteger(retries) || retries < 0) {
      throw new ApiInternalServerException({
        message: `retry: expected a non-negative integer number of retries, received ${retries}`,
        metadata: { retries, retryStatusCodes, retryBudgetMs, code: `HTTP_RETRY_INVALID_RETRIES` }
      })
    }
    const retryConfig = {
      ...this.requestConfig.axiosConfig['axios-retry'],
      retries,
      optedIn: true
    }

    if (retryStatusCodes) retryConfig.status = retryStatusCodes
    if (retryBudgetMs !== undefined) retryConfig.retryBudgetMs = retryBudgetMs

    this.requestConfig.axiosConfig['axios-retry'] = retryConfig
    return this
  }

  propagateAuthorization(): this {
    this.requestConfig.propagateAuth = true
    return this
  }

  schema<Schema extends BaseZodType>(schema: Schema): HttpBuilder<InferSchema<Schema>> {
    const builder = new HttpBuilder<InferSchema<Schema>>(this.axiosInstance, this.requestConfig, this.send)
    builder.requestConfig.responseSchema = schema

    return builder
  }

  async execute(): Promise<Response> {
    const startTime = Date.now()
    const requestContext = RequestContextStore.getCurrent()
    const deadline = Deadline.getCurrent()

    const headers = {
      ...this.getPropagationHeaders(requestContext, deadline),
      ...this.requestConfig.headers
    }

    if (deadline) {
      for (const headerName of Object.keys(headers)) {
        if (headerName.toLowerCase() === REQUEST_DEADLINE_HEADER) {
          delete headers[headerName]
        }
      }

      headers[REQUEST_DEADLINE_HEADER] = String(deadline.expiresAt)
    }

    if (deadline?.hasExpired()) {
      throw new ApiTimeoutException({
        message: 'Request deadline exceeded before calling the dependency',
        metadata: {
          context: this.constructor.name,
          duration: Date.now() - startTime,
          url: this.requestConfig.url,
          method: this.requestConfig.method,
          code: `REQUEST_DEADLINE_EXPIRED`
        }
      })
    }

    let response: AxiosResponse

    try {
      response = await this.send({
        ...this.requestConfig.axiosConfig,
        timeout: this.resolveTimeoutMs(deadline),
        method: this.requestConfig.method,
        url: this.requestConfig.url,
        data: this.requestConfig.data,
        headers
      })
    } catch (error) {
      const duration = Date.now() - startTime
      throw this.convertToApiException(error as CustomAxiosError, duration)
    }

    return this.parseResponse(response.data, response.status, startTime)
  }

  private async parseResponse(data: unknown, status: number, startTime: number): Promise<Response> {
    const { responseSchema } = this.requestConfig

    if (!responseSchema) return data as Response

    const result = await responseSchema.safeParseAsync(data)

    if (result.success) return result.data as Response

    throw new ApiBadGatewayException({
      message: 'Dependency response does not match the expected schema',
      metadata: {
        context: this.constructor.name,
        duration: Date.now() - startTime,
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        status,
        upstreamIssues: result.error.issues,
        code: 'RESPONSE_SCHEMA_VALIDATOR_NOT_MATCH'
      }
    })
  }

  private resolveTimeoutMs(deadline: RequestDeadline | undefined): number {
    const configuredTimeout =
      this.requestConfig.axiosConfig.timeout ||
      this.axiosInstance.defaults.timeout ||
      TimeoutBudget.DEPENDENCY_TIMEOUT_MS

    return deadline ? deadline.getTimeoutMs(configuredTimeout) : configuredTimeout
  }

  private getStatusWithoutResponse(error: CustomAxiosError): number {
    if (CLIENT_TIMEOUT_CODES.includes(error.code as string)) return ApiTimeoutException.STATUS
    if (error.code === CONNECTION_REFUSED_CODE) return ApiServiceUnavailableException.STATUS

    const payloadLimit = AxiosUtils.getPayloadLimitExceeded(error)

    if (payloadLimit === 'request') return ApiPayloadTooLargeException.STATUS
    if (payloadLimit === 'response') return ApiBadGatewayException.STATUS

    return ApiInternalServerException.STATUS
  }

  private getPropagationHeaders(
    context: RequestContext | undefined,
    deadline: RequestDeadline | undefined
  ): Record<string, string> {
    const headers: Record<string, string> = {}

    if (context?.[TRACEID_HEADER]) {
      headers[TRACEID_HEADER] = context[TRACEID_HEADER]
    }

    if (deadline) {
      headers[REQUEST_DEADLINE_HEADER] = String(deadline.expiresAt)
    }

    if (this.requestConfig.propagateAuth && context?.authorization) {
      headers.authorization = context.authorization
    }

    return headers
  }

  private convertToApiException(error: CustomAxiosError, duration: number): BaseException {
    const upstreamStatus = ObjectUtils.reach(error, (e) => e.response.status, this.getStatusWithoutResponse(error))
    const message = ObjectUtils.reach(
      error,
      (e) => e.message ?? e.response.data.message,
      upstreamStatus === ApiTimeoutException.STATUS ? 'Dependency request timed out' : 'Dependency unavailable'
    )

    return exceptionFromStatus({
      status: UPSTREAM_STATUS_TRANSLATION[upstreamStatus] ?? upstreamStatus,
      message,
      metadata: {
        context: this.constructor.name,
        duration,
        url: this.requestConfig.url,
        method: this.requestConfig.method,
        upstreamStatus,
        cause: { ...error, config: undefined, response: undefined, request: undefined },
        code: error.code
      }
    })
  }
}

// Upstream statuses that would mislead our own client if forwarded as is.
// A dependency rate-limiting us means we are unavailable, not that our client is being limited.
const UPSTREAM_STATUS_TRANSLATION: Record<number, number> = {
  [HttpStatus.TOO_MANY_REQUESTS]: ApiServiceUnavailableException.STATUS
}

const toAxiosSizeLimit = (bytes: number, method: string): number => {
  if (bytes === Infinity || bytes === -1) return -1

  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw new ApiInternalServerException({
      message: `${method}: expected a positive integer number of bytes, Infinity or -1, received ${bytes}`,
      metadata: { code: `HTTP_INVALID_SIZE_LIMIT` }
    })
  }

  return bytes
}

type CustomAxiosError = {
  message: string
  code: string
  response: {
    status: number
    data: {
      message: string
    }
  }
}

type HttpBuilderRequestConfig = {
  method: HttpMethod
  url: string
  data?: HttpData
  headers: Record<string, string>
  axiosConfig: AxiosRequestConfig
  propagateAuth?: boolean
  responseSchema?: BaseZodType
}

declare module 'axios-retry' {
  interface IAxiosRetryConfig {
    status?: number[]
    retryBudgetMs?: number
  }
}
