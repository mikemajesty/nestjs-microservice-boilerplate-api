/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/module.md
 */
import { Module } from '@nestjs/common'
import { DiscoveryModule, DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'

import { IPermissionRepository } from '@/core/permission/repository/permission'
import { PermissionCreateUsecase } from '@/core/permission/use-cases/permission-create'
import { PermissionDeleteUsecase } from '@/core/permission/use-cases/permission-delete'
import { PermissionGetByIdUsecase } from '@/core/permission/use-cases/permission-get-by-id'
import { PermissionListUsecase } from '@/core/permission/use-cases/permission-list'
import { PermissionUpdateUsecase } from '@/core/permission/use-cases/permission-update'
import { CacheAsideModule, ICacheAsideAdapter } from '@/infra/cache/aside'
import { CacheRedisModule } from '@/infra/cache/redis'
import {
  PermissionPostgresModelRepository,
  PermissionPostgresSchema
} from '@/infra/database/postgres/schemas/permission'
import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { TokenLibModule } from '@/libs/token'

import { PermissionController } from './controller'
import {
  IPermissionCreate,
  IPermissionDelete,
  IPermissionGetById,
  IPermissionList,
  IPermissionUpdate
} from './interfaces'
import { PermissionRepository } from './repository'
import { RoutesExplorer } from './routes'

const schema = new PermissionPostgresSchema()

@Module({
  imports: [
    TokenLibModule,
    LoggerModule,
    CacheRedisModule,
    TypeOrmModule.forFeature([PermissionPostgresSchema], schema.connectionName),
    DiscoveryModule,
    CacheAsideModule
  ],
  controllers: [PermissionController],
  providers: [
    {
      provide: RoutesExplorer,
      useFactory: (discovery: DiscoveryService, scanner: MetadataScanner, reflector: Reflector) =>
        new RoutesExplorer({ discovery, scanner, reflector }),
      inject: [DiscoveryService, MetadataScanner, Reflector]
    },
    {
      provide: IPermissionRepository,
      useFactory: (repository: PermissionPostgresModelRepository) => {
        return new PermissionRepository({ repository })
      },
      inject: [schema.repository()]
    },
    {
      provide: IPermissionCreate,
      useFactory: (logger: ILoggerAdapter, repository: IPermissionRepository) =>
        new PermissionCreateUsecase({ repository, logger }),
      inject: [ILoggerAdapter, IPermissionRepository]
    },
    {
      provide: IPermissionUpdate,
      useFactory: (logger: ILoggerAdapter, repository: IPermissionRepository, cacheAside: ICacheAsideAdapter) =>
        new PermissionUpdateUsecase({ repository, logger, cacheAside }),
      inject: [ILoggerAdapter, IPermissionRepository, ICacheAsideAdapter]
    },
    {
      provide: IPermissionGetById,
      useFactory: (repository: IPermissionRepository) => new PermissionGetByIdUsecase({ repository }),
      inject: [IPermissionRepository]
    },
    {
      provide: IPermissionList,
      useFactory: (repository: IPermissionRepository) => new PermissionListUsecase({ repository }),
      inject: [IPermissionRepository]
    },
    {
      provide: IPermissionDelete,
      useFactory: (repository: IPermissionRepository) => new PermissionDeleteUsecase({ repository }),
      inject: [IPermissionRepository]
    }
  ],
  exports: [IPermissionRepository]
})
export class PermissionModule {}
