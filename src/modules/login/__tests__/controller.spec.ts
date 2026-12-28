/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import jwt from 'jsonwebtoken'

import type { LoginOutput } from '@/core/user/use-cases/user-login'
import type { RefreshTokenInput, RefreshTokenOutput } from '@/core/user/use-cases/user-refresh-token'
import { IHttpAdapter } from '@/infra/http'
import { ILoggerAdapter } from '@/infra/logger'
import { SecretsService } from '@/infra/secrets/service'
import { ISessionAdapter, SessionLibModule } from '@/libs/session'
import { ITokenAdapter, TokenService } from '@/libs/token'
import type { BaseException } from '@/utils/exception'
import { ApiBadRequestException, ApiServiceUnavailableException, ApiUnauthorizedException } from '@/utils/exception'
import { ObjectUtils } from '@/utils/object'
import { MockInfraUtils, TestUtils } from '@/utils/test'
import type { AuthTestApp} from '@/utils/test/e2e';
import { AuthTestContext } from '@/utils/test/e2e'
import { ScriptedHttpServer } from '@/utils/test/server'

import { LoginController } from '../controller'
import { LoginModule } from '../module'

describe(LoginController.name, () => {
  let context: AuthTestApp

  const auth = new AuthTestContext()
  let http: IHttpAdapter
  let logger: ILoggerAdapter

  let { user } = auth.getAuthenticatedUser()

  const circuitBreakerServer = new ScriptedHttpServer()

  beforeAll(async () => {
    await Promise.all([auth.start(), circuitBreakerServer.start()])

    logger = MockInfraUtils.Logger()
    context = await auth.createApp({
      imports: [LoginModule, SessionLibModule],
      configure: (builder) =>
        builder
          .overrideProvider(ITokenAdapter)
          .useClass(TokenService)
          .overrideProvider(ILoggerAdapter)
          .useValue(logger),
      excludeDefaultOverrides: [ISessionAdapter]
    })

    http = context.module.get(IHttpAdapter)
  })

  beforeEach(async () => {
    user.set(`roles`, [auth.fixtures.role.entity[0]])
    await auth.up(context.module)
  })

  afterEach(async () => {
    await auth.down()
  })

  afterAll(async () => {
    await circuitBreakerServer.close()
    await context.app.close()
    await auth.close()
  })

  describe('Google OAuth circuit breaker logging', () => {
    test('should log when the Google OAuth breaker opens and closes', async () => {
      TestUtils.clearMocks()
      circuitBreakerServer.replyWith({ status: 503 }).alwaysReply({ status: 200, body: { ok: true } })
      const options = { name: 'google-oauth', minimumCalls: 1, failureRateThreshold: 100, openDuration: 50 }

      const hasLog = (method: 'warn' | 'info', message: string) =>
        TestUtils.getMockCalls(logger, method)
          .all()
          .some(([entry]) => entry?.message === message)

      const waitForLog = async (method: 'warn' | 'info', message: string) => {
        const expiresAt = Date.now() + 2_000

        while (!hasLog(method, message) && Date.now() < expiresAt) {
          await new Promise((resolve) => setTimeout(resolve, 5))
        }

        if (!hasLog(method, message)) throw TestUtils.thirdPartyError(`Timed out waiting for ${message}`)
      }

      await expect(
        http.request().get(circuitBreakerServer.url).circuitBreaker(options).execute()
      ).rejects.toBeInstanceOf(ApiServiceUnavailableException)
      await waitForLog('warn', 'Google OAuth circuit breaker opened')

      await new Promise((resolve) => setTimeout(resolve, 75))
      await expect(http.request().get(circuitBreakerServer.url).circuitBreaker(options).execute()).resolves.toEqual({
        ok: true
      })
      await waitForLog('info', 'Google OAuth circuit breaker closed')

      TestUtils.expectToHaveBeenCalledWith(logger.warn, {
        message: 'Google OAuth circuit breaker opened',
        metadata: { name: 'google-oauth', from: 'closed', to: 'open' }
      })

      TestUtils.expectToHaveBeenCalledWith(logger.info, {
        message: 'Google OAuth circuit breaker closed',
        metadata: { name: 'google-oauth', from: 'half-open', to: 'closed' }
      })
      expect(circuitBreakerServer.attempts).toHaveLength(2)
    })
  })

  describe('/POST /login', () => {
    it('should login successfully with valid user and password', async () => {
      const res = await context.request.public(`post`, '/login').send({ email: user.email, password: 'admin' })
      expect(res.status).toBe(200)
      expect(res.body).toHaveProperty(TestUtils.nameOf<LoginOutput>('accessToken'))
      expect(typeof res.body.accessToken).toBe('string')
    })

    it('should fail with invalid password', async () => {
      const res = await context.request.public(`post`, '/login').send({ email: user.email, password: 'wrongpass' })
      expect(res.status).toBe(ApiUnauthorizedException.STATUS)
      expect(res.body).toHaveProperty(TestUtils.nameOf<BaseException>('message'))
    })

    it('should fail with non-existent user', async () => {
      const res = await context.request
        .public(`post`, '/login')
        .send({ email: 'notfound@example.com', password: 'admin' })
      expect(res.status).toBe(ApiUnauthorizedException.STATUS)
      expect(res.body).toHaveProperty(TestUtils.nameOf<BaseException>('message'))
    })

    it('should answer unknown email and wrong password with the same error', async () => {
      const unknown = await context.request
        .public(`post`, '/login')
        .send({ email: 'notfound@example.com', password: 'admin' })
      const wrongPassword = await context.request
        .public(`post`, '/login')
        .send({ email: user.email, password: 'wrongpass' })

      expect(unknown.status).toBe(wrongPassword.status)
      expect(unknown.body.message).toEqual(wrongPassword.body.message)
    })
  })

  describe('/POST /refresh', () => {
    const login = async () => {
      const res = await context.request
        .public(`post`, '/login')
        .send({ email: user.email, password: 'admin' })
        .expect(200)
      if (ObjectUtils.isEmpty(res.body)) {
        throw new ApiBadRequestException({ message: `login: ${user.email} with empty response` })
      }
      return res.body as LoginOutput
    }
    const refresh = (refreshToken: string) =>
      context.request.public(`post`, '/refresh').send({ refreshToken } as RefreshTokenInput)

    it('should refresh tokens for a user with roles', async () => {
      const tokens = await login()

      const response = await refresh(tokens.refreshToken).expect(200)

      expect(response.body).toHaveProperty(TestUtils.nameOf<RefreshTokenOutput>('accessToken'))
      expect(response.body).toHaveProperty(TestUtils.nameOf<RefreshTokenOutput>('refreshToken'))
    })

    it('should issue a refresh token that outlives the access token', async () => {
      const tokens = await login()
      const lifetime = (token: string) => {
        const { exp, iat } = jwt.decode(token) as { exp: number; iat: number }
        return exp - iat
      }

      expect(lifetime(tokens.refreshToken)).toBe(Number(SecretsService.Token.REFRESH_TOKEN_EXPIRATION))
      expect(lifetime(tokens.accessToken)).toBe(Number(SecretsService.Token.TOKEN_EXPIRATION))
    })

    it('should reject a refresh token that was already used (rotation)', async () => {
      const tokens = await login()
      await refresh(tokens.refreshToken).expect(200)

      await refresh(tokens.refreshToken).expect(ApiUnauthorizedException.STATUS)
    })

    it('should revoke the whole session when an old refresh token is reused', async () => {
      const tokens = await login()
      const rotated = (await refresh(tokens.refreshToken).expect(200)).body as RefreshTokenOutput

      await refresh(tokens.refreshToken).expect(ApiUnauthorizedException.STATUS)

      await refresh(rotated.refreshToken).expect(ApiUnauthorizedException.STATUS)
    })

    it('should keep other sessions working when one is revoked', async () => {
      const first = await login()
      const second = await login()

      await refresh(first.refreshToken).expect(200)
      await refresh(first.refreshToken).expect(ApiUnauthorizedException.STATUS)

      await refresh(second.refreshToken).expect(200)
    })

    it('should reject an access token used as refresh token', async () => {
      const tokens = await login()

      await refresh(tokens.accessToken).expect(ApiUnauthorizedException.STATUS)
    })
  })
})
