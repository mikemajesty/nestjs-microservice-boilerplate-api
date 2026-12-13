/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/email.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type { EmailSendInput, EmailSendOutput } from './types'

export abstract class IEmailAdapter {
  /** Sends a message and returns the transport result. */
  abstract send(input: EmailSendInput): Promise<EmailSendOutput>
}
