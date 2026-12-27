/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/email.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Injectable } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import fs from 'fs'
import handlebars from 'handlebars'
import { Transporter } from 'nodemailer'
import SMTPTransport from 'nodemailer/lib/smtp-transport'
import path from 'path'

import { InProcessEventNameEnum } from '@/libs/event-emitter'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'

import { ILoggerAdapter } from '../logger'
import { ISecretsAdapter } from '../secrets'
import { IEmailAdapter } from './adapter'
import { type EmailSendInput, type EmailSendOutput, EmailSendSchema } from './types'

export type EmailServiceArgs = {
  readonly secrets: ISecretsAdapter
  readonly logger: ILoggerAdapter
  readonly transporter: Transporter<SMTPTransport.SentMessageInfo>
}
@Injectable()
@WithErrorOperation()
export class EmailService implements IEmailAdapter {
  private readonly args: EmailServiceArgs

  constructor(args: EmailServiceArgs) {
    this.args = args
  }

  @ValidateSchema(EmailSendSchema)
  async send(input: EmailSendInput): Promise<EmailSendOutput> {
    const source = fs.readFileSync(path.join(__dirname, `/templates/${input.template}.handlebars`), 'utf8')
    const compiledTemplate = handlebars.compile(source)
    const options = () => {
      return {
        from: this.args.secrets.EMAIL.FROM,
        to: input.email,
        subject: input.subject,
        html: compiledTemplate(input.payload)
      }
    }

    return new Promise((res, rej) => {
      this.args.transporter.sendMail(options(), (error, info) => {
        if (error) {
          return rej(error)
        }

        return res(info)
      })
    })
  }

  @OnEvent(InProcessEventNameEnum.SEND_EMAIL)
  async handleSendEmailEvent(payload: EmailSendInput) {
    await this.send(payload)
    this.args.logger.info({ message: 'email sended successfully.' })
  }
}
