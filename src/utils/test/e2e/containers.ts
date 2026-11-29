/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/containers.md
 */
import type { StartedMongoDBContainer } from '@testcontainers/mongodb';
import { MongoDBContainer } from '@testcontainers/mongodb'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import type { StartedRedisContainer } from '@testcontainers/redis';
import { RedisContainer } from '@testcontainers/redis'
import type { RedisOptions } from 'ioredis';
import { Redis } from 'ioredis'
import mongoose from 'mongoose'
import path from 'path'
import type { BaseEntity, DataSourceOptions, EntityTarget, Repository } from 'typeorm';
import { DataSource } from 'typeorm'

import type { ICacheAdapter } from '@/infra/cache'
import { CacheRedisService } from '@/infra/cache/redis'
import { MongoConnectionName } from '@/infra/database'
import { PostgresService } from '@/infra/database/postgres/service'
import type { EntityConstructor } from '@/infra/repository'
import { SnakeNamingStrategy } from '@/infra/repository/utils'
import type { IEntity } from '@/utils/domain'

import { ApiInternalServerException, ApiUnprocessableEntityException } from '../../exception'
import { MockInfraUtils } from '../mock'

type RepositoryConstructor<M extends BaseEntity & IEntity, E extends IEntity, R> = new (
  repository: Repository<M>,
  mapper: EntityConstructor<E>
) => R

export class TestPostgresContainer {
  private static readonly POSTGRES_IMAGE = 'postgres:16.1-alpine'

  private readonly containerPending: Promise<StartedPostgreSqlContainer>
  private container: StartedPostgreSqlContainer | null = null

  private readonly datasourcePending: Promise<DataSource>
  private datasource: DataSource | null = null

  constructor(options?: DataSourceOptions) {
    this.containerPending = new PostgreSqlContainer(TestPostgresContainer.POSTGRES_IMAGE)
      .withDatabase(this.getDatabaseName())
      .start()
      .then((container) => {
        this.container = container
        return container
      })

    this.datasourcePending = this.containerPending
      .then(() => this.startDataSource(options))
      .then((datasource) => {
        this.datasource = datasource
        return datasource
      })
  }

  async start(): Promise<void> {
    await this.datasourcePending
  }

  getContainer(): StartedPostgreSqlContainer {
    return this.getStartedContainer()
  }

  getDataSource(): DataSource {
    return this.getStartedDataSource()
  }

  getDomainRepository<M extends BaseEntity & IEntity, E extends IEntity, R>(
    entity: EntityTarget<M>,
    mapper: EntityConstructor<E>,
    repository: RepositoryConstructor<M, E, R>
  ): R {
    return new repository(this.getDataSource().getRepository(entity), mapper)
  }

  getNativeRepository<M extends BaseEntity>(entity: EntityTarget<M>) {
    return this.getDataSource().getRepository(entity)
  }

  async close(): Promise<void> {
    if (this.datasource?.isInitialized) {
      await this.datasource.destroy()
      this.datasource = null
    }

    if (this.container) {
      await this.container.stop()
      this.container = null
    }
  }

  public getConfiguration(): DataSourceOptions {
    const container = this.getStartedContainer()
    const conn = new PostgresService().getConnection({
      URI: container.getConnectionUri()
    }) as Omit<DataSourceOptions, 'type'>

    const baseDir = path.join(process.cwd(), 'src', 'infra', 'database', 'postgres')

    return {
      type: 'postgres',
      ...conn,
      timeout: 5000,
      connectTimeout: 5000,
      logging: false,
      migrationsRun: true,
      migrations: [path.join(baseDir, 'migrations', '*.{ts,js}')],
      entities: [path.join(baseDir, 'schemas', '*.{ts,js}')],
      autoLoadEntities: true,
      namingStrategy: new SnakeNamingStrategy()
    } as DataSourceOptions
  }

  private startDataSource(options?: DataSourceOptions): Promise<DataSource> {
    if (options) {
      return new DataSource(options).initialize()
    }
    return new DataSource(this.getConfiguration()).initialize()
  }

  private getStartedContainer(): StartedPostgreSqlContainer {
    if (!this.container) {
      throw new ApiInternalServerException({
        message: 'Test PostgreSQL container has not been started. Call start() before accessing it.',
        metadata: {
          context: TestPostgresContainer.name,
          code: 'TEST_POSTGRES_CONTAINER_NOT_STARTED'
        }
      })
    }

    return this.container
  }

  private getStartedDataSource(): DataSource {
    if (!this.datasource) {
      throw new ApiInternalServerException({
        message: 'Test PostgreSQL container has not been started. Call start() before accessing it.',
        metadata: {
          context: TestPostgresContainer.name,
          code: 'TEST_POSTGRES_CONTAINER_NOT_STARTED'
        }
      })
    }

    return this.datasource
  }

  private getDatabaseName(): string {
    const database = process.env.POSTGRES_DATABASE
    if (!database) {
      throw new TestContainerEnvironmentException({
        message: 'ENV POSTGRES_DATABASE is not set'
      })
    }
    return database
  }
}

