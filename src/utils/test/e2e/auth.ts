/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/auth.md
 */
import { type INestApplication, type ModuleMetadata } from '@nestjs/common'
import { Test, type TestingModule, type TestingModuleBuilder } from '@nestjs/testing'
import request from 'supertest'

import { IPermissionRepository } from '@/core/permission/repository/permission'
import { IRoleRepository } from '@/core/role/repository/role'
import type { UserEntity } from '@/core/user/entity/user'
import { IUserRepository } from '@/core/user/repository/user'
import { ICacheAdapter } from '@/infra/cache'
import { PostgresConnectionName } from '@/infra/database'
import { ISessionAdapter } from '@/libs/session'
import { ITokenAdapter } from '@/libs/token'
import { GuardsModule } from '@/middlewares/guards/module'
import type { UserRequest } from '@/utils/request'

import { MockUtils } from '../mock'
import { TestPostgresContainer, TestRedisContainer } from './containers'
import { PermissionFixture } from './fixtures/permission'
import { RoleFixture } from './fixtures/role'
import { UserFixture } from './fixtures/user'
import { FixtureUtils } from './fixtures/utils'
import { TestEnd2EndUtils } from './utils'

export type AuthTestContextArgs = {
  connection?: {
    readonly postgres?: string
  }
}

export class AuthTestContext {
  private readonly args: Required<AuthTestContextArgs> = {
    connection: {}
  }
  readonly containers = { redis: new TestRedisContainer(), postgres: new TestPostgresContainer() }
  readonly fixtures = { permission: new PermissionFixture(), role: new RoleFixture(), user: new UserFixture() }

  constructor({ connection }: AuthTestContextArgs = {}) {
    this.args.connection = {
      postgres: connection?.postgres ?? PostgresConnectionName.PRIMARY
    }
  }

  private repositories?: AuthTestContextRepositories
  private seeded = false

  /**
   * Starts the Postgres and Redis containers owned by this context, in parallel.
   *
   * Call it in `beforeAll`, before `createApp`, `modules` or `apply`, since they
   * read the connection settings of the running containers. Containers needed only
   * by the test itself (e.g. Mongo) must be started separately.
   */
  async start(): Promise<void> {
    await Promise.all([this.containers.postgres.start(), this.containers.redis.start()])
  }

  async createApp({
    imports,
    configure: override = (builder) => builder,
    excludeDefaultOverrides: excludeOverrides = []
  }: CreateAppInput): Promise<AuthTestApp> {
    const builder = Test.createTestingModule({ imports: [...imports, ...this.modules()] })

    const moduleRef = await override(this.applyOverrides(builder, excludeOverrides)).compile()

    try {
      const app = await TestEnd2EndUtils.createApp(moduleRef)

      const client = request(app.getHttpServer())

      await this.fixtures.user.down(moduleRef.get(IRoleRepository))
      await this.fixtures.permission.down(moduleRef.get(IPermissionRepository))
      await this.fixtures.role.down(moduleRef.get(IRoleRepository))

      return {
        app,
        module: moduleRef,
        request: {
          authenticated: (method, path) => client[method](path).set(...TestEnd2EndUtils.AUTHORIZATION_HEADER),
          public: (method, path) => client[method](path)
        }
      }
    } catch (error) {
      await moduleRef.close()
      throw error
    }
  }

  modules() {
    const { postgres } = this.containers
    return [
      GuardsModule,
      TestEnd2EndUtils.getPostgresModule({
        container: postgres,
        config: postgres.getConfiguration(),
        connectionName: String(this.args.connection.postgres)
      })
    ]
  }

  applyOverrides(builder: TestingModuleBuilder, excludeDefaultOverrides: ProviderToken[] = []): TestingModuleBuilder {
    const { user } = this.fixtures

    const userSession = MockUtils.User({
      name: user.entity.name,
      email: user.entity.email,
      id: user.entity.id,
      roles: user.entity.getRoleNames()
    })

    if (!excludeDefaultOverrides.includes(ITokenAdapter)) {
      builder.overrideProvider(ITokenAdapter).useValue({
        verify: async (): Promise<UserRequest> => userSession
      })
    }

    if (!excludeDefaultOverrides.includes(ISessionAdapter)) {
      builder.overrideProvider(ISessionAdapter).useValue(TestEnd2EndUtils.sessionMock(userSession))
    }

    if (!excludeDefaultOverrides.includes(ICacheAdapter)) {
      builder.overrideProvider(ICacheAdapter).useValue(this.containers.redis.getCache())
    }

    return builder
  }

  getAuthenticatedUser(): UserAuthenticated {
    const entity = this.fixtures.user.entity

    return { user: entity, sid: TestEnd2EndUtils.SESSION_ID } as UserAuthenticated
  }

  async up(moduleRef: TestingModule): Promise<void> {
    this.repositories = {
      permission: moduleRef.get(IPermissionRepository),
      role: moduleRef.get(IRoleRepository),
      user: moduleRef.get(IUserRepository)
    }

    const { permission, role, user } = this.fixtures

    if (!this.seeded) {
      FixtureUtils.addBaseSeeds(permission, role, user)
      this.seeded = true
    }

    await permission.up(this.repositories.permission)
    await role.up(this.repositories.role)
    await user.up(this.repositories.user)
  }

  async down(): Promise<void> {
    if (!this.repositories) return

    await this.fixtures.user.down(this.repositories.user)
    await this.fixtures.permission.down(this.repositories.permission)
    await this.fixtures.role.down(this.repositories.role)
    await this.containers.redis.getClient().flushdb()
  }

  /**
   * Stops the Postgres and Redis containers owned by this context.
   *
   * Call it in `afterAll`, after closing the application, so that no open
   * connection outlives its container. Containers started by the test itself
   * (e.g. Mongo) must be closed separately.
   */
  async close(): Promise<void> {
    await Promise.all([this.containers.postgres.close(), this.containers.redis.close()])
  }
}

/**
 * Configuration used to create an E2E application.
 */
export type CreateAppInput = {
  /**
   * NestJS modules imported into the testing module.
   */
  imports: [ModuleImport, ...ModuleImport[]]

  /**
   * Customizes the TestingModuleBuilder before compilation.
   * Can be used to override providers, guards, interceptors, modules, and other NestJS components.
   */
  configure?: (builder: TestingModuleBuilder) => TestingModuleBuilder

  /**
   * Provider tokens excluded from the default overrides applied by AuthTestContext:
   * - ITokenAdapter: mocks token verification using the test user.
   * - ISessionAdapter: provides a mocked session adapter.
   * - ICacheAdapter: uses the Redis container cache.
   *
   * Use this when a test needs the original provider implementation or supplies its own override.
   */
  excludeDefaultOverrides?: ProviderToken[]
}

type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete'

type TestRequest = (method: HttpMethod, path: string) => request.Test

type UserAuthenticated = { user: UserEntity; sid: string }

type ProviderToken = typeof ITokenAdapter | typeof ISessionAdapter | typeof ICacheAdapter
/**
 * A running test application, as returned by `AuthTestContext.createApp`.
 */
export type AuthTestApp = {
  /** HTTP application. Use `app.getHttpServer()` to send requests and close it in `afterAll`. */
  app: INestApplication
  /** Compiled testing module. Use it to resolve providers and pass it to `AuthTestContext.up`. */
  module: TestingModule
  request: {
    authenticated: TestRequest
    public: TestRequest
  }
}

type ModuleImport = NonNullable<ModuleMetadata['imports']>[number]

type AuthTestContextRepositories = {
  readonly permission: IPermissionRepository
  readonly role: IRoleRepository
  readonly user: IUserRepository
}
