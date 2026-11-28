/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/entity.md
 */
import { RoleEntity, RoleEntitySchema } from '@/core/role/entity/role'
import { BaseEntity } from '@/utils/domain'
import { ApiConflictException, ApiNotFoundException, MetadataDomainException } from '@/utils/exception'
import { InferSchema, Schema } from '@/utils/schema'

import { UserPasswordEntity, UserPasswordEntitySchema } from './user-password'

const ID = Schema.uuid()
const Email = Schema.email()
const Name = Schema.string()
const Password = UserPasswordEntitySchema
const CreatedAt = Schema.date().nullish()
const UpdatedAt = Schema.date().nullish()
const DeletedAt = Schema.date().nullish()

export const UserEntitySchema = Schema.object({
  id: ID,
  name: Name,
  email: Email,
  roles: Schema.array(RoleEntitySchema.optional().optional()).default([]),
  password: Password.optional(),
  createdAt: CreatedAt,
  updatedAt: UpdatedAt,
  deletedAt: DeletedAt
})

type User = InferSchema<typeof UserEntitySchema>

export class UserEntity extends BaseEntity<UserEntity>() {
  readonly name!: User['name']

  readonly email!: User['email']

  readonly roles!: RoleEntity[]

  readonly password!: UserPasswordEntity

  constructor(entity: User) {
    super(UserEntitySchema)
    this.validate(entity)
    this.ensureID()
  }
}

export class UserNotFoundException extends ApiNotFoundException {
  static readonly code = 'USER_NOT_FOUND' as const
  constructor(readonly metadata?: MetadataDomainException) {
    super({ message: `User not found`, metadata: { ...metadata, code: UserNotFoundException.code } })
  }
}

export class UserExistsException extends ApiConflictException {
  static readonly code = 'USER_EXISTS' as const
  constructor(readonly metadata?: MetadataDomainException) {
    super({ message: `User already exists`, metadata: { ...metadata, code: UserExistsException.code } })
  }
}