export class TestMongoContainer {
  private static readonly MONGO_IMAGE = 'mongo:7.0.2'

  private readonly containerPending: Promise<StartedMongoDBContainer>
  private container: StartedMongoDBContainer | null = null

  private readonly connectionPending: Promise<mongoose.Connection>
  private baseConnection: mongoose.Connection | null = null
  private connection: mongoose.Connection | null = null

  constructor(database: string = TestMongoContainer.getDatabaseName()) {
    this.containerPending = new MongoDBContainer(TestMongoContainer.MONGO_IMAGE).start().then((container) => {
      this.container = container
      return container
    })

    this.connectionPending = this.containerPending
      .then((container) => this.startConnection(container, database))
      .then((connection) => {
        this.connection = connection
        return connection
      })
  }

  async start(): Promise<void> {
    await this.connectionPending
  }

  getContainer(): StartedMongoDBContainer {
    return this.getStartedContainer()
  }

  getConnection(): mongoose.Connection {
    return this.getStartedConnection()
  }

  async close(): Promise<void> {
    if (this.baseConnection) {
      await this.baseConnection.close()
      this.baseConnection = null
      this.connection = null
    }

    if (this.container) {
      await this.container.stop()
      this.container = null
    }
  }

  private async startConnection(container: StartedMongoDBContainer, database: string): Promise<mongoose.Connection> {
    this.baseConnection = await mongoose
      .createConnection(container.getConnectionString(), {
        directConnection: true,
        appName: MongoConnectionName.MONGO
      })
      .asPromise()

    return this.baseConnection.useDb(database, { useCache: true })
  }

  private getStartedContainer(): StartedMongoDBContainer {
    if (!this.container) {
      throw new ApiInternalServerException({
        message: 'Test MongoDB container has not been started. Call start() before accessing it.',
        metadata: {
          context: TestMongoContainer.name,
          code: 'TEST_MONGO_CONTAINER_NOT_STARTED'
        }
      })
    }

    return this.container
  }

  private getStartedConnection(): mongoose.Connection {
    if (!this.connection) {
      throw new ApiInternalServerException({
        message: 'Test MongoDB container has not been started. Call start() before accessing it.',
        metadata: {
          context: TestMongoContainer.name,
          code: 'TEST_MONGO_CONTAINER_NOT_STARTED'
        }
      })
    }

    return this.connection
  }

  private static getDatabaseName(): string {
    const database = process.env.MONGO_DATABASE
    if (!database) {
      throw new TestContainerEnvironmentException({
        message: 'ENV MONGO_DATABASE is not set'
      })
    }
    return database
  }
}

export class TestRedisContainer {
  private static readonly REDIS_IMAGE = 'redis:7.2.4-alpine'

  private readonly containerPending: Promise<StartedRedisContainer>
  private container: StartedRedisContainer | null = null

  private readonly clientPending: Promise<Redis>
  private client: Redis | null = null

  constructor() {
    this.containerPending = new RedisContainer(TestRedisContainer.REDIS_IMAGE).start().then((container) => {
      this.container = container
      return container
    })

    this.clientPending = this.containerPending
      .then((container) => new Redis(container.getConnectionUrl() as RedisOptions))
      .then((client) => {
        this.client = client
        return client
      })
  }

  async start(): Promise<void> {
    await this.clientPending
  }

  getContainer(): StartedRedisContainer {
    return this.getStartedContainer()
  }

  getClient(): Redis {
    return this.getStartedClient()
  }

  getCache(): ICacheAdapter {
    return new CacheRedisService(MockInfraUtils.Logger(), this.getStartedClient()) as Partial<ICacheAdapter> as ICacheAdapter
  }

  async close(): Promise<void> {
    if (this.client) {
      this.client.disconnect()
      this.client = null
    }

    if (this.container) {
      await this.container.stop()
      this.container = null
    }
  }

  private getStartedContainer(): StartedRedisContainer {
    if (!this.container) {
      throw new ApiInternalServerException({
        message: 'Test Redis container has not been started. Call start() before accessing it.',
        metadata: {
          context: TestRedisContainer.name,
          code: 'TEST_REDIS_CONTAINER_NOT_STARTED'
        }
      })
    }

    return this.container
  }

  private getStartedClient(): Redis {
    if (!this.client) {
      throw new ApiInternalServerException({
        message: 'Test Redis container has not been started. Call start() before accessing it.',
        metadata: {
          context: TestRedisContainer.name,
          code: 'TEST_REDIS_CONTAINER_NOT_STARTED'
        }
      })
    }

    return this.client
  }
}

export class TestContainerEnvironmentException extends ApiUnprocessableEntityException {
  static readonly code = 'TEST_CONTAINER_ENVIRONMENT_MISSING'
  constructor({ message }: { message: string }) {
    super({ message, metadata: { code: TestContainerEnvironmentException.code } })
  }
}
