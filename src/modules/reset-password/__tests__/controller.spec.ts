/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import jwt from 'jsonwebtoken'
import request from 'supertest'

import { IResetPasswordRepository } from '@/core/reset-password/repository/reset-password'
import { ResetPasswordConfirmSchema } from '@/core/reset-password/use-cases/reset-password-confirm'
import { ResetPasswordSendEmailSchema } from '@/core/reset-password/use-cases/reset-password-send-email'
import { IUserRepository } from '@/core/user/repository/user'
import { ICacheAdapter } from '@/infra/cache'
import { ILoggerAdapter } from '@/infra/logger'
import { ISessionAdapter } from '@/libs/session'
import type { TokenSignOutput } from '@/libs/token'
import { ITokenAdapter } from '@/libs/token/adapter'
import { ApiBadRequestException, ApiNotFoundException, ApiUnauthorizedException } from '@/utils/exception'
import type { UserRequest } from '@/utils/request'
import { Schema } from '@/utils/schema'
import { MockInfraUtils } from '@/utils/test'
import {
  ResetPasswordFixture,
  TestEnd2EndUtils,
  TestPostgresContainer,
  TestRedisContainer,
  UserFixture
} from '@/utils/test/e2e'
import { TestUtils } from '@/utils/test/utils'

import { ResetPasswordController } from '../controller'
import { ResetPasswordModule } from '../module'

describe(ResetPasswordController.name, () => {
  let app: INestApplication
  let userRepository: IUserRepository
  let resetPasswordRepository: IResetPasswordRepository

  const userFixture = new UserFixture()
  const sessionAdapter = TestEnd2EndUtils.sessionMock()
  const resetPasswordFixture = new ResetPasswordFixture()
  const redisContainer = new TestRedisContainer()
  const postgresContainer = new TestPostgresContainer()

  beforeAll(async () => {
    await Promise.all([postgresContainer.start(), redisContainer.start()])

    const moduleRef = await Test.createTestingModule({
      imports: [
        ResetPasswordModule,
        TestEnd2EndUtils.getPostgresModule(postgresContainer, postgresContainer.getConfiguration())
      ]
    })
      .overrideProvider(ITokenAdapter)
      .useValue({
        sign: TestUtils.mockReturnValue<TokenSignOutput>({
          token: jwt.sign({ id: userFixture.entity.id }, process.env.JWT_SECRET as string, { expiresIn: '1h' })
        }),
        verify: TestUtils.mockResolvedValue<UserRequest>({
          name: userFixture.entity.name,
          email: userFixture.entity.email,
          id: userFixture.entity.id,
          sid: TestEnd2EndUtils.SESSION_ID
        })
      })
      .overrideProvider(ISessionAdapter)
      .useValue(sessionAdapter)
      .overrideProvider(ICacheAdapter)
      .useValue(redisContainer.getCache())
      .overrideProvider(ILoggerAdapter)
      .useValue(MockInfraUtils.Logger())
      .compile()

    app = await TestEnd2EndUtils.createApp(moduleRef)

    userRepository = moduleRef.get(IUserRepository)
    resetPasswordRepository = moduleRef.get(IResetPasswordRepository)

    await userFixture.up(userRepository)
  })

  afterEach(async () => {
    await resetPasswordFixture.down(resetPasswordRepository)
    await userFixture.down(userRepository)
  })

  afterAll(async () => {
    await resetPasswordFixture.down(resetPasswordRepository)
    await userFixture.down(userRepository)
    await postgresContainer.close()
    await redisContainer.close()
    await app.close()
  })

  it('/POST /reset-password/send-email should send email for valid user', async () => {
    const user = userFixture.entity
    const response = await request(app.getHttpServer())
      .post('/reset-password/send-email')
      .send({ email: user.email })
      .expect(201)
    expect(response.body).toEqual({})
  })

  it('/POST /reset-password/send-email should fail for non-existent user', async () => {
    const input = Schema.mock(ResetPasswordSendEmailSchema).generate()
    await request(app.getHttpServer())
      .post('/reset-password/send-email')
      .send(input)
      .expect(ApiNotFoundException.STATUS)
  })

  it('/PUT /reset-password/:token should fail with invalid token', async () => {
    await request(app.getHttpServer())
      .put('/reset-password/invalidtoken')
      .send({ password: '123456', confirmPassword: '123456' })
      .expect(ApiUnauthorizedException.STATUS)
  })

  it('/PUT /reset-password/:token should fail with different passwords', async () => {
    const input = Schema.mock(ResetPasswordConfirmSchema).generate()
    await request(app.getHttpServer())
      .put('/reset-password/faketoken')
      .send(input)
      .expect(ApiBadRequestException.STATUS)
  })
})
