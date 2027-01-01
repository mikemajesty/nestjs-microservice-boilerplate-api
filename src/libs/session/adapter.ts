/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/libs/session.md
 */
import type { UserEntity } from '@/core/user/entity/user'

import type {
  SessionIsActiveInput,
  SessionIsActiveOutput,
  SessionRevokeAllOutput,
  SessionRevokeInput,
  SessionRevokeOutput,
  SessionRotateInput,
  SessionRotateOutput,
  SessionStartOutput,
  SessionUserInput
} from './service'

export abstract class ISessionAdapter {
  abstract toSessionUser(user: UserEntity): SessionUserInput
  abstract start(user: SessionUserInput): Promise<SessionStartOutput>
  abstract rotate(input: SessionRotateInput): Promise<SessionRotateOutput>
  abstract isActive(input: SessionIsActiveInput): Promise<SessionIsActiveOutput>
  abstract revoke(input: SessionRevokeInput): Promise<SessionRevokeOutput>
  abstract revokeAll(userId: string): Promise<SessionRevokeAllOutput>
}
