/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/adapter.md
 */
import type { PermissionCreateInput, PermissionCreateOutput } from '@/core/permission/use-cases/permission-create'
import type { PermissionDeleteInput, PermissionDeleteOutput } from '@/core/permission/use-cases/permission-delete'
import type { PermissionGetByIdInput, PermissionGetByIdOutput } from '@/core/permission/use-cases/permission-get-by-id'
import type { PermissionListInput, PermissionListOutput } from '@/core/permission/use-cases/permission-list'
import type {
  PermissionUpdateInput,
  PermissionUpdateOutput,
  PermissionUpdateParamsInput
} from '@/core/permission/use-cases/permission-update'
import type { IUsecase } from '@/utils/domain/usecase'

export abstract class IPermissionCreate implements IUsecase {
  abstract execute(input: PermissionCreateInput): Promise<PermissionCreateOutput>
}

export abstract class IPermissionUpdate implements IUsecase {
  abstract execute(input: PermissionUpdateInput, params: PermissionUpdateParamsInput): Promise<PermissionUpdateOutput>
}

export abstract class IPermissionGetById implements IUsecase {
  abstract execute(input: PermissionGetByIdInput): Promise<PermissionGetByIdOutput>
}

export abstract class IPermissionList implements IUsecase {
  abstract execute(input: PermissionListInput): Promise<PermissionListOutput>
}

export abstract class IPermissionDelete implements IUsecase {
  abstract execute(input: PermissionDeleteInput): Promise<PermissionDeleteOutput>
}
