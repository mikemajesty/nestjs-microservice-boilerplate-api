import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  Injectable,
  SetMetadata,
  UseGuards
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'

import { ApiForbiddenException } from '@/utils/exception'
import type { ApiRequest, UserRequest } from '@/utils/request'

const OWNER_PARAM = 'owner-param'

/**
 * Allows the request only when the route param matches the authenticated user id.
 *
 * Requires the authentication guard to run first, so `request.user` is filled.
 */
@Injectable()
export class OwnerGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const { param, userField } = this.reflector.get<OwnerMetadata>(OWNER_PARAM, context.getHandler())
    const { user, params } = context.switchToHttp().getRequest<ApiRequest>()
    const ownerValue = user?.[userField]

    if (!ownerValue || params[param] !== ownerValue) {
      throw new ApiForbiddenException({ message: 'You can only change your own data' })
    }

    return true
  }
}

/** Selects exactly one key of `T`, written as `{ key: true }`. */
export type SelectParam<T> = {
  [K in keyof T]-?: Record<K, true> & Partial<Record<Exclude<keyof T, K>, never>>
}[keyof T]

type OwnerField = Pick<UserRequest, 'id' | 'sid' | 'email'>

type OwnerMetadata = { param: string; userField: keyof OwnerField }

/**
 * Restricts a route to the owner of the data.
 *
 * The type argument is required: it describes the route params.
 *
 * @param param - The route param to check.
 * @param compareWith - The authenticated user field it must match (default: `id`).
 *
 * @example
 * @Put(':userActiveId/profile')
 * @OnlyOwner<{ userActiveId: string }>({ userActiveId: true })
 *
 * @example
 * @Put(':ownerEmail')
 * @OnlyOwner<{ ownerEmail: string }>({ ownerEmail: true }, { email: true })
 */
export const OnlyOwner = <T = never>(
  param: SelectParam<NoInfer<T>>,
  compareWith: SelectParam<OwnerField> = { id: true }
) => {
  const metadata: OwnerMetadata = {
    param: Object.keys(param as object)[0],
    userField: Object.keys(compareWith)[0] as keyof OwnerField
  }

  return applyDecorators(SetMetadata(OWNER_PARAM, metadata), UseGuards(OwnerGuard))
}
