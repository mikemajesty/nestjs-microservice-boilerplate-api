/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/email.md
 */
import type { SendEmailInput, SendEmailOutput } from './service'

export abstract class IEmailAdapter {
  abstract send(input: SendEmailInput): Promise<SendEmailOutput>
}
