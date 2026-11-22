/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/permission.md
 */
import { SetMetadata } from '@nestjs/common'

import { ApiInternalServerException } from '../exception'

export const PERMISSION_GUARD = 'permissions'
export const Permission = (permission: string) => {
  const permissionSanitize = permission.toLowerCase()

  if (!permissionSanitize.includes(':')) {
    throw new ApiInternalServerException({
      message: `permission: ${permission} must contain ":", example: user:create`,
      metadata: { code: 'PERMISSION_FORMAT' }
    })
  }

  return SetMetadata(PERMISSION_GUARD, permissionSanitize)
}
