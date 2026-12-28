/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/adapter.md
 */
import type { LoginInput, LoginOutput } from '@/core/user/use-cases/user-login'
import type { RefreshTokenInput, RefreshTokenOutput } from '@/core/user/use-cases/user-refresh-token'
import type { IUsecase } from '@/utils/domain/usecase'

export abstract class ILogin implements IUsecase {
  abstract execute(input: LoginInput): Promise<LoginOutput>
}

export abstract class IRefreshToken implements IUsecase {
  abstract execute(input: RefreshTokenInput): Promise<RefreshTokenOutput>
}
