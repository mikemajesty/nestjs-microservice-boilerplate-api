/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/adapter.md
 */
import type {
  RoleAddPermissionInput,
  RoleAddPermissionOutput,
  RoleAddPermissionParamsInput
} from '@/core/role/use-cases/role-add-permission'
import type { RoleCreateInput, RoleCreateOutput } from '@/core/role/use-cases/role-create'
import type { RoleDeleteInput, RoleDeleteOutput } from '@/core/role/use-cases/role-delete'
import type {
  RoleDeletePermissionInput,
  RoleDeletePermissionOutput,
  RoleDeletePermissionParamsInput
} from '@/core/role/use-cases/role-delete-permission'
import type { RoleGetByIdInput, RoleGetByIdOutput } from '@/core/role/use-cases/role-get-by-id'
import type { RoleListInput, RoleListOutput } from '@/core/role/use-cases/role-list'
import type { RoleUpdateInput, RoleUpdateOutput, RoleUpdateParamsInput } from '@/core/role/use-cases/role-update'
import type { IUsecase } from '@/utils/domain/usecase'

export abstract class IRoleCreate implements IUsecase {
  abstract execute(input: RoleCreateInput): Promise<RoleCreateOutput>
}

export abstract class IRoleUpdate implements IUsecase {
  abstract execute(input: RoleUpdateInput, params: RoleUpdateParamsInput): Promise<RoleUpdateOutput>
}

export abstract class IRoleGetById implements IUsecase {
  abstract execute(input: RoleGetByIdInput): Promise<RoleGetByIdOutput>
}

export abstract class IRoleList implements IUsecase {
  abstract execute(input: RoleListInput): Promise<RoleListOutput>
}

export abstract class IRoleDelete implements IUsecase {
  abstract execute(input: RoleDeleteInput): Promise<RoleDeleteOutput>
}

export abstract class IRoleAddPermission implements IUsecase {
  abstract execute(
    input: RoleAddPermissionInput,
    params: RoleAddPermissionParamsInput
  ): Promise<RoleAddPermissionOutput>
}

export abstract class IRoleDeletePermission implements IUsecase {
  abstract execute(
    input: RoleDeletePermissionInput,
    params: RoleDeletePermissionParamsInput
  ): Promise<RoleDeletePermissionOutput>
}
