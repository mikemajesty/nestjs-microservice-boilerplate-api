import { SpanStatusCode, trace } from '@opentelemetry/api'

import type { AppFastifyRequest, UserRequest } from '@/utils/request'
import { CORRELATION_ID_HEADER, generalizePath } from '@/utils/request'

import { name, version } from '../../../package.json'

export const finishTracingWithError = (
  request: FastifyRequest | AppFastifyRequest,
  status: number,
  message: string
) => {
  if (request?.tracing) {
    request.tracing.addAttribute('http.status_code', status)
    request.tracing.addAttribute('error.message', message)
    request.tracing.setStatus({ message, code: SpanStatusCode.ERROR })
    request.tracing.finish()
    return
  }

  const span = trace.getTracer(name, version).startSpan(generalizePath(request.url?.split('?')[0] || '/'))

  span.setAttribute('http.status_code', status)
  if (request.headers[CORRELATION_ID_HEADER]) {
    span.setAttribute(CORRELATION_ID_HEADER, request.headers[CORRELATION_ID_HEADER])
  }
  span.setAttribute('error.message', message)
  span.setStatus({ message, code: SpanStatusCode.ERROR })
  span.end()
}

export type FastifyRequest = AppFastifyRequest & {
  user: UserRequest
}
