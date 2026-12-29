/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/module.md
 */
import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { IPermissionRepository } from '@/core/permission/repository/permission'
import { IRoleRepository } from '@/core/role/repository/role'
import { RoleAddPermissionUsecase } from '@/core/role/use-cases/role-add-permission'
import { RoleCreateUsecase } from '@/core/role/use-cases/role-create'
import { RoleDeleteUsecase } from '@/core/role/use-cases/role-delete'
import { RoleDeletePermissionUsecase } from '@/core/role/use-cases/role-delete-permission'
import { RoleGetByIdUsecase } from '@/core/role/use-cases/role-get-by-id'
import { RoleListUsecase } from '@/core/role/use-cases/role-list'
import { RoleUpdateUsecase } from '@/core/role/use-cases/role-update'
import { CacheAsideModule, ICacheAsideAdapter } from '@/infra/cache/aside'
import { CacheRedisModule } from '@/infra/cache/redis'
import { RolePostgresModelRepository, RolePostgresSchema } from '@/infra/database/postgres/schemas/role'
import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { TokenLibModule } from '@/libs/token'

import { PermissionModule } from '../permission/module'
import { RoleController } from './controller'
import {
  IRoleAddPermission,
  IRoleCreate,
  IRoleDelete,
  IRoleDeletePermission,
  IRoleGetById,
  IRoleList,
  IRoleUpdate
} from './interfaces'
import { RoleRepository } from './repository'

const schema = new RolePostgresSchema()

@Module({
  imports: [
    TokenLibModule,
    LoggerModule,
    CacheRedisModule,
    TypeOrmModule.forFeature([RolePostgresSchema], schema.connectionName),
    PermissionModule,
    CacheAsideModule
  ],
  controllers: [RoleController],
  providers: [
    {
      provide: IRoleRepository,
      useFactory: (repository: RolePostgresModelRepository) => {
        return new RoleRepository({ repository })
      },
      inject: [schema.repository()]
    },
    {
      provide: IRoleCreate,
      useFactory: (logger: ILoggerAdapter, repository: IRoleRepository) =>
        new RoleCreateUsecase({ repository, logger }),
      inject: [ILoggerAdapter, IRoleRepository]
    },
    {
      provide: IRoleUpdate,
      useFactory: (logger: ILoggerAdapter, repository: IRoleRepository) =>
        new RoleUpdateUsecase({ repository, logger }),
      inject: [ILoggerAdapter, IRoleRepository]
    },
    {
      provide: IRoleGetById,
      useFactory: (repository: IRoleRepository) => new RoleGetByIdUsecase({ repository }),
      inject: [IRoleRepository]
    },
    {
      provide: IRoleList,
      useFactory: (repository: IRoleRepository) => new RoleListUsecase({ repository }),
      inject: [IRoleRepository]
    },
    {
      provide: IRoleDelete,
      useFactory: (repository: IRoleRepository, cacheAside: ICacheAsideAdapter) =>
        new RoleDeleteUsecase({ repository, cacheAside }),
      inject: [IRoleRepository, ICacheAsideAdapter]
    },
    {
      provide: IRoleAddPermission,
      useFactory: (
        repository: IRoleRepository,
        permissionRepository: IPermissionRepository,
        cacheAside: ICacheAsideAdapter
      ) => new RoleAddPermissionUsecase({ repository, permissionRepository, cacheAside }),
      inject: [IRoleRepository, IPermissionRepository, ICacheAsideAdapter]
    },
    {
      provide: IRoleDeletePermission,
      useFactory: (
        repository: IRoleRepository,
        permissionRepository: IPermissionRepository,
        cacheAside: ICacheAsideAdapter
      ) => new RoleDeletePermissionUsecase({ repository, permissionRepository, cacheAside }),
      inject: [IRoleRepository, IPermissionRepository, ICacheAsideAdapter]
    }
  ],
  exports: [IRoleRepository]
})
export class RoleModule {}
