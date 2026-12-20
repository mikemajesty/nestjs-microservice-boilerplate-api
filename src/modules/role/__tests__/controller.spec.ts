/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type Redis from 'ioredis'
import request from 'supertest'

import { IPermissionRepository } from '@/core/permission/repository/permission'
import { IRoleRepository } from '@/core/role/repository/role'
import { type RoleCreateOutput, RoleCreateSchema } from '@/core/role/use-cases/role-create'
import type { RoleGetByIdOutput } from '@/core/role/use-cases/role-get-by-id'
import type { RoleListOutput } from '@/core/role/use-cases/role-list'
import { type RoleUpdateOutput, RoleUpdateSchema } from '@/core/role/use-cases/role-update'
import { IUserRepository } from '@/core/user/repository/user'
import { ICacheAdapter } from '@/infra/cache'
import { ILoggerAdapter } from '@/infra/logger'
import { ISessionAdapter } from '@/libs/session'
import { ITokenAdapter } from '@/libs/token/adapter'
import { GuardsModule } from '@/middlewares/guards/module'
import { ApiBadRequestException, ApiConflictException, ApiNotFoundException } from '@/utils/exception'
import type { UserRequest } from '@/utils/request'
import { Schema } from '@/utils/schema'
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

import { RoleController } from '../controller'
import { RoleModule } from '../module'

describe(RoleController.name, () => {
  const tokenValue = TestEnd2EndUtils.AUTHORIZATION_HEADER[1].split(' ')[1]

  let app: INestApplication
  let redisService: ICacheAdapter<Redis>
  let roleRepository: IRoleRepository
  let permissionRepository: IPermissionRepository
  let userRepository: IUserRepository

  const redisContainer = new TestRedisContainer()
  const postgresContainer = new TestPostgresContainer()

  const userFixture = new UserFixture()
  const sessionAdapter = TestEnd2EndUtils.sessionMock()
  const roleFixture = new RoleFixture()
  const permissionFixture = new PermissionFixture()

  beforeAll(async () => {
    await Promise.all([postgresContainer.start(), redisContainer.start()])

    redisService = redisContainer.getCache()
    const moduleRef = await Test.createTestingModule({
      imports: [
        RoleModule,
        GuardsModule,
        TestEnd2EndUtils.getPostgresModule(postgresContainer, postgresContainer.getConfiguration())
      ]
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

    roleRepository = moduleRef.get(IRoleRepository)
    permissionRepository = moduleRef.get(IPermissionRepository)
    userRepository = moduleRef.get(IUserRepository)

    await userFixture.down(userRepository)
    await roleFixture.down(roleRepository)
    await permissionFixture.down(permissionRepository)

    FixtureUtils.addBaseSeeds(permissionFixture, roleFixture, userFixture)
  })

  afterEach(async () => {
    await userFixture.down(userRepository)
    await roleFixture.down(roleRepository)
    await permissionFixture.down(permissionRepository)

    await redisService.del(tokenValue)
  })

  beforeEach(async () => {
    await permissionFixture.up(permissionRepository)
    await roleFixture.up(roleRepository)
    await userFixture.up(userRepository)
  })

  const baseRole = roleFixture.entity[0]

  it('/GET /v1/roles', async () => {
    const response = await request(app.getHttpServer())
      .get('/roles')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    expect(Array.isArray(response.body.docs)).toBe(true)
  })

  it('/POST /v1/roles', async () => {
    const input = Schema.mock(RoleCreateSchema).generate()
    const response = await request(app.getHttpServer())
      .post('/roles')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send(input)
      .expect(201)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleCreateOutput>('id'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleCreateOutput>('created'), true)
  })

  it('/PUT /v1/roles/:id', async () => {
    const input = Schema.mock(RoleUpdateSchema).generate()
    const response = await request(app.getHttpServer())
      .put(`/roles/${baseRole.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send(input)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleUpdateOutput>('id'), baseRole.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleUpdateOutput>('name'), input.name)
  })

  it('/DELETE /v1/roles/:id with role association error', async () => {
    await request(app.getHttpServer())
      .delete(`/roles/${baseRole.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(ApiConflictException.STATUS)
  })

  it('/DELETE /v1/roles/:id', async () => {
    await userFixture.removeRoles(userRepository, baseRole)
    await request(app.getHttpServer())
      .delete(`/roles/${baseRole.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(ApiConflictException.STATUS)
  })

  it('/GET /v1/roles/:id not found', async () => {
    await request(app.getHttpServer())
      .get(`/roles/${MockUtils.UUID()}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(ApiNotFoundException.STATUS)
  })

  it('/POST /v1/roles with missing fields', async () => {
    await request(app.getHttpServer())
      .post('/roles')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send({})
      .expect(ApiBadRequestException.STATUS)
  })

  it('/GET /v1/roles/:id (success)', async () => {
    const response = await request(app.getHttpServer())
      .get(`/roles/${baseRole.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleGetByIdOutput>('id'), baseRole.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleGetByIdOutput>('name'), baseRole.name)
  })

  it('/GET /v1/roles with pagination', async () => {
    const response = await request(app.getHttpServer())
      .get('/roles?limit=2&page=1')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleListOutput>('docs'))
    expect(Array.isArray(response.body.docs)).toBe(true)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleListOutput>('limit'), 2)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleListOutput>('page'), 1)
  })

  afterAll(async () => {
    await userFixture.down(userRepository)
    await roleFixture.down(roleRepository)
    await permissionFixture.down(permissionRepository)
    await redisService.client.flushall()
    await postgresContainer.close()
    await redisContainer.close()
    await app.close()
  })
})
