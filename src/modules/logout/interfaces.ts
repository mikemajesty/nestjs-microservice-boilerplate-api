/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/adapter.md
 */
import type { LogoutInput, LogoutOutput } from '@/core/user/use-cases/user-logout'
import type { IUsecase } from '@/utils/domain/usecase'

export abstract class ILogout implements IUsecase {
  abstract execute(user: LogoutInput): Promise<LogoutOutput>
}
