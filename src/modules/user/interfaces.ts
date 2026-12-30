/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/adapter.md
 */
import type {
  UserChangePasswordInput,
  UserChangePasswordOutput,
  UserChangePasswordParamsInput
} from '@/core/user/use-cases/user-change-password'
import type { UserCreateInput, UserCreateOutput } from '@/core/user/use-cases/user-create'
import type { UserDeleteInput, UserDeleteOutput } from '@/core/user/use-cases/user-delete'
import type { UserGetByIdInput, UserGetByIdOutput } from '@/core/user/use-cases/user-get-by-id'
import type { UserListInput, UserListOutput } from '@/core/user/use-cases/user-list'
import type { UserUpdateInput, UserUpdateOutput, UserUpdateParamsInput } from '@/core/user/use-cases/user-update'
import type { IUsecase } from '@/utils/domain/usecase'
import type { ApiTracingInput } from '@/utils/request'

export abstract class IUserCreate implements IUsecase {
  abstract execute(input: UserCreateInput, trace: ApiTracingInput): Promise<UserCreateOutput>
}

export abstract class IUserUpdate implements IUsecase {
  abstract execute(input: UserUpdateInput, params: UserUpdateParamsInput): Promise<UserUpdateOutput>
}

export abstract class IUserList implements IUsecase {
  abstract execute(input: UserListInput): Promise<UserListOutput>
}

export abstract class IUserDelete implements IUsecase {
  abstract execute(input: UserDeleteInput, trace: ApiTracingInput): Promise<UserDeleteOutput>
}

export abstract class IUserGetById implements IUsecase {
  abstract execute(input: UserGetByIdInput): Promise<UserGetByIdOutput>
}

export abstract class IUserChangePassword implements IUsecase {
  abstract execute(
    input: UserChangePasswordInput,
    params: UserChangePasswordParamsInput
  ): Promise<UserChangePasswordOutput>
}
