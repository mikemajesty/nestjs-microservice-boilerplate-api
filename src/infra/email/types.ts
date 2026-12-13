/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/email.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import type SMTPTransport from 'nodemailer/lib/smtp-transport'

import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'

export const EmailSendSchema = Schema.object({
  subject: Schema.string().trim().min(1),
  email: Schema.email(),
  template: Schema.enum(['reset-password', 'reque-reset-password', 'welcome']),
  payload: Schema.record(Schema.string(), Schema.string())
}).strict()

export type EmailSendInput = InferSchema<typeof EmailSendSchema>
export type EmailSendOutput = SMTPTransport.SentMessageInfo
