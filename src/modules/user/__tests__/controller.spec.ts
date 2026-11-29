/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { Redis } from 'ioredis'
import request from 'supertest'

import { IPermissionRepository } from '@/core/permission/repository/permission'
import type { RoleEnum } from '@/core/role/entity/role'
import { IRoleRepository } from '@/core/role/repository/role'
import { IUserRepository } from '@/core/user/repository/user'
import type { UserChangePasswordInput } from '@/core/user/use-cases/user-change-password'
import type { UserCreateInput, UserCreateOutput } from '@/core/user/use-cases/user-create'
import type { UserGetByIdOutput } from '@/core/user/use-cases/user-get-by-id'
import type { UserListOutput } from '@/core/user/use-cases/user-list'
import type { UserUpdateInput, UserUpdateOutput } from '@/core/user/use-cases/user-update'
import { ICacheAdapter } from '@/infra/cache'
import { ILoggerAdapter } from '@/infra/logger'
import { ISessionAdapter } from '@/libs/session'
import { ITokenAdapter } from '@/libs/token/adapter'
import { GuardsModule } from '@/middlewares/guards/module'
import { ApiBadRequestException, ApiNotFoundException, ApiUnauthorizedException } from '@/utils/exception'
import { Namespaces } from '@/utils/namespaces'
import type { UserRequest } from '@/utils/request'
import { MockInfraUtils, MockUtils, TestUtils } from '@/utils/test'
import {
  FixtureUtils,
  PermissionFixture,
  RoleFixture,
  TestEnd2EndUtils,
  TestPostgresContainer,
  TestRedisContainer,
  UserFixture
} from '@/utils/test/e2e'

import { UserController } from '../controller'
import { UserModule } from '../module'

