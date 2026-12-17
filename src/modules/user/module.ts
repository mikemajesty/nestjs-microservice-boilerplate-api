/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/module.md
 */
import { Module } from '@nestjs/common'

import { IRoleRepository } from '@/core/role/repository/role'
import { IUserRepository } from '@/core/user/repository/user'
import { UserChangePasswordUsecase } from '@/core/user/use-cases/user-change-password'
import { UserCreateUsecase } from '@/core/user/use-cases/user-create'
import { UserDeleteUsecase } from '@/core/user/use-cases/user-delete'
import { UserGetByIdUsecase } from '@/core/user/use-cases/user-get-by-id'
import { UserListUsecase } from '@/core/user/use-cases/user-list'
import { UserUpdateUsecase } from '@/core/user/use-cases/user-update'
import { CacheAsideModule, ICacheAsideAdapter } from '@/infra/cache/aside'
import { TypeOrmUserModule, UserPostgresModelRepository, UserSchema } from '@/infra/database/postgres/schemas/user'
import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import { IInProcessEventEmitterAdapter, InProcessEventEmitterLibModule } from '@/libs/event-emitter'
import { ISessionAdapter, SessionLibModule } from '@/libs/session'

import { RoleModule } from '../role/module'
import { UserController } from './controller'
import { IUserChangePassword, IUserCreate, IUserDelete, IUserGetById, IUserList, IUserUpdate } from './interfaces'
import { UserRepository } from './repository'

@Module({
  imports: [
    LoggerModule,
    InProcessEventEmitterLibModule,
    TypeOrmUserModule,
    RoleModule,
    CacheAsideModule,
    SessionLibModule
  ],
  controllers: [UserController],
  providers: [
    {
      provide: IUserRepository,
      useFactory: (repository: UserPostgresModelRepository) => {
        return new UserRepository(repository)
      },
      inject: [new UserSchema().repository()]
    },
    {
      provide: IUserCreate,
      useFactory: (
        userRepository: IUserRepository,
        loggerService: ILoggerAdapter,
        event: IInProcessEventEmitterAdapter,
        roleRepository: IRoleRepository
      ) => {
        return new UserCreateUsecase(userRepository, loggerService, event, roleRepository)
      },
      inject: [IUserRepository, ILoggerAdapter, IInProcessEventEmitterAdapter, IRoleRepository]
    },
    {
      provide: IUserUpdate,
      useFactory: (
        userRepository: IUserRepository,
        loggerService: ILoggerAdapter,
        roleRepository: IRoleRepository,
        cacheAside: ICacheAsideAdapter
      ) => {
        return new UserUpdateUsecase(userRepository, loggerService, roleRepository, cacheAside)
      },
      inject: [IUserRepository, ILoggerAdapter, IRoleRepository, ICacheAsideAdapter]
    },
    {
      provide: IUserList,
      useFactory: (userRepository: IUserRepository) => {
        return new UserListUsecase(userRepository)
      },
      inject: [IUserRepository]
    },
    {
      provide: IUserDelete,
      useFactory: (userRepository: IUserRepository, cacheAside: ICacheAsideAdapter) => {
        return new UserDeleteUsecase(userRepository, cacheAside)
      },
      inject: [IUserRepository, ICacheAsideAdapter]
    },
    {
      provide: IUserGetById,
      useFactory: (userRepository: IUserRepository) => {
        return new UserGetByIdUsecase(userRepository)
      },
      inject: [IUserRepository]
    },
    {
      provide: IUserChangePassword,
      useFactory: (userRepository: IUserRepository, session: ISessionAdapter) => {
        return new UserChangePasswordUsecase(userRepository, session)
      },
      inject: [IUserRepository, ISessionAdapter]
    }
  ],
  exports: [IUserRepository, IUserCreate, IUserUpdate, IUserList, IUserDelete, IUserGetById, IUserChangePassword]
})
export class UserModule {}
