/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/controller.md
 */
import { Controller, Get, HttpCode, OnModuleDestroy, OnModuleInit, Post, Req, Res, Version } from '@nestjs/common'
import { FastifyReply, FastifyRequest } from 'fastify'
import type { Subscription } from 'rxjs'

import { IUserRepository } from '@/core/user/repository/user'
import { LoginInput, LoginOutput } from '@/core/user/use-cases/user-login'
import { RefreshTokenInput, RefreshTokenOutput } from '@/core/user/use-cases/user-refresh-token'
import { ICircuitBreakerHttpEvents, IHttpAdapter } from '@/infra/http'
import { ILoggerAdapter } from '@/infra/logger'
import { ISecretsAdapter } from '@/infra/secrets'
import { ISessionAdapter } from '@/libs/session'
import { Public } from '@/utils/decorators'
import { ApiRequest } from '@/utils/request'

import { ILogin, IRefreshToken } from './interfaces'

const GOOGLE_OAUTH_BREAKER_NAMES = new Set(['google-oauth-userinfo', 'google-oauth'])
@Controller()
@Public()
export class LoginController implements OnModuleInit, OnModuleDestroy {
  private circuitBreakerEventsSubscription?: Subscription

  constructor(
    private readonly loginUsecase: ILogin,
    private readonly refreshTokenUsecase: IRefreshToken,
    private readonly secret: ISecretsAdapter,
    private readonly http: IHttpAdapter,
    private readonly userRepository: IUserRepository,
    private readonly session: ISessionAdapter,
    private readonly circuitBreakerEvents: ICircuitBreakerHttpEvents,
    private readonly logger: ILoggerAdapter
  ) {}

  onModuleInit(): void {
    this.circuitBreakerEventsSubscription = this.circuitBreakerEvents.events$.subscribe((event) => {
      if (!GOOGLE_OAUTH_BREAKER_NAMES.has(event.name)) return

      if (event.type === 'circuit-open') {
        this.logger.warn({
          message: 'Google OAuth circuit breaker opened',
          metadata: { name: event.name, from: event.from, to: event.to }
        })
      }

      if (event.type === 'circuit-closed') {
        this.logger.info({
          message: 'Google OAuth circuit breaker closed',
          metadata: { name: event.name, from: event.from, to: event.to }
        })
      }
    })
  }

  onModuleDestroy(): void {
    this.circuitBreakerEventsSubscription?.unsubscribe()
  }

  @Post('login')
  @Version('1')
  @HttpCode(200)
  async login(@Req() { body }: ApiRequest): Promise<LoginOutput> {
    return this.loginUsecase.execute(body as LoginInput)
  }

  @Post('refresh')
  @Version('1')
  @HttpCode(200)
  async refresh(@Req() { body }: ApiRequest): Promise<RefreshTokenOutput> {
    return this.refreshTokenUsecase.execute(body as RefreshTokenInput)
  }

  @Get('login/google')
  @Version('1')
  loginGoogle(@Res() reply: FastifyReply): void {
    const url = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${this.secret.AUTH.GOOGLE.CLIENT_ID}&redirect_uri=${this.secret.AUTH.GOOGLE.REDIRECT_URL}&response_type=code&scope=profile email`
    reply.redirect(url)
  }

  @Get('login/google/callback')
  @Version('1')
  async loginGoogleCallback(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const { code } = request.query as { code?: string }

    if (!code) {
      reply.code(400).send({ error: 'Code is required' })
      return
    }

    const tokenResponse = await this.getToken(code)

    const { access_token } = tokenResponse

    const profile = await this.getUser(access_token)

    if (!profile.verified_email) {
      reply.code(403).send({ error: 'Google email is not verified' })
      return
    }

    const user = await this.userRepository.findOne({ email: profile.email })

    if (!user) {
      reply.code(404).send({ error: `User: ${profile.email} not found` })
      return
    }

    const { accessToken, refreshToken } = await this.session.start(this.session.toSessionUser(user))

    const fragment = new URLSearchParams({ accessToken, refreshToken })
    reply.redirect(`/home#${fragment}`)
  }

  private async getUser(accessToken: string) {
    return await this.http
      .request()
      .get<GoogleProfile>('https://www.googleapis.com/oauth2/v1/userinfo')
      .headers({ Authorization: `Bearer ${accessToken}` })
      .circuitBreaker({ name: 'google-oauth-userinfo' })
      .execute()
  }

  private async getToken(code: string | undefined) {
    return await this.http
      .request()
      .post<GoogleTokenResponse>('https://oauth2.googleapis.com/token', {
        client_id: this.secret.AUTH.GOOGLE.CLIENT_ID,
        client_secret: this.secret.AUTH.GOOGLE.CLIENT_SECRET,
        code,
        redirect_uri: this.secret.AUTH.GOOGLE.REDIRECT_URL,
        grant_type: 'authorization_code'
      })
      .circuitBreaker({ name: 'google-oauth' })
      .retry({ retries: 3 })
      .execute()
  }
}

type GoogleTokenResponse = {
  access_token: string
}

type GoogleProfile = {
  name: string
  email: string
  verified_email: boolean
}
