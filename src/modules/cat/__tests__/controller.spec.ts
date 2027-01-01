/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import { ICatRepository } from '@/core/cat/repository/cat'
import type { CatCreateOutput } from '@/core/cat/use-cases/cat-create'
import { CatCreateSchema } from '@/core/cat/use-cases/cat-create'
import type { CatGetByIdOutput } from '@/core/cat/use-cases/cat-get-by-id'
import type { CatListOutput } from '@/core/cat/use-cases/cat-list'
import type { CatUpdateOutput } from '@/core/cat/use-cases/cat-update'
import { CatMongoSchema } from '@/infra/database/mongo/schemas/cat'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'
import type { AuthTestApp } from '@/utils/test/e2e'
import { AuthTestContext, TestMongoContainer } from '@/utils/test/e2e'

import { CatController } from '../controller'
import { CatModule } from '../module'
import { CatRepository } from '../repository'

describe(CatController.name, () => {
  let context: AuthTestApp

  const auth = new AuthTestContext()
  const mongoContainer = new TestMongoContainer()

  beforeAll(async () => {
    await Promise.all([auth.start(), mongoContainer.start()])

    context = await auth.createApp({
      imports: [CatModule],
      configure: (builder) =>
        builder
          .overrideProvider(ICatRepository)
          .useValue(new CatRepository({ repository: new CatMongoSchema().repository(mongoContainer.getConnection()) })),
      excludeDefaultOverrides: []
    })
  })

  beforeEach(() => auth.up(context.module))

  afterEach(() => auth.down())

  afterAll(async () => {
    await context?.app?.close()
    await mongoContainer.close()
    await auth.close()
  })

  it('/GET /cats', async () => {
    const response = await context.request.authenticated('get', '/cats').expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<CatListOutput>('docs'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatListOutput>('limit'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatListOutput>('page'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatListOutput>('total'))
  })

  it('/POST /cats should create a cat', async () => {
    const input = Schema.mock(CatCreateSchema).generate()
    const response = await context.request.authenticated('post', '/cats').send(input).expect(201)

    expect(response.body).toHaveProperty(TestUtils.nameOf<CatCreateOutput>('id'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatCreateOutput>('created'), true)
  })

  it('/GET /cats/:id should get by id', async () => {
    const input = Schema.mock(CatCreateSchema).generate()
    const createRes = await context.request.authenticated('post', '/cats').send(input).expect(201)
    const id = createRes.body.id

    const response = await context.request.authenticated('get', `/cats/${id}`).expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<CatGetByIdOutput>('id'), id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatGetByIdOutput>('name'), input.name)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatGetByIdOutput>('breed'), input.breed)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatGetByIdOutput>('age'), input.age)
  })

  it('/PUT /cats/:id should update cat', async () => {
    const input = Schema.mock(CatCreateSchema).generate()
    const createRes = await context.request.authenticated('post', '/cats').send(input).expect(201)
    const id = createRes.body.id

    const update = {
      name: MockUtils.faker.animal.cat(),
      breed: MockUtils.faker.animal.cat(),
      age: MockUtils.faker.number.int({ min: 1, max: 20 })
    }

    const response = await context.request.authenticated('put', `/cats/${id}`).send(update).expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<CatUpdateOutput>('id'), id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatUpdateOutput>('name'), update.name)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatUpdateOutput>('breed'), update.breed)
    expect(response.body).toHaveProperty(TestUtils.nameOf<CatUpdateOutput>('age'), update.age)
  })

  it('/DELETE /cats/:id should delete cat', async () => {
    const entity = Schema.mock(CatCreateSchema).generate()
    const createRes = await context.request.authenticated('post', '/cats').send(entity).expect([201])

    const id = createRes.body.id
    const response = await context.request.authenticated('delete', `/cats/${id}`)

    expect([200, 204]).toContain(response.status)
  })
})
