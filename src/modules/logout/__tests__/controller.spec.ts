import { IRoleRepository } from '@/core/role/repository/role'
import type { LoginOutput } from '@/core/user/use-cases/user-login'
import { ILoggerAdapter } from '@/infra/logger'
import { ISessionAdapter, SessionLibModule } from '@/libs/session'
import { ITokenAdapter, TokenService } from '@/libs/token'
import { LoginModule } from '@/modules/login/module'
import type { BaseException } from '@/utils/exception';
import { ApiForbiddenException, ApiUnauthorizedException } from '@/utils/exception'
import { Namespaces } from '@/utils/namespaces'
import { MockInfraUtils, TestUtils } from '@/utils/test'
import { type AuthTestApp,AuthTestContext } from '@/utils/test/e2e'

import { LogoutController } from '../controller'
import { LogoutModule } from '../module'

describe(LogoutController.name, () => {
  let context: AuthTestApp
  let roleRepository: IRoleRepository

  const auth = new AuthTestContext()

  beforeAll(async () => {
    await auth.start()

    context = await auth.createApp({
      imports: [LoginModule, LogoutModule, SessionLibModule],
      configure: (builder) =>
        builder
          .overrideProvider(ITokenAdapter)
          .useClass(TokenService)
          .overrideProvider(ILoggerAdapter)
          .useValue(MockInfraUtils.Logger()),
      excludeDefaultOverrides: [ISessionAdapter]
    })

    roleRepository = context.module.get(IRoleRepository)
  })

  beforeEach(async () => {
    await auth.up(context.module)
  })

  afterEach(async () => {
    await auth.down()
  })

  afterAll(async () => {
    await context.app.close()
    await auth.close()
  })

  describe('/POST /logout', () => {
    const login = async () => {
      const response = await context.request
        .public('post', '/login')
        .send({
          email: auth.fixtures.user.entity.email,
          password: 'admin'
        })
        .expect(200)

      return response.body as LoginOutput
    }

    const logout = (accessToken: string) =>
      context.request.authenticated(`post`, '/logout').set('Authorization', `Bearer ${accessToken}`)

    const refresh = (refreshToken: string) => context.request.public('post', '/refresh').send({ refreshToken })

    it('should logout successfully with valid user and permission', async () => {
      const tokens = await login()

      await logout(tokens.accessToken).expect(204)
    })

    it('should end the session: its access and refresh tokens stop working', async () => {
      const tokens = await login()

      await logout(tokens.accessToken).expect(204)

      await logout(tokens.accessToken).expect(ApiUnauthorizedException.STATUS)
      await refresh(tokens.refreshToken).expect(ApiUnauthorizedException.STATUS)
    })

    it('should allow logging in again right after logout', async () => {
      const first = await login()

      await logout(first.accessToken).expect(204)

      const second = await login()

      await logout(second.accessToken).expect(204)
    })

    it('should keep the other sessions of the same user', async () => {
      const laptop = await login()
      const phone = await login()

      await logout(laptop.accessToken).expect(204)

      await refresh(phone.refreshToken).expect(200)
    })

    it('should fail if not authenticated', async () => {
      const response = await context.request.public('post', '/logout')

      expect(response.status).toBe(ApiUnauthorizedException.STATUS)
      expect(response.body).toHaveProperty(TestUtils.nameOf<BaseException>('message'))
      expect(typeof response.body.message).toBe('string')
    })

    it('should fail if user lacks permission', async () => {
      const logoutPermission = auth.fixtures.permission.entity.find((permission) => permission.name === 'user:logout')

      expect(logoutPermission).toBeDefined()

      await auth.fixtures.permission.removeRole(logoutPermission!, auth.fixtures.role.entity, roleRepository)

      await auth.containers.redis.getCache().del(auth.fixtures.role.entity.map((role) => Namespaces.roleById(role.id)))

      const tokens = await login()
      const response = await logout(tokens.accessToken)

      expect(response.status).toBe(ApiForbiddenException.STATUS)
      expect(response.body).toHaveProperty(TestUtils.nameOf<BaseException>('message'))
    })
  })
})