describe(UserController.name, () => {
  let app: INestApplication
  let redisService: ICacheAdapter<Redis>
  let userRepository: IUserRepository
  let permissionRepository: IPermissionRepository
  let roleRepository: IRoleRepository

  const redisContainer = new TestRedisContainer()
  const postgresContainer = new TestPostgresContainer()
  const userFixture = new UserFixture()
  const sessionAdapter = TestEnd2EndUtils.sessionMock()
  const permissionFixture = new PermissionFixture()
  const roleFixture = new RoleFixture()

  beforeAll(async () => {
    await postgresContainer.start()
    const postgresConfig = postgresContainer.getConfiguration()

    await redisContainer.start()

    redisService = redisContainer.getCache()

    const moduleRef = await Test.createTestingModule({
      imports: [UserModule, GuardsModule, TestEnd2EndUtils.getPostgresModule(postgresContainer, postgresConfig)]
    })
      .overrideProvider(ITokenAdapter)
      .useValue({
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
      .useValue(redisService)
      .overrideProvider(ILoggerAdapter)
      .useValue(MockInfraUtils.Logger())
      .compile()

    app = await TestEnd2EndUtils.createApp(moduleRef)

    userRepository = moduleRef.get(IUserRepository)
    permissionRepository = moduleRef.get(IPermissionRepository)
    roleRepository = moduleRef.get(IRoleRepository)

    await userFixture.down(userRepository)
    await permissionFixture.down(permissionRepository)
    await roleFixture.down(roleRepository)

    FixtureUtils.addBaseSeeds(permissionFixture, roleFixture, userFixture)
  })

  afterEach(async () => {
    await userFixture.down(userRepository)
    await permissionFixture.down(permissionRepository)
    await roleFixture.down(roleRepository)
    await redisService.del(Namespaces.userById(userFixture.entity.id))
  })

  beforeEach(async () => {
    await permissionFixture.up(permissionRepository)
    await roleFixture.up(roleRepository)
    await userFixture.up(userRepository)
  })

  afterAll(async () => {
    await userFixture.down(userRepository)
    await permissionFixture.down(permissionRepository)
    await roleFixture.down(roleRepository)
    await redisService.client.flushall()
    await postgresContainer.close()
    await redisContainer.close()
    await app.close()
  })

  it(`/GET /v1/users with admin user returns response`, async () => {
    const response = await request(app.getHttpServer())
      .get('/users')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    return response
  })

  it(`/GET /v1/users with admin user returns correct properties`, async () => {
    const response = await request(app.getHttpServer())
      .get('/users')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserListOutput>('docs'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserListOutput>('limit'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserListOutput>('page'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserListOutput>('total'))
    expect(response.body.docs).toHaveLength(1)
  })

  it(`/GET /v1/users without token should fail`, async () => {
    await request(app.getHttpServer()).get('/users').expect(ApiUnauthorizedException.STATUS)
  })

  it(`/GET /v1/users/me`, async () => {
    const response = await request(app.getHttpServer())
      .get('/users/me')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserRequest>('email'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserRequest>('id'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserRequest>('name'))
  })

  it(`/GET /v1/users/:id`, async () => {
    const user = userFixture.entity
    const response = await request(app.getHttpServer())
      .get(`/users/${user.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserGetByIdOutput>('id'), user.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserGetByIdOutput>('email'), user.email)
  })

  it(`/GET /v1/users/:id not found`, async () => {
    await request(app.getHttpServer())
      .get(`/users/${MockUtils.UUID()}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(ApiNotFoundException.STATUS)
  })

  it(`/POST /v1/users`, async () => {
    const user: UserCreateInput = {
      name: MockUtils.faker.person.fullName(),
      email: MockUtils.faker.internet.email(),
      password: MockUtils.faker.internet.password(),
      roles: userFixture.entity.roles.map((r) => r.name) as RoleEnum[]
    }

    const response = await request(app.getHttpServer())
      .post('/users')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send(user)
      .expect(201)
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserCreateOutput>('id'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserCreateOutput>('created'), true)
  })

  it(`/POST /v1/users with an ended session (logout) should return 401`, async () => {
    sessionAdapter.isActive.mockResolvedValueOnce(false)

    await request(app.getHttpServer())
      .post('/users')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send({})
      .expect(ApiUnauthorizedException.STATUS)
    expect(sessionAdapter.isActive).toHaveBeenCalledWith({
      userId: userFixture.entity.id,
      sessionId: TestEnd2EndUtils.SESSION_ID
    })
  })

  it(`/POST /v1/users with missing fields`, async () => {
    await request(app.getHttpServer())
      .post('/users')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send()
      .expect(ApiBadRequestException.STATUS)
  })

  it(`/PUT /v1/users/:id`, async () => {
    const body = { name: 'Updated Name' } as UserUpdateInput
    const user = userFixture.entity
    const response = await request(app.getHttpServer())
      .put(`/users/${user.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send(body)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserUpdateOutput>('id'), user.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<UserUpdateOutput>('name'), body.name)
  })

  it(`/PUT /v1/users/:id not found`, async () => {
    await request(app.getHttpServer())
      .put(`/users/${MockUtils.UUID()}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send({ name: 'Updated Name' })
      .expect(ApiNotFoundException.STATUS)
  })

  it(`/PUT /v1/users/change-password/:id`, async () => {
    const user = userFixture.entity
    await request(app.getHttpServer())
      .put(`/users/change-password/${user.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send({
        password: `admin`,
        newPassword: '654321',
        confirmPassword: '654321'
      } as UserChangePasswordInput)
      .expect(200)
  })

  it(`/PUT /v1/users/change-password/:id with wrong password`, async () => {
    const user = userFixture.entity
    await request(app.getHttpServer())
      .put(`/users/change-password/${user.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send({ password: '123456', newPassword: '654321', confirmPassword: 'wrong' })
      .expect(ApiBadRequestException.STATUS)
  })

  it(`/PUT /v1/users/change-password/:id with wrong confirm`, async () => {
    const user = userFixture.entity
    await request(app.getHttpServer())
      .put(`/users/change-password/${user.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send({ password: 'admin', newPassword: '654321', confirmPassword: 'wrong' })
      .expect(ApiBadRequestException.STATUS)
  })

  it(`/DELETE /v1/users/:id`, async () => {
    const user = userFixture.entity
    await request(app.getHttpServer())
      .delete(`/users/${user.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
  })

  it(`/DELETE /v1/users/:id not found`, async () => {
    await request(app.getHttpServer())
      .delete(`/users/${MockUtils.UUID()}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(ApiNotFoundException.STATUS)
  })
})
