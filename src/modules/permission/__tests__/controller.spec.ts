/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import { IPermissionRepository } from '@/core/permission/repository/permission'
import type { PermissionCreateOutput } from '@/core/permission/use-cases/permission-create'
import type { PermissionListOutput } from '@/core/permission/use-cases/permission-list'
import type { PermissionUpdateInput } from '@/core/permission/use-cases/permission-update'
import { IRoleRepository } from '@/core/role/repository/role'
import { IUserRepository } from '@/core/user/repository/user'
import { ICacheAdapter } from '@/infra/cache'
import { ILoggerAdapter } from '@/infra/logger'
import { ISessionAdapter } from '@/libs/session'
import { ITokenAdapter } from '@/libs/token'
import { GuardsModule } from '@/middlewares/guards/module'
import { ApiConflictException, ApiNotFoundException } from '@/utils/exception'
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

import { PermissionController } from '../controller'
import { PermissionModule } from '../module'

describe(PermissionController.name, () => {
  let app: INestApplication
  let permissionRepository: IPermissionRepository
  let roleRepository: IRoleRepository
  let userRepository: IUserRepository
  const permissionFixture = new PermissionFixture()
  const roleFixture = new RoleFixture()
  const userFixture = new UserFixture()
  const sessionAdapter = TestEnd2EndUtils.sessionMock()
  const redisContainer = new TestRedisContainer()
  const postgresContainer = new TestPostgresContainer()

  beforeAll(async () => {
    await postgresContainer.start()
    const postgresConfig = postgresContainer.getConfiguration()

    await redisContainer.start()

    const moduleRef = await Test.createTestingModule({
      imports: [PermissionModule, GuardsModule, TestEnd2EndUtils.getPostgresModule(postgresContainer, postgresConfig)]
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
      .useValue(redisContainer.getCache())
      .overrideProvider(ILoggerAdapter)
      .useValue(MockInfraUtils.Logger())
      .compile()

    app = await TestEnd2EndUtils.createApp(moduleRef)

    permissionRepository = moduleRef.get(IPermissionRepository)
    roleRepository = moduleRef.get(IRoleRepository)
    userRepository = moduleRef.get(IUserRepository)

    await userFixture.down(userRepository)
    await permissionFixture.down(permissionRepository)
    await roleFixture.down(roleRepository)

    FixtureUtils.addBaseSeeds(permissionFixture, roleFixture, userFixture)
  })

  afterEach(async () => {
    await userFixture.down(userRepository)
    await permissionFixture.down(permissionRepository)
    await roleFixture.down(roleRepository)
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
    await postgresContainer.close()
    await redisContainer.close()
    await app.close()
  })

  const basePermission = permissionFixture.entity[0]

  it('/POST /permissions should create a permission', async () => {
    const name = 'permission:create:unique'
    const response = await request(app.getHttpServer())
      .post('/permissions')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send({ name })
      .expect(201)
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionCreateOutput>('id'))
    expect(response.body.name).toBe(name)
  })

  it('/POST /permissions should fail for duplicate', async () => {
    await request(app.getHttpServer())
      .post('/permissions')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send({ name: basePermission.name })
      .expect(ApiConflictException.STATUS)
  })

  it('/GET /permissions should list permissions', async () => {
    const response = await request(app.getHttpServer())
      .get('/permissions')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionListOutput>('docs'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionListOutput>('limit'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionListOutput>('page'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionListOutput>('total'))
  })

  it('/GET /permissions/:id should get by id', async () => {
    const response = await request(app.getHttpServer())
      .get(`/permissions/${basePermission.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionCreateOutput>('id'), basePermission.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionCreateOutput>('name'), basePermission.name)
  })

  it('/GET /permissions/:id should 404 for not found', async () => {
    await request(app.getHttpServer())
      .get(`/permissions/${MockUtils.UUID()}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(ApiNotFoundException.STATUS)
  })

  it('/PUT /permissions/:id should update permission', async () => {
    const newName = basePermission.name + '-updated'
    const response = await request(app.getHttpServer())
      .put(`/permissions/${basePermission.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send({ name: newName })
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionCreateOutput>('id'), basePermission.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionCreateOutput>('name'), newName)
  })

  it('/PUT /permissions/:id should 404 for not found', async () => {
    await request(app.getHttpServer())
      .put(`/permissions/${MockUtils.UUID()}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send({ name: basePermission.name } as PermissionUpdateInput)
      .expect(ApiNotFoundException.STATUS)
  })

  it('/DELETE /permissions/:id should delete permission', async () => {
    await permissionFixture.removeRole(basePermission, roleFixture.entity, roleRepository)
    const response = await request(app.getHttpServer())
      .delete(`/permissions/${basePermission.id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    expect(response.status).toEqual(200)
  })

  it('/DELETE /permissions/:id should 404 for not found', async () => {
    await request(app.getHttpServer())
      .delete(`/permissions/${MockUtils.UUID()}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(ApiNotFoundException.STATUS)
  })
})
