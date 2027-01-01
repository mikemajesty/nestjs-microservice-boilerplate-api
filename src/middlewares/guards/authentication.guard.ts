/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/middlewares/authentication.guard.md
 */
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

import { ISessionAdapter } from '@/libs/session'
import { ITokenAdapter } from '@/libs/token'
import { PUBLIC_GUARD, WithErrorOperation } from '@/utils/decorators'
import { ApiUnauthorizedException, BaseException } from '@/utils/exception'
import { AppFastifyRequest, UserRequest } from '@/utils/request'
import { PickProperties } from '@/utils/types'

import { finishTracingWithError } from './utils'

export type AuthenticationGuardArgs = {
  readonly reflector: Reflector
  readonly tokenService: ITokenAdapter
  readonly session: ISessionAdapter
}

@Injectable()
@WithErrorOperation()
export class AuthenticationGuard implements CanActivate {
  private readonly args: AuthenticationGuardArgs

  constructor(args: AuthenticationGuardArgs) {
    this.args = args
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AppFastifyRequest>()

    const tokenHeader = request.headers.authorization

    if (!tokenHeader) {
      return this.allowAnonymous(context, request)
    }

    await this.authenticate(request, tokenHeader)

    return true
  }

  private allowAnonymous(context: ExecutionContext, request: AppFastifyRequest): boolean {
    const isPublic = this.args.reflector.getAllAndOverride<boolean>(PUBLIC_GUARD, [
      context.getHandler(),
      context.getClass()
    ])

    if (!isPublic) {
      this.reject({ request, message: 'no token provided', code: 'AUTH_TOKEN_MISSING', operation: `allowAnonymous` })
    }

    return true
  }

  private async authenticate(request: AppFastifyRequest, tokenHeader: string): Promise<void> {
    const token = this.extractBearerToken(request, tokenHeader)

    const user = await this.verifyToken(request, token)

    await this.ensureActiveSession(request, user)

    request.user = user
  }

  private extractBearerToken(request: AppFastifyRequest, tokenHeader: string): string {
    const [scheme, token] = tokenHeader.trim().split(/\s+/)

    if (scheme !== 'Bearer' || !token) {
      this.reject({
        request,
        message: 'malformed authorization header',
        code: 'AUTH_HEADER_MALFORMED',
        operation: `extractBearerToken`
      })
    }

    return token
  }

  private async verifyToken(request: AppFastifyRequest, token: string): Promise<UserRequest> {
    try {
      return await this.args.tokenService.verify<UserRequest>({ token })
    } catch {
      this.reject({ request, message: 'invalid token', code: 'AUTH_TOKEN_INVALID', operation: `verifyToken` })
    }
  }

  private async ensureActiveSession(request: AppFastifyRequest, user: UserRequest): Promise<void> {
    if (!user.sid) {
      this.reject({ request, message: 'invalid token', code: 'AUTH_TOKEN_INVALID', operation: `ensureActiveSession` })
    }

    const active = await this.isSessionActive(request, user)

    if (!active) {
      this.reject({
        request,
        message: 'session is no longer active',
        code: 'AUTH_SESSION_INACTIVE',
        operation: `ensureActiveSession`
      })
    }
  }

  private async isSessionActive(request: AppFastifyRequest, user: UserRequest): Promise<boolean> {
    try {
      return await this.args.session.isActive({ userId: user.id, sessionId: user.sid })
    } catch {
      this.reject({
        request,
        message: 'unable to verify session',
        code: 'AUTH_SESSION_UNVERIFIABLE',
        operation: `isSessionActive`
      })
    }
  }

  private reject({ request, message, code, operation }: AuthenticationGuardRejectInput): never {
    finishTracingWithError(request, ApiUnauthorizedException.STATUS, message)
    throw new ApiUnauthorizedException({
      message,
      metadata: { operation: this.constructor.name.concat(`.`).concat(operation), code }
    })
  }
}

type AuthenticationGuardRejectInput = {
  request: AppFastifyRequest
} & PickProperties<BaseException, `operation` | `message` | `code`>
