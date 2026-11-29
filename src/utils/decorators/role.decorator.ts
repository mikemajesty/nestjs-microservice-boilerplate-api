/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/permission.md
 */
import { SetMetadata } from '@nestjs/common'

import type { PermissionEntity} from '@/core/permission/entity/permission';
import { PermissionEntitySchema } from '@/core/permission/entity/permission'

import { ApiInternalServerException } from '../exception'

export const PERMISSION_GUARD = 'permissions'
export const Permission = (permission: PermissionEntity[`name`]) => {
  const { error, data } = PermissionEntitySchema.pick({ name: true }).safeParse({ name: permission })
  if (error) {
    throw new ApiInternalServerException({
      message: error.message,
      metadata: { code: 'DECORATOR_PERMISSION_FORMAT', details: error.issues, permission }
    })
  }

  return SetMetadata(PERMISSION_GUARD, data.name)
}
