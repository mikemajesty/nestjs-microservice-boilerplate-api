/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/adapter.md
 */
import type {
  ResetPasswordConfirmInput,
  ResetPasswordConfirmOutput,
  ResetPasswordConfirmParamsInput
} from '@/core/reset-password/use-cases/reset-password-confirm'
import type {
  ResetPasswordSendEmailInput,
  ResetPasswordSendEmailOutput
} from '@/core/reset-password/use-cases/reset-password-send-email'
import type { IUsecase } from '@/utils/domain/usecase'

export abstract class ISendEmailResetPassword implements IUsecase {
  abstract execute(input: ResetPasswordSendEmailInput): Promise<ResetPasswordSendEmailOutput>
}

export abstract class IConfirmResetPassword implements IUsecase {
  abstract execute(
    input: ResetPasswordConfirmInput,
    params: ResetPasswordConfirmParamsInput
  ): Promise<ResetPasswordConfirmOutput>
}
