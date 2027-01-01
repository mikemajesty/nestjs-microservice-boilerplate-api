/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import type { RoleEnum } from '@/core/role/entity/role'
import type { UserChangePasswordInput } from '@/core/user/use-cases/user-change-password'
import { type UserCreateOutput, UserCreateSchema } from '@/core/user/use-cases/user-create'
import type { UserGetByIdOutput } from '@/core/user/use-cases/user-get-by-id'
import type { UserListOutput } from '@/core/user/use-cases/user-list'
import { type UserUpdateOutput, UserUpdateSchema } from '@/core/user/use-cases/user-update'
import { ILoggerAdapter } from '@/infra/logger'
import { ISessionAdapter } from '@/libs/session'
import { ApiBadRequestException, ApiNotFoundException, ApiUnauthorizedException } from '@/utils/exception'
import type { UserRequest } from '@/utils/request'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'
import { type AuthTestApp, AuthTestContext, TestEnd2EndUtils } from '@/utils/test/e2e'

import { UserController } from '../controller'
import { UserModule } from '../module'

describe(UserController.name, () => {
  let context: AuthTestApp

  const auth = new AuthTestContext()

  const user = auth.fixtures.user.entity

  const sessionAdapter = TestEnd2EndUtils.sessionMock({
    email: user.email,
    id: user.id,
    name: user.name,
    roles: user.getRoleNames()
  })

  beforeAll(async () => {
    await auth.start()

    context = await auth.createApp({
      imports: [UserModule],
      configure: (builder) =>
        builder
          .overrideProvider(ISessionAdapter)
          .useValue(sessionAdapter)
          .overrideProvider(ILoggerAdapter)
          .useValue(MockUtils.Infra.Logger()),
      excludeDefaultOverrides: [ISessionAdapter]
    })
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

  it('/GET /v1/users with admin user returns response', async () => {
    const response = await context.request.authenticated('get', '/users').expect(200)

    return response
  })

  it('/GET /v1/users with admin user returns correct properties', async () => {
    const response = await context.request.authenticated('get', '/users').expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<UserListOutput>('docs'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserListOutput>('limit'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserListOutput>('page'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserListOutput>('total'))
    expect(response.body.docs).toHaveLength(1)
  })

  it('/GET /v1/users without token should fail', async () => {
    await context.request.public('get', '/users').expect(ApiUnauthorizedException.STATUS)
  })

  it('/GET /v1/users/me', async () => {
    const response = await context.request.authenticated('get', '/users/me').expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<UserRequest>('email'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserRequest>('id'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserRequest>('name'))
  })

  it('/GET /v1/users/:id', async () => {
    const response = await context.request.authenticated('get', `/users/${user.id}`).expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<UserGetByIdOutput>('id'), user.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserGetByIdOutput>('email'), user.email)
  })

  it('/GET /v1/users/:id not found', async () => {
    await context.request.authenticated('get', `/users/${MockUtils.UUID()}`).expect(ApiNotFoundException.STATUS)
  })

  it('/POST /v1/users', async () => {
    const input = Schema.mock(UserCreateSchema).generate({
      overrides: {
        roles: user.roles.map((role) => role.name) as RoleEnum[]
      }
    })

    const response = await context.request.authenticated('post', '/users').send(input).expect(201)

    expect(response.body).toHaveProperty(TestUtils.nameOf<UserCreateOutput>('id'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserCreateOutput>('created'), true)
  })

  it('/POST /v1/users with an ended session (logout) should return 401', async () => {
    sessionAdapter.isActive.mockResolvedValueOnce(false)

    await context.request.authenticated('post', '/users').send({}).expect(ApiUnauthorizedException.STATUS)

    TestUtils.expectToHaveBeenCalledWith(sessionAdapter.isActive, {
      userId: user.id,
      sessionId: TestEnd2EndUtils.SESSION_ID
    })
  })

  it('/POST /v1/users with missing fields', async () => {
    await context.request.authenticated('post', '/users').send().expect(ApiBadRequestException.STATUS)
  })

  it('/PUT /v1/users/:id', async () => {
    const input = Schema.mock(UserUpdateSchema).generate()

    const response = await context.request.authenticated('put', `/users/${user.id}`).send(input).expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<UserUpdateOutput>('id'), user.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserUpdateOutput>('name'), input.name)
  })

  it('/PUT /v1/users/:id not found', async () => {
    await context.request
      .authenticated('put', `/users/${MockUtils.UUID()}`)
      .send({ name: 'Updated Name' })
      .expect(ApiNotFoundException.STATUS)
  })

  it('/PUT /v1/users/change-password/:id', async () => {
    await context.request
      .authenticated('put', `/users/change-password/${user.id}`)
      .send({
        password: 'admin',
        newPassword: '654321',
        confirmPassword: '654321'
      } as UserChangePasswordInput)
      .expect(200)
  })

  it('/PUT /v1/users/change-password/:id with wrong password', async () => {
    await context.request
      .authenticated('put', `/users/change-password/${user.id}`)
      .send({ password: '123456', newPassword: '654321', confirmPassword: 'wrong' })
      .expect(ApiBadRequestException.STATUS)
  })

  it('/PUT /v1/users/change-password/:id with wrong confirm', async () => {
    await context.request
      .authenticated('put', `/users/change-password/${user.id}`)
      .send({ password: 'admin', newPassword: '654321', confirmPassword: 'wrong' })
      .expect(ApiBadRequestException.STATUS)
  })

  it('/DELETE /v1/users/:id', async () => {
    await context.request.authenticated('delete', `/users/${user.id}`).expect(200)
  })

  it('/DELETE /v1/users/:id not found', async () => {
    await context.request.authenticated('delete', `/users/${MockUtils.UUID()}`).expect(ApiNotFoundException.STATUS)
  })
})
