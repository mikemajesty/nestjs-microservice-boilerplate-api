/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/module.md
 */
import { Module } from '@nestjs/common'

import { IResetPasswordRepository } from '@/core/reset-password/repository/reset-password'
import { ResetPasswordConfirmUsecase } from '@/core/reset-password/use-cases/reset-password-confirm'
import { ResetPasswordSendEmailUsecase } from '@/core/reset-password/use-cases/reset-password-send-email'
import { IUserRepository } from '@/core/user/repository/user'
import {
  ResetPasswordPostgresModelRepository,
  ResetPasswordSchema,
  TypeOrmResetPasswordModule
} from '@/infra/database/postgres/schemas/reset-password'
import { LoggerModule } from '@/infra/logger'
import { ISecretsAdapter, SecretsModule } from '@/infra/secrets'
import { IInProcessEventEmitterAdapter, InProcessEventEmitterLibModule } from '@/libs/event-emitter'
import { ISessionAdapter, SessionLibModule } from '@/libs/session'
import { ITokenAdapter, TokenLibModule } from '@/libs/token'

import { UserModule } from '../user/module'
import { ResetPasswordController } from './controller'
import { IConfirmResetPassword, ISendEmailResetPassword } from './interfaces'
import { ResetPasswordRepository } from './repository'

@Module({
  imports: [
    TokenLibModule,
    SecretsModule,
    LoggerModule,
    UserModule,
    SessionLibModule,
    InProcessEventEmitterLibModule,
    TypeOrmResetPasswordModule
  ],
  controllers: [ResetPasswordController],
  providers: [
    {
      provide: IResetPasswordRepository,
      useFactory: (repository: ResetPasswordPostgresModelRepository) => {
        return new ResetPasswordRepository(repository)
      },
      inject: [new ResetPasswordSchema().repository()]
    },
    {
      provide: ISendEmailResetPassword,
      useFactory: (
        resetpasswordtokenRepository: IResetPasswordRepository,
        userRepository: IUserRepository,
        token: ITokenAdapter,
        event: IInProcessEventEmitterAdapter,
        secret: ISecretsAdapter
      ) => {
        return new ResetPasswordSendEmailUsecase(resetpasswordtokenRepository, userRepository, token, event, secret)
      },
      inject: [IResetPasswordRepository, IUserRepository, ITokenAdapter, IInProcessEventEmitterAdapter, ISecretsAdapter]
    },
    {
      provide: IConfirmResetPassword,
      useFactory: (
        resetpasswordtokenRepository: IResetPasswordRepository,
        userRepository: IUserRepository,
        token: ITokenAdapter,
        event: IInProcessEventEmitterAdapter,
        session: ISessionAdapter
      ) => {
        return new ResetPasswordConfirmUsecase(resetpasswordtokenRepository, userRepository, token, event, session)
      },
      inject: [IResetPasswordRepository, IUserRepository, ITokenAdapter, IInProcessEventEmitterAdapter, ISessionAdapter]
    }
  ],
  exports: [IResetPasswordRepository, ISendEmailResetPassword]
})
export class ResetPasswordModule {}
