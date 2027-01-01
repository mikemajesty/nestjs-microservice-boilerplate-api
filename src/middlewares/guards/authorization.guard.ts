/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/middlewares/authorization.guard.md
 */
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

import { RoleEnum } from '@/core/role/entity/role'
import { IRoleRepository } from '@/core/role/repository/role'
import { IUserRepository } from '@/core/user/repository/user'
import { ICacheAsideAdapter } from '@/infra/cache/aside'
import { PERMISSION_GUARD, WithErrorOperation } from '@/utils/decorators'
import { ApiExceptionOptions, ApiForbiddenException, BaseException, ParametersType } from '@/utils/exception'
import { Namespaces, NamespacesKeys } from '@/utils/namespaces'
import { ObjectUtils } from '@/utils/object'
import { AppFastifyRequest } from '@/utils/request'
import { PickProperties } from '@/utils/types'

import { FastifyRequest, finishTracingWithError } from './utils'

export type AuthorizationGuardArgs = {
  readonly reflector: Reflector
  readonly userRepository: IUserRepository
  readonly cacheAside: ICacheAsideAdapter
  readonly roleRepository: IRoleRepository
}

@Injectable()
@WithErrorOperation()
export class AuthorizationGuard implements CanActivate {
  private readonly args: AuthorizationGuardArgs

  constructor(args: AuthorizationGuardArgs) {
    this.args = args
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermission = this.args.reflector.getAllAndOverride<string>(PERMISSION_GUARD, [
      context.getHandler(),
      context.getClass()
    ])

    const operation = context.getHandler().name

    if (!requiredPermission) {
      return true
    }

    const request = context.switchToHttp().getRequest<FastifyRequest>()
    const userId = ObjectUtils.reach(request, (o) => o.user.id)

    if (!userId) {
      this.reject({
        message: 'user is not authenticated',
        code: 'AUTH_USER_NOT_AUTHENTICATED',
        operation,
        request
      })
    }

    const permissions = await this.getPermissions(userId, request, operation)

    if (permissions.size === 0) {
      this.reject({
        message: 'user has no roles assigned',
        code: 'AUTH_USER_HAS_NO_ROLES',
        operation,
        request
      })
    }

    if (!permissions.has(requiredPermission)) {
      const permission = this.args.reflector.get(PERMISSION_GUARD, context.getHandler())

      this.reject({
        message: 'user does not have the required permission',
        code: 'AUTH_PERMISSION_DENIED',
        operation,
        metadata: {
          permission
        },
        request
      })
    }

    return true
  }

  private async getPermissions(userId: string, request: FastifyRequest, operation: string): Promise<Set<string>> {
    const user = await this.args.cacheAside.readThrough(
      Namespaces.userById(userId),
      async (): Promise<{
        id: string
        role: {
          ids: string[]
          names: string[]
        }
      } | null> => {
        const u = await this.args.userRepository.findOneWithRelation({ id: userId }, { roles: true })

        if (!u) return null

        return {
          id: u.id,
          role: {
            ids: u.roles.map((r) => r.id),
            names: u.roles.map((r) => r.name)
          }
        }
      },
      { ttlSeconds: 300, nullTtlSeconds: 30 }
    )

    if (!user) {
      this.reject({
        message: 'user not found',
        code: 'AUTH_USER_NOT_FOUND',
        operation,
        request
      })
    }

    const roleKeys = user.role.ids.map((id) => Namespaces.roleById(id))

    const permissions = await this.args.cacheAside.readThroughMany(
      roleKeys,
      async (missingKeys) => {
        const ids = missingKeys.map((k) => k.replace(NamespacesKeys.roleById, ''))
        const found = await this.args.roleRepository.findIn({ id: ids })

        return new Map(
          found.map((r) => [
            `${NamespacesKeys.roleById}${r.id}`,
            { id: r.id, permissions: r.permissions.map((p) => p.name) }
          ])
        )
      },
      { ttlSeconds: 600 }
    )

    const mapPermissions = new Set<string>()

    for (const role of permissions) {
      if (!role) continue

      for (const permission of role.permissions) {
        mapPermissions.add(permission)
      }
    }

    request.user.roles = user.role.names as RoleEnum[]

    return mapPermissions
  }

  private reject({ request, message, code, operation, metadata }: AuthorizationGuardRejectInput): never {
    finishTracingWithError(request, AuthorizationException.STATUS, code as string)

    throw new AuthorizationException({
      message,
      metadata: {
        ...metadata,
        operation: `${this.constructor.name}.${operation}`,
        code
      }
    })
  }
}

class AuthorizationException extends ApiForbiddenException {
  constructor({ message, metadata }: ApiExceptionOptions) {
    super({ message, metadata })
  }
}

type AuthorizationGuardRejectInput = {
  request: AppFastifyRequest
} & PickProperties<BaseException, 'operation' | 'message' | 'code'> & {
    metadata?: Omit<ParametersType, 'operation' | 'code'>
  }
