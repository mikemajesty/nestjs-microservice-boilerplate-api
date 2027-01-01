/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import type { ISessionAdapter } from '@/libs/session'
import { WithErrorOperation } from '@/utils/decorators'
import type { IUsecase } from '@/utils/domain/usecase'
import type { UserRequest } from '@/utils/request'

export type LogoutUsecaseArgs = {
  readonly session: ISessionAdapter
}

@WithErrorOperation()
export class LogoutUsecase implements IUsecase {
  private readonly args: LogoutUsecaseArgs

  constructor(args: LogoutUsecaseArgs) {
    this.args = args
  }

  async execute({ user }: LogoutInput): LogoutOutput {
    await this.args.session.revoke({ userId: user.id, sessionId: user.sid })
  }
}

export type LogoutInput = { user: UserRequest }
export type LogoutOutput = Promise<void>
