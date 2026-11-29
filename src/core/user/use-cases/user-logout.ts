/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import type { ISessionAdapter } from '@/libs/session'
import type { UserRequest } from '@/utils/request'
import type { IUsecase } from '@/utils/usecase'

export class LogoutUsecase implements IUsecase {
  constructor(private readonly sessionService: ISessionAdapter) {}

  async execute({ user }: LogoutInput): LogoutOutput {
    await this.sessionService.revoke({ userId: user.id, sessionId: user.sid })
  }
}

export type LogoutInput = { user: UserRequest }
export type LogoutOutput = Promise<void>
