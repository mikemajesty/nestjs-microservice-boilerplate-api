/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/axios.md
 */
import { AxiosError } from 'axios'
import { AxiosSafeCurl } from 'axios-safe-curl'

import { EnvEnum } from '@/infra/secrets'
import { SecretsService } from '@/infra/secrets/service'

import { ApiInternalServerException } from './exception'
import { DefaultErrorMessage } from './http-status'
import { ObjectUtils } from './object'
import type { PickProperties } from './types'

const RESPONSE_SIZE_EXCEEDED_REGEX = /maxContentLength size of -?\d+ exceeded/

const REQUEST_SIZE_EXCEEDED_REGEX = /Request body larger than maxBodyLength limit/

export type PayloadLimit = 'request' | 'response'

const SENSITIVE_CURL_DATA =
  SecretsService.Environment === EnvEnum.PRD || EnvEnum.TEST
    ? {
        body: ['password', 'cpf', 'authorization', 'token'],
        headers: ['authorization', 'proxy-authorization', 'cookie', 'x-api-key'],
        query: ['token', 'access_token', 'api_key']
      }
    : undefined

export class AxiosUtils {
  static interceptAxiosResponseError = (error: CustomAxiosError): void => {
    if (error.stack) {
      error.stack = error.stack.replace(
        /AxiosError.*node:internal\/process\/task_queues:\d+:\d+\).*axiosBetterStacktrace\.ts:\d+:\d+\)/g,
        ''
      )
    }

    const status = this.extractErrorStatus(error)

    const message = this.extractErrorMessage(error)

    Object.assign(error, {
      message,
      status,
      curl: AxiosSafeCurl.toCurl(error, SENSITIVE_CURL_DATA)
    })
  }

  // Axios reuses ERR_BAD_RESPONSE/ERR_BAD_REQUEST (also used for real 5xx/4xx) for size
  // limits, so the message is the only reliable discriminator.
  static getPayloadLimitExceeded = (error: { message: string; response?: unknown }): PayloadLimit | undefined => {
    if (error.response) return undefined

    if (RESPONSE_SIZE_EXCEEDED_REGEX.test(error.message)) return 'response'
    if (REQUEST_SIZE_EXCEEDED_REGEX.test(error.message)) return 'request'

    return undefined
  }

  // Public so `HttpResilienceService` can reuse the same fallback chain
  // (`response.data.code`, `response.data.error.code`, 100–599 validation).
  static extractErrorStatus(error: CustomAxiosError): number {
    const statusCandidates = [
      ObjectUtils.reach(error, (e) => e.response.status),
      ObjectUtils.reach(error, (e) => e.status),
      ObjectUtils.reach(error, (e) => e.response.data.code),
      ObjectUtils.reach(error, (e) => e.response.data.error.code),
      ApiInternalServerException.STATUS
    ]

    const status = statusCandidates
      .map((candidate) => Number(candidate))
      .find((candidate) => Number.isInteger(candidate) && candidate >= 100 && candidate <= 599)

    return status ?? ApiInternalServerException.STATUS
  }

  static extractErrorMessage(error: CustomAxiosError): string {
    const messageCandidates = [
      ObjectUtils.reach(error, (e) => e.response.data.description),
      ObjectUtils.reach(error, (e) => e.response.data.error.message),
      ObjectUtils.reach(error, (e) => e.response.data.message),
      ObjectUtils.reach(error, (e) => e.response.statusText),
      ObjectUtils.reach(error, (e) => e.message),
      DefaultErrorMessage[ApiInternalServerException.STATUS]
    ]

    return messageCandidates.find(Boolean) as string
  }

  // Never log the AxiosError itself: its toJSON includes `config`, with request headers
  // (the propagated `authorization`, cookies, API keys) and the body. `code` explains
  // network failures (ECONNRESET, ETIMEDOUT, ...) that have no HTTP status.
  // Public so `HttpResilienceService` shares the same redaction rule.
  static toLogCause = (error: AxiosError): PickProperties<AxiosError, 'name' | 'message' | 'code' | 'stack'> => ({
    name: error.name,
    message: error.message,
    code: error.code,
    stack: error.stack
  })

  // Parses a `Retry-After` header (RFC 9110): delay in seconds or an HTTP-date.
  static parseRetryAfterMs = (header: unknown): number | undefined => {
    if (typeof header !== 'string' || !header.trim()) return undefined

    if (/^\d+$/.test(header.trim())) return Number(header) * 1000

    const date = Date.parse(header)

    return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now())
  }
}

export class CustomAxiosError extends AxiosError<AdditionalAxiosErrorData> {
  data!: {
    message?: string
    code?: number | string
  }
  /** cURL of the failed request with sensitive data masked. Added by `interceptAxiosResponseError`. */
  curl?: string
}

type AdditionalAxiosErrorData = {
  description?: string
  error?: {
    message?: string
    code?: number | string
  }
  code?: number | string
  message?: string
  status?: number
}
