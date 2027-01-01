/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { UserEntity, UserEntitySchema, UserNotFoundException } from '@/core/user/entity/user'
import { IUserRepository } from '@/core/user/repository/user'
import { EmailSendInput } from '@/infra/email'
import { ISecretsAdapter } from '@/infra/secrets'
import { IInProcessEventEmitterAdapter, InProcessEventNameEnum } from '@/libs/event-emitter'
import { ITokenAdapter } from '@/libs/token'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'
import { UUIDUtils } from '@/utils/uuid'

import { ResetPasswordEntity } from '../entity/reset-password'
import { IResetPasswordRepository } from '../repository/reset-password'

/** Claim that marks a token as a password-reset token, so access tokens cannot be used to reset a password. */
export const RESET_PASSWORD_TOKEN_PURPOSE = 'password-reset'

export const ResetPasswordSendEmailSchema = UserEntitySchema.pick({
  email: true
})

export type ResetPasswordSendEmailUsecaseArgs = {
  readonly resetPasswordRepository: IResetPasswordRepository
  readonly userRepository: IUserRepository
  readonly token: ITokenAdapter
  readonly event: IInProcessEventEmitterAdapter
  readonly secret: ISecretsAdapter
}

@WithErrorOperation()
export class ResetPasswordSendEmailUsecase implements IUsecase {
  private readonly args: ResetPasswordSendEmailUsecaseArgs

  constructor(args: ResetPasswordSendEmailUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(ResetPasswordSendEmailSchema)
  async execute({ email }: ResetPasswordSendEmailInput): Promise<ResetPasswordSendEmailOutput> {
    const user = await this.args.userRepository.findOne({ email })

    if (!user) {
      throw new UserNotFoundException()
    }

    const resetPassword = await this.args.resetPasswordRepository.findByIdUserId(user.id)

    if (resetPassword) {
      this.sendEmail(user, resetPassword.token)
      return
    }

    const hash = this.args.token.sign({ body: { id: user.id, purpose: RESET_PASSWORD_TOKEN_PURPOSE } })
    const entity = new ResetPasswordEntity({ id: UUIDUtils.v4(), token: hash.token, user })

    await this.args.resetPasswordRepository.create(entity.toData())
    this.sendEmail(user, hash.token)
  }

  private sendEmail(user: UserEntity, token: string) {
    this.args.event.emit<EmailSendInput>({
      event: InProcessEventNameEnum.SEND_EMAIL,
      payload: {
        email: user.email,
        subject: 'Reset password',
        template: 'reque-reset-password',
        payload: { name: user.name, link: `${this.args.secret.HOST}/api/v1/reset-password/${token}` }
      }
    })
  }
}

export type ResetPasswordSendEmailInput = InferSchema<typeof ResetPasswordSendEmailSchema>
export type ResetPasswordSendEmailOutput = void
