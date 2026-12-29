/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/module.md
 */
import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { IRoleRepository } from '@/core/role/repository/role'
import { IUserRepository } from '@/core/user/repository/user'
import { UserChangePasswordUsecase } from '@/core/user/use-cases/user-change-password'
import { UserCreateUsecase } from '@/core/user/use-cases/user-create'
import { UserDeleteUsecase } from '@/core/user/use-cases/user-delete'
import { UserGetByIdUsecase } from '@/core/user/use-cases/user-get-by-id'
import { UserListUsecase } from '@/core/user/use-cases/user-list'
import { UserUpdateUsecase } from '@/core/user/use-cases/user-update'
import { CacheAsideModule, ICacheAsideAdapter } from '@/infra/cache/aside'
import { UserPostgresModelRepository, UserPostgresSchema } from '@/infra/database/postgres/schemas/user'
import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { IInProcessEventEmitterAdapter, InProcessEventEmitterLibModule } from '@/libs/event-emitter'
import { ISessionAdapter, SessionLibModule } from '@/libs/session'

import { RoleModule } from '../role/module'
import { UserController } from './controller'
import { IUserChangePassword, IUserCreate, IUserDelete, IUserGetById, IUserList, IUserUpdate } from './interfaces'
import { UserRepository } from './repository'

const schema = new UserPostgresSchema()
@Module({
  imports: [
    LoggerModule,
    InProcessEventEmitterLibModule,
    TypeOrmModule.forFeature([UserPostgresSchema], schema.connectionName),
    RoleModule,
    CacheAsideModule,
    SessionLibModule
  ],
  controllers: [UserController],
  providers: [
    {
      provide: IUserRepository,
      useFactory: (repository: UserPostgresModelRepository) => {
        return new UserRepository({ repository })
      },
      inject: [schema.repository()]
    },
    {
      provide: IUserCreate,
      useFactory: (
        repository: IUserRepository,
        logger: ILoggerAdapter,
        event: IInProcessEventEmitterAdapter,
        roleRepository: IRoleRepository
      ) => {
        return new UserCreateUsecase({ repository, logger, event, roleRepository })
      },
      inject: [IUserRepository, ILoggerAdapter, IInProcessEventEmitterAdapter, IRoleRepository]
    },
    {
      provide: IUserUpdate,
      useFactory: (
        repository: IUserRepository,
        logger: ILoggerAdapter,
        roleRepository: IRoleRepository,
        cacheAside: ICacheAsideAdapter
      ) => {
        return new UserUpdateUsecase({ repository, logger, roleRepository, cacheAside })
      },
      inject: [IUserRepository, ILoggerAdapter, IRoleRepository, ICacheAsideAdapter]
    },
    {
      provide: IUserList,
      useFactory: (repository: IUserRepository) => {
        return new UserListUsecase({ repository })
      },
      inject: [IUserRepository]
    },
    {
      provide: IUserDelete,
      useFactory: (repository: IUserRepository, cacheAside: ICacheAsideAdapter) => {
        return new UserDeleteUsecase({ repository, cacheAside })
      },
      inject: [IUserRepository, ICacheAsideAdapter]
    },
    {
      provide: IUserGetById,
      useFactory: (repository: IUserRepository) => {
        return new UserGetByIdUsecase({ repository })
      },
      inject: [IUserRepository]
    },
    {
      provide: IUserChangePassword,
      useFactory: (repository: IUserRepository, session: ISessionAdapter) => {
        return new UserChangePasswordUsecase({ repository, session })
      },
      inject: [IUserRepository, ISessionAdapter]
    }
  ],
  exports: [IUserRepository, IUserCreate, IUserUpdate, IUserList, IUserDelete, IUserGetById, IUserChangePassword]
})
export class UserModule {}
