/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/entity.md
 */
import type { RoleEntity} from '@/core/role/entity/role';
import { RoleEntitySchema, RoleEnum } from '@/core/role/entity/role'
import { BaseEntity } from '@/utils/domain'
import type { MetadataDomainException } from '@/utils/exception';
import { ApiConflictException, ApiNotFoundException } from '@/utils/exception'
import type { InferSchema} from '@/utils/schema';
import { Schema } from '@/utils/schema'

const ID = Schema.uuid()
const Name = Schema.string()
  .transform((value) => value.trim().replace(/ /g, '_').toLowerCase())
  .refine((val) => val.includes(':'), {
    message: "permission must contains ':'"
  })
const CreatedAt = Schema.date().nullish().optional()
const UpdatedAt = Schema.date().nullish().optional()
const DeletedAt = Schema.date().nullish().optional()

export const PermissionEntitySchema = Schema.object({
  id: ID,
  name: Name,
  // Getter defers reading RoleEntitySchema until parse time, avoiding the circular import error
  // while keeping type inference. `.omit({ permissions: true })` cuts the Permission <-> Role cycle:
  // without it the mock generator recurses forever. Careful: nested `permissions` are stripped on parse.
  get roles() {
    return Schema.array(RoleEntitySchema.omit({ permissions: true }))
      .or(Schema.array(Schema.enum(RoleEnum)))
      .optional()
  },
  createdAt: CreatedAt,
  updatedAt: UpdatedAt,
  deletedAt: DeletedAt
})

type Permission = InferSchema<typeof PermissionEntitySchema>

export class PermissionEntity extends BaseEntity<PermissionEntity>() {
  readonly name!: Permission['name']

  readonly roles?: RoleEntity[] | RoleEnum[]

  constructor(entity: Permission) {
    super(PermissionEntitySchema)
    this.validate(entity)
    this.ensureID()
  }

  removeAllRoles() {
    this.set(`roles`, undefined)
  }

  exists(name: Permission['name']): boolean {
    return name === this.name
  }

  hasAssociation(): void {
    if (this.roles && this.roles.length) {
      const roles = (this.roles as RoleEntity[]).map((r) => r.name)
      throw new PermissionHasAssociationException({ roles })
    }
  }
}

export class PermissionExistsException extends ApiConflictException {
  static readonly code = 'PERMISSION_ALREADY_EXISTS' as const
  constructor(readonly metadata?: MetadataDomainException) {
    super({
      message: `Permission already exists.`,
      metadata: { ...metadata, code: PermissionExistsException.code }
    })
  }
}

export class PermissionHasAssociationException extends ApiConflictException {
  static readonly code = 'PERMISSION_HAS_ASSOCIATION' as const
  constructor(readonly metadata?: MetadataDomainException) {
    super({
      message: `Permission has association with role.`,
      metadata: { ...metadata, code: PermissionHasAssociationException.code }
    })
  }
}

export class PermissionNotFoundException extends ApiNotFoundException {
  static readonly code = 'PERMISSION_NOT_FOUND' as const
  constructor(readonly metadata?: MetadataDomainException) {
    super({
      message: `Permission not found.`,
      metadata: { ...metadata, code: PermissionNotFoundException.code }
    })
  }
}
