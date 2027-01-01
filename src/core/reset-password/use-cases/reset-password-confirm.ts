/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { UserEntity, UserNotFoundException } from '@/core/user/entity/user'
import { UserPasswordEntity } from '@/core/user/entity/user-password'
import { IUserRepository } from '@/core/user/repository/user'
import { EmailSendInput } from '@/infra/email'
import { IInProcessEventEmitterAdapter, InProcessEventNameEnum } from '@/libs/event-emitter'
import { ISessionAdapter } from '@/libs/session'
import { ITokenAdapter } from '@/libs/token'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { ApiBadRequestException, ApiUnauthorizedException } from '@/utils/exception'
import { InferSchema, Schema } from '@/utils/schema'

import { IResetPasswordRepository } from '../repository/reset-password'
import { RESET_PASSWORD_TOKEN_PURPOSE } from './reset-password-send-email'

export const ResetPasswordConfirmSchema = Schema.object({
  password: Schema.string().min(5).max(200),
  confirmPassword: Schema.string().min(5).max(200)
})

export const ResetPasswordConfirmParamsSchema = Schema.object({
  token: Schema.string()
})

export type ResetPasswordConfirmUsecaseArgs = {
  readonly resetPasswordRepository: IResetPasswordRepository
  readonly userRepository: IUserRepository
  readonly token: ITokenAdapter
  readonly event: IInProcessEventEmitterAdapter
  readonly session: ISessionAdapter
}

@WithErrorOperation()
export class ResetPasswordConfirmUsecase implements IUsecase {
  private readonly args: ResetPasswordConfirmUsecaseArgs

  constructor(args: ResetPasswordConfirmUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(ResetPasswordConfirmSchema, ResetPasswordConfirmParamsSchema)
  async execute(
    input: ResetPasswordConfirmInput,
    params: ResetPasswordConfirmParamsInput
  ): Promise<ResetPasswordConfirmOutput> {
    const samePassword = input.password === input.confirmPassword

    if (!samePassword) {
      throw new ApiBadRequestException({
        message: 'Passwords do not match',
        metadata: { code: 'PASSWORDS_DO_NOT_MATCH' }
      })
    }

    const user = await this.findUserByResetToken(params.token)

    const password = new UserPasswordEntity(user.password)

    await password.changePassword(input.password)

    user.set(`password`, password)

    await this.args.userRepository.create(user.toData())

    await this.args.session.revokeAll(user.id)

    this.args.event.emit<EmailSendInput>({
      event: InProcessEventNameEnum.SEND_EMAIL,
      payload: {
        email: user.email,
        subject: 'Password has been changed successfully',
        template: 'reset-password',
        payload: { name: user.name }
      }
    })

    await this.args.resetPasswordRepository.remove({ userId: user.id })
  }

  private async findUserByResetToken(resetToken: string): Promise<UserEntity> {
    const token = await this.args.token.verify<ResetPasswordConfirmVerify>({ token: resetToken })
    const isResetToken = token.purpose === RESET_PASSWORD_TOKEN_PURPOSE

    if (!isResetToken) {
      throw new ApiUnauthorizedException({ message: 'invalid token', metadata: { code: 'TOKEN_INVALID' } })
    }

    const user = await this.args.userRepository.findOneWithRelation({ id: token.id }, { password: true })

    if (!user) {
      throw new UserNotFoundException()
    }

    await this.ensurePendingToken(user.id, resetToken)

    return user
  }

  private async ensurePendingToken(userId: string, resetToken: string): Promise<void> {
    const pending = await this.args.resetPasswordRepository.findByIdUserId(userId)
    const isPendingToken = pending?.token === resetToken

    if (!isPendingToken) {
      throw new ApiUnauthorizedException({ message: 'token was expired', metadata: { code: 'TOKEN_EXPIRED' } })
    }
  }
}

export type ResetPasswordConfirmInput = InferSchema<typeof ResetPasswordConfirmSchema>
export type ResetPasswordConfirmParamsInput = InferSchema<typeof ResetPasswordConfirmParamsSchema>

export type ResetPasswordConfirmOutput = void

export type ResetPasswordConfirmVerify = {
  id: string
  purpose: typeof RESET_PASSWORD_TOKEN_PURPOSE
}
