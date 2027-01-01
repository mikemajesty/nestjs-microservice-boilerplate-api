/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import { type RoleCreateOutput, RoleCreateSchema } from '@/core/role/use-cases/role-create'
import type { RoleGetByIdOutput } from '@/core/role/use-cases/role-get-by-id'
import type { RoleListOutput } from '@/core/role/use-cases/role-list'
import { type RoleUpdateOutput, RoleUpdateSchema } from '@/core/role/use-cases/role-update'
import { IUserRepository } from '@/core/user/repository/user'
import { ApiBadRequestException, ApiConflictException, ApiNotFoundException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'
import { type AuthTestApp, AuthTestContext } from '@/utils/test/e2e'

import { RoleController } from '../controller'
import { RoleModule } from '../module'

describe(RoleController.name, () => {
  let context: AuthTestApp
  let userRepository: IUserRepository

  const auth = new AuthTestContext()
  const baseRole = auth.fixtures.role.entity[0]

  beforeAll(async () => {
    await auth.start()

    context = await auth.createApp({
      imports: [RoleModule]
    })

    userRepository = context.module.get(IUserRepository)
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

  it('/GET /v1/roles', async () => {
    const response = await context.request.authenticated('get', '/roles').expect(200)

    expect(Array.isArray(response.body.docs)).toBe(true)
  })

  it('/POST /v1/roles', async () => {
    const input = Schema.mock(RoleCreateSchema).generate()

    const response = await context.request.authenticated('post', '/roles').send(input).expect(201)

    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleCreateOutput>('id'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleCreateOutput>('created'), true)
  })

  it('/PUT /v1/roles/:id', async () => {
    const input = Schema.mock(RoleUpdateSchema).generate()

    const response = await context.request.authenticated('put', `/roles/${baseRole.id}`).send(input).expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleUpdateOutput>('id'), baseRole.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleUpdateOutput>('name'), input.name)
  })

  it('/DELETE /v1/roles/:id with role association error', async () => {
    await context.request.authenticated('delete', `/roles/${baseRole.id}`).expect(ApiConflictException.STATUS)
  })

  it('/DELETE /v1/roles/:id', async () => {
    await auth.fixtures.user.removeRoles(userRepository, baseRole)

    await context.request.authenticated('delete', `/roles/${baseRole.id}`).expect(ApiConflictException.STATUS)
  })

  it('/GET /v1/roles/:id not found', async () => {
    await context.request.authenticated('get', `/roles/${MockUtils.UUID()}`).expect(ApiNotFoundException.STATUS)
  })

  it('/POST /v1/roles with missing fields', async () => {
    await context.request.authenticated('post', '/roles').send({}).expect(ApiBadRequestException.STATUS)
  })

  it('/GET /v1/roles/:id (success)', async () => {
    const response = await context.request.authenticated('get', `/roles/${baseRole.id}`).expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleGetByIdOutput>('id'), baseRole.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleGetByIdOutput>('name'), baseRole.name)
  })

  it('/GET /v1/roles with pagination', async () => {
    const response = await context.request.authenticated('get', '/roles?limit=2&page=1').expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleListOutput>('docs'))
    expect(Array.isArray(response.body.docs)).toBe(true)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleListOutput>('limit'), 2)
    expect(response.body).toHaveProperty(TestUtils.nameOf<RoleListOutput>('page'), 1)
  })
})
