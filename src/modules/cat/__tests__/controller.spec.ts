/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import { ZodMockSchema } from '@mikemajesty/zod-mock-schema'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import { ICatRepository } from '@/core/cat/repository/cat'
import type { CatCreateOutput} from '@/core/cat/use-cases/cat-create';
import { CatCreateSchema } from '@/core/cat/use-cases/cat-create'
import type { CatGetByIdOutput } from '@/core/cat/use-cases/cat-get-by-id'
import type { CatListOutput } from '@/core/cat/use-cases/cat-list'
import type { CatUpdateOutput } from '@/core/cat/use-cases/cat-update'
import { IPermissionRepository } from '@/core/permission/repository/permission'
import { IRoleRepository } from '@/core/role/repository/role'
import { IUserRepository } from '@/core/user/repository/user'
import { ICacheAdapter } from '@/infra/cache'
import { Cat } from '@/infra/database/mongo/schemas/cat'
import { ILoggerAdapter } from '@/infra/logger'
import { ISessionAdapter } from '@/libs/session'
import { ITokenAdapter } from '@/libs/token'
import { GuardsModule } from '@/middlewares/guards/module'
import type { UserRequest } from '@/utils/request'
import { MockInfraUtils, MockUtils, TestUtils } from '@/utils/test'
import {
  FixtureUtils,
  PermissionFixture,
  RoleFixture,
  TestEnd2EndUtils,
  TestMongoContainer,
  TestPostgresContainer,
  TestRedisContainer,
  UserFixture
} from '@/utils/test/e2e'

import { CatController } from '../controller'
import { CatModule } from '../module'
import { CatRepository } from '../repository'

describe(CatController.name, () => {
  let app: INestApplication
  let redisService: ICacheAdapter

  let roleRepository: IRoleRepository
  let permissionRepository: IPermissionRepository
  let userRepository: IUserRepository

  const redisContainer = new TestRedisContainer()
  const postgresContainer = new TestPostgresContainer()
  const mongoContainer = new TestMongoContainer()

  const userFixture = new UserFixture()
  const sessionAdapter = TestEnd2EndUtils.sessionMock()
  const roleFixture = new RoleFixture()
  const permissionFixture = new PermissionFixture()

  beforeAll(async () => {
    await mongoContainer.start()
    const mongoConnection = mongoContainer.getConnection()
    await postgresContainer.start()
    const postgresConfig = postgresContainer.getConfiguration()
    await redisContainer.start()
    redisService = redisContainer.getCache()

    const moduleRef = await Test.createTestingModule({
      imports: [CatModule, GuardsModule, TestEnd2EndUtils.getPostgresModule(postgresContainer, postgresConfig)]
    })
      .overrideProvider(ICatRepository)
      .useValue(new CatRepository(new Cat().repository(mongoConnection)))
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
    permissionRepository = moduleRef.get<IPermissionRepository>(IPermissionRepository)
    roleRepository = moduleRef.get<IRoleRepository>(IRoleRepository)
    userRepository = moduleRef.get<IUserRepository>(IUserRepository)

    await userFixture.down(userRepository)
    await roleFixture.down(roleRepository)
    await permissionFixture.down(permissionRepository)

    FixtureUtils.addBaseSeeds(permissionFixture, roleFixture, userFixture)
  })

  afterEach(async () => {
    await userFixture.down(userRepository)
    await roleFixture.down(roleRepository)
    await permissionFixture.down(permissionRepository)
  })

  beforeEach(async () => {
    await permissionFixture.up(permissionRepository)
    await roleFixture.up(roleRepository)
    await userFixture.up(userRepository)
  })

  it(`/GET /v1/cats`, async () => {
    const response = await request(app.getHttpServer())
      .get('/cats')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatListOutput>('docs'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatListOutput>('limit'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatListOutput>('page'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatListOutput>('total'))
  })

  it('/POST /cats should create a cat', async () => {
    const catFixture = new ZodMockSchema(CatCreateSchema)
    const entity = catFixture.generate()
    const response = await request(app.getHttpServer())
      .post('/cats')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send(entity)
      .expect(201)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatCreateOutput>('id'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatCreateOutput>('created'), true)
  })

  it('/GET /cats/:id should get by id', async () => {
    const catFixture = new ZodMockSchema(CatCreateSchema)
    const entity = catFixture.generate()
    const createRes = await request(app.getHttpServer())
      .post('/cats')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send(entity)
      .expect(201)
    const id = createRes.body.id

    const response = await request(app.getHttpServer())
      .get(`/cats/${id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatGetByIdOutput>('id'), id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatGetByIdOutput>('name'), entity.name)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatGetByIdOutput>('breed'), entity.breed)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatGetByIdOutput>('age'), entity.age)
  })

  it('/PUT /cats/:id should update cat', async () => {
    const catFixture = new ZodMockSchema(CatCreateSchema)
    const entity = catFixture.generate()
    const createRes = await request(app.getHttpServer())
      .post('/cats')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send(entity)
      .expect(201)

    const id = createRes.body.id

    const update = {
      name: MockUtils.faker.animal.cat(),
      breed: MockUtils.faker.animal.cat(),
      age: MockUtils.faker.number.int({ min: 1, max: 20 })
    }

    const response = await request(app.getHttpServer())
      .put(`/cats/${id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send(update)
      .expect(200)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatUpdateOutput>('id'), id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatUpdateOutput>('name'), update.name)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatUpdateOutput>('breed'), update.breed)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatUpdateOutput>('age'), update.age)
  })

  it('/DELETE /cats/:id should delete cat', async () => {
    const catFixture = new ZodMockSchema(CatCreateSchema)
    const entity = catFixture.generate()
    const createRes = await request(app.getHttpServer())
      .post('/cats')
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
      .send(entity)
      .expect([200, 201])

    const id = createRes.body.id
    const response = await request(app.getHttpServer())
      .delete(`/cats/${id}`)
      .set(...TestEnd2EndUtils.AUTHORIZATION_HEADER)
    expect([200, 204]).toContain(response.status)
  })

  afterAll(async () => {
    await mongoContainer.close()
    await redisContainer.close()
    await postgresContainer.close()
    await app.close()
  })
})
