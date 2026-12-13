/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { RoleEnum, RoleNotFoundException } from '@/core/role/entity/role'
import { IRoleRepository } from '@/core/role/repository/role'
import { EmailSendInput } from '@/infra/email'
import { ILoggerAdapter } from '@/infra/logger'
import { CreatedModel } from '@/infra/repository'
import { IInProcessEventEmitterAdapter, InProcessEventNameEnum } from '@/libs/event-emitter'
import { ValidateSchema } from '@/utils/decorators'
import { ApiTracingInput } from '@/utils/request'
import { InferSchema, Schema } from '@/utils/schema'
import { IUsecase } from '@/utils/usecase'
import { UUIDUtils } from '@/utils/uuid'

import { UserEntity, UserEntitySchema, UserExistsException } from '../entity/user'
import { UserPasswordEntity, UserPasswordEntitySchema } from '../entity/user-password'
import { IUserRepository } from '../repository/user'

export const UserCreateSchema = UserEntitySchema.pick({
  email: true,
  name: true
})
  .and(UserPasswordEntitySchema.pick({ password: true }))
  .and(Schema.object({ roles: Schema.array(Schema.enum(RoleEnum)).min(1) }))

export class UserCreateUsecase implements IUsecase {
  constructor(
    private readonly userRepository: IUserRepository,
    private readonly loggerService: ILoggerAdapter,
    private readonly event: IInProcessEventEmitterAdapter,
    private readonly roleRepository: IRoleRepository
  ) {}

  @ValidateSchema(UserCreateSchema)
  async execute(input: UserCreateInput, { tracing, user: userData }: ApiTracingInput): Promise<UserCreateOutput> {
    const roles = await this.roleRepository.findIn({ name: input.roles })

    if (roles.length < input.roles.length) {
      throw new RoleNotFoundException({ input: input.roles, found: roles.map((role) => role.name) })
    }

    const entity = new UserEntity({ id: UUIDUtils.v4(), name: input.name, email: input.email, roles })

    const password = new UserPasswordEntity({ id: UUIDUtils.v4(), password: input.password })

    await password.createPassword()

    entity.set(`password`, password)

    const userExists = await this.userRepository.findOne({
      email: entity.email
    })

    if (userExists) {
      throw new UserExistsException({ identifier: entity.email })
    }

    const user = await this.userRepository.create(entity.toData())

    this.loggerService.info({ message: 'user created successfully', metadata: { user, createdBy: userData.id } })

    this.event.emit<EmailSendInput>({
      event: InProcessEventNameEnum.SEND_EMAIL,
      payload: {
        email: input.email,
        subject: 'Welcome',
        template: 'welcome',
        payload: { name: input.name }
      }
    })

    tracing.logEvent('user-created', { action: 'created', by: userData.id, entity: entity.id })

    return user
  }
}

export type UserCreateInput = InferSchema<typeof UserCreateSchema>
export type UserCreateOutput = CreatedModel
