/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/entity.md
 */
import type {
  PermissionEntity} from '@/core/permission/entity/permission';
import {
  PermissionEntitySchema,
  PermissionHasAssociationException
} from '@/core/permission/entity/permission'
import { BaseEntity } from '@/utils/domain'
import type { MetadataDomainException } from '@/utils/exception';
import { ApiConflictException, ApiNotFoundException } from '@/utils/exception'
import type { InferSchema} from '@/utils/schema';
import { Schema } from '@/utils/schema'
import type { PredicateType } from '@/utils/types'

export enum RoleEnum {
  USER = 'USER',
  BACKOFFICE = 'BACKOFFICE'
}

const ID = Schema.uuid()
const Name = Schema.string().transform((value) => value.trim().replace(/ /g, '_').toUpperCase())
const CreatedAt = Schema.date().nullish()
const UpdatedAt = Schema.date().nullish()
const DeletedAt = Schema.date().optional().nullish()

export const RoleEntitySchema = Schema.object({
  id: ID,
  name: Name,
  // Getter defers reading PermissionEntitySchema until parse time, avoiding the circular import error
  // while keeping type inference. `.omit({ roles: true })` cuts the Role <-> Permission cycle:
  // without it the mock generator recurses forever. Careful: nested `roles` are stripped on parse.
  get permissions() {
    return Schema.array(PermissionEntitySchema.omit({ roles: true })).optional()
  },
  createdAt: CreatedAt,
  updatedAt: UpdatedAt,
  deletedAt: DeletedAt
})

type Role = InferSchema<typeof RoleEntitySchema>

export class RoleEntity extends BaseEntity<RoleEntity>() {
  readonly name!: Role['name']

  readonly permissions: PermissionEntity[] = []

  constructor(entity: Role) {
    super(RoleEntitySchema)
    this.validate(entity)
    this.ensureID()
  }

  addPermission(permission: PermissionEntity) {
    if (this.permissions.find((p) => p.name === permission.name)) {
      throw new PermissionHasAssociationException({
        current: this.permissions.map((p) => p.name),
        new: [permission.name]
      })
    }

    this.permissions.push(permission)
  }

  removePermission(predicate: PredicateType<PermissionEntity>): void {
    this.set(
      `permissions`,
      this.permissions.filter((p) => !predicate(p))
    )
  }

  hasAssociation(): void {
    if (this.permissions.length > 0) {
      const permissions = this.permissions.map((p) => p.name)
      throw new RoleHasAssociationException({ permissions })
    }
  }
}

export class RoleNotFoundException extends ApiNotFoundException {
  static readonly code = 'ROLE_NOT_FOUND' as const
  constructor(readonly metadata?: MetadataDomainException) {
    super({ message: `Role not found`, metadata: { ...metadata, code: RoleNotFoundException.code } })
  }
}

export class RoleExistsException extends ApiConflictException {
  static readonly code = 'ROLE_ALREADY_EXISTS' as const
  constructor(readonly metadata?: MetadataDomainException) {
    super({
      message: `Role already exists`,
      metadata: { ...metadata, code: RoleExistsException.code }
    })
  }
}

export class RoleHasAssociationException extends ApiConflictException {
  static readonly code = 'ROLE_HAS_ASSOCIATION' as const
  constructor(readonly metadata?: MetadataDomainException) {
    super({
      message: `Role has association with permissions.`,
      metadata: { ...metadata, code: RoleHasAssociationException.code }
    })
  }
}
