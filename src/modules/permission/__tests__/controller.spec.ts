/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/test.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import type { PermissionCreateOutput } from '@/core/permission/use-cases/permission-create'
import { PermissionCreateSchema } from '@/core/permission/use-cases/permission-create'
import type { PermissionListOutput } from '@/core/permission/use-cases/permission-list'
import type { PermissionUpdateInput } from '@/core/permission/use-cases/permission-update'
import { IRoleRepository } from '@/core/role/repository/role'
import { ApiConflictException, ApiNotFoundException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'
import { type AuthTestApp, AuthTestContext } from '@/utils/test/e2e'

import { PermissionController } from '../controller'
import { PermissionModule } from '../module'

describe(PermissionController.name, () => {
  let context: AuthTestApp
  let roleRepository: IRoleRepository

  const auth = new AuthTestContext()

  beforeAll(async () => {
    await auth.start()

    context = await auth.createApp({
      imports: [PermissionModule]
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

  const basePermission = auth.fixtures.permission.entity[0]

  it('/POST /permissions should create a permission', async () => {
    const input = Schema.mock(PermissionCreateSchema.pick({ name: true })).generate()

    const response = await context.request.authenticated('post', '/permissions').send(input).expect(201)

    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionCreateOutput>('id'))
    expect(response.body.name).toBe(input.name)
  })

  it('/POST /permissions should fail for duplicate', async () => {
    await context.request
      .authenticated('post', '/permissions')
      .send({ name: basePermission.name })
      .expect(ApiConflictException.STATUS)
  })

  it('/GET /permissions should list permissions', async () => {
    const response = await context.request.authenticated('get', '/permissions').expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionListOutput>('docs'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionListOutput>('limit'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionListOutput>('page'))
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionListOutput>('total'))
  })

  it('/GET /permissions/:id should get by id', async () => {
    const response = await context.request.authenticated('get', `/permissions/${basePermission.id}`).expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionCreateOutput>('id'), basePermission.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionCreateOutput>('name'), basePermission.name)
  })

  it('/GET /permissions/:id should 404 for not found', async () => {
    await context.request.authenticated('get', `/permissions/${MockUtils.UUID()}`).expect(ApiNotFoundException.STATUS)
  })

  it('/PUT /permissions/:id should update permission', async () => {
    const newName = basePermission.name + '-updated'

    const response = await context.request
      .authenticated('put', `/permissions/${basePermission.id}`)
      .send({ name: newName })
      .expect(200)

    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionCreateOutput>('id'), basePermission.id)
    expect(response.body).toHaveProperty(TestUtils.nameOf<PermissionCreateOutput>('name'), newName)
  })

  it('/PUT /permissions/:id should 404 for not found', async () => {
    await context.request
      .authenticated('put', `/permissions/${MockUtils.UUID()}`)
      .send({ name: basePermission.name } as PermissionUpdateInput)
      .expect(ApiNotFoundException.STATUS)
  })

  it('/DELETE /permissions/:id should delete permission', async () => {
    await auth.fixtures.permission.removeRole(basePermission, auth.fixtures.role.entity, roleRepository)

    const response = await context.request.authenticated('delete', `/permissions/${basePermission.id}`).expect(200)

    expect(response.status).toEqual(200)
  })

  it('/DELETE /permissions/:id should 404 for not found', async () => {
    await context.request
      .authenticated('delete', `/permissions/${MockUtils.UUID()}`)
      .expect(ApiNotFoundException.STATUS)
  })
})
