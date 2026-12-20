import type { IncomingMessage, Server, ServerResponse } from 'http'
import http from 'http'
import type { AddressInfo } from 'net'
import { gzipSync } from 'zlib'

export class ScriptedHttpServer {
  readonly attempts: Attempt[] = []

  private queue: Reply[] = []
  private fallback: Reply = { status: 200, body: { ok: true } }
  private readonly timers = new Set<NodeJS.Timeout>()
  private server?: Server
  private address?: string

  get url(): string {
    if (!this.address) {
      throw new Error('HTTP server has not been started')
    }

    return this.address
  }

  get isRunning(): boolean {
    return this.server?.listening ?? false
  }

  async start(): Promise<void> {
    if (this.isRunning) {
      throw new Error('HTTP server is already running')
    }

    const server = http.createServer((req, res) => this.handle(req, res))

    this.server = server

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error) => {
          server.off('listening', onListening)
          reject(error)
        }

        const onListening = () => {
          server.off('error', onError)
          resolve()
        }

        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(0, '127.0.0.1')
      })

      const { port } = server.address() as AddressInfo
      this.address = `http://127.0.0.1:${port}`
    } catch (error) {
      this.server = undefined
      throw error
    }
  }

  reset(): void {
    this.attempts.length = 0
    this.queue = []
    this.fallback = { status: 200, body: { ok: true } }

    this.clearTimers()
  }

  replyWith(...replies: Reply[]): this {
    this.queue.push(...replies)
    return this
  }

  alwaysReply(reply: Reply): this {
    this.fallback = reply
    return this
  }

  async close(): Promise<void> {
    this.clearTimers()

    const server = this.server

    if (!server) return

    server.closeAllConnections()

    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error)
          return
        }

        resolve()
      })
    })

    this.server = undefined
    this.address = undefined
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const attempt: Attempt = {
      at: Date.now(),
      method: req.method,
      path: req.url,
      headers: req.headers,
      body: ''
    }

    this.attempts.push(attempt)

    const reply = this.queue.shift() ?? this.fallback

    if (reply.destroySocket) {
      req.socket.destroy()
      return
    }

    req.setEncoding('utf8')

    req.on('data', (chunk: string) => {
      attempt.body += chunk
    })

    const respond = () => {
      if (res.destroyed || res.writableEnded) return

      const status = reply.status ?? 200
      const payload = JSON.stringify(reply.body ?? { message: `status ${status}` })

      const headers: http.OutgoingHttpHeaders = {
        ...reply.headers,
        'content-type': 'application/json'
      }

      if (reply.gzip) {
        headers['content-encoding'] = 'gzip'
        res.writeHead(status, headers)
        res.end(gzipSync(payload))
        return
      }

      res.writeHead(status, headers)
      res.end(payload)
    }

    if (!reply.delayMs) {
      respond()
      return
    }

    const timer = setTimeout(() => {
      this.timers.delete(timer)
      respond()
    }, reply.delayMs)

    this.timers.add(timer)
  }

  private clearTimers(): void {
    for (const timer of this.timers) {
      clearTimeout(timer)
    }

    this.timers.clear()
  }
}

export type Attempt = {
  at: number
  method?: string
  path?: string
  headers: IncomingMessage['headers']
  body: string
}

export type Reply = {
  status?: number
  body?: unknown
  headers?: http.OutgoingHttpHeaders
  delayMs?: number
  gzip?: boolean
  destroySocket?: boolean
}
