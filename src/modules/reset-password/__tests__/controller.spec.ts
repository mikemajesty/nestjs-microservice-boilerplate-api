/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import jwt from 'jsonwebtoken'

import { IResetPasswordRepository } from '@/core/reset-password/repository/reset-password'
import { ResetPasswordConfirmSchema } from '@/core/reset-password/use-cases/reset-password-confirm'
import { ResetPasswordSendEmailSchema } from '@/core/reset-password/use-cases/reset-password-send-email'
import type { TokenSignOutput } from '@/libs/token'
import { ITokenAdapter } from '@/libs/token/adapter'
import { ApiBadRequestException, ApiNotFoundException, ApiUnauthorizedException } from '@/utils/exception'
import type { UserRequest } from '@/utils/request'
import { Schema } from '@/utils/schema'
import { TestUtils } from '@/utils/test'
import { type AuthTestApp,AuthTestContext, ResetPasswordFixture, TestEnd2EndUtils } from '@/utils/test/e2e'

import { ResetPasswordController } from '../controller'
import { ResetPasswordModule } from '../module'

describe(ResetPasswordController.name, () => {
  let context: AuthTestApp
  let resetPasswordRepository: IResetPasswordRepository

  const auth = new AuthTestContext()
  const resetPasswordFixture = new ResetPasswordFixture()

  beforeAll(async () => {
    await auth.start()

    context = await auth.createApp({
      imports: [ResetPasswordModule],
      configure: (builder) =>
        builder.overrideProvider(ITokenAdapter).useValue({
          sign: TestUtils.mockReturnValue<TokenSignOutput>({
            token: jwt.sign({ id: auth.fixtures.user.entity.id }, process.env.JWT_SECRET as string, {
              expiresIn: '1h'
            })
          }),
          verify: TestUtils.mockResolvedValue<UserRequest>({
            name: auth.fixtures.user.entity.name,
            email: auth.fixtures.user.entity.email,
            id: auth.fixtures.user.entity.id,
            sid: TestEnd2EndUtils.SESSION_ID
          })
        }),
      excludeDefaultOverrides: [ITokenAdapter]
    })

    resetPasswordRepository = context.module.get(IResetPasswordRepository)
  })

  beforeEach(async () => {
    await auth.up(context.module)
  })

  afterEach(async () => {
    await resetPasswordFixture.down(resetPasswordRepository)
    await auth.down()
  })

  afterAll(async () => {
    await context.app.close()
    await auth.close()
  })

  it('/POST /reset-password/send-email should send email for valid user', async () => {
    const user = auth.fixtures.user.entity

    const response = await context.request
      .public('post', '/reset-password/send-email')
      .send({ email: user.email })
      .expect(201)

    expect(response.body).toEqual({})
  })

  it('/POST /reset-password/send-email should fail for non-existent user', async () => {
    const input = Schema.mock(ResetPasswordSendEmailSchema).generate()

    await context.request.public('post', '/reset-password/send-email').send(input).expect(ApiNotFoundException.STATUS)
  })

  it('/PUT /reset-password/:token should fail with invalid token', async () => {
    await context.request
      .public('put', '/reset-password/invalidtoken')
      .send({ password: '123456', confirmPassword: '123456' })
      .expect(ApiUnauthorizedException.STATUS)
  })

  it('/PUT /reset-password/:token should fail with different passwords', async () => {
    const input = Schema.mock(ResetPasswordConfirmSchema).generate()

    await context.request.public('put', '/reset-password/faketoken').send(input).expect(ApiBadRequestException.STATUS)
  })
})
