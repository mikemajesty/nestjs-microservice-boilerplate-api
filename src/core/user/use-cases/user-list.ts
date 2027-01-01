/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { PaginationInput, PaginationOutput, PaginationSchema } from '@/utils/pagination'
import { Schema } from '@/utils/schema'
import { SearchSchema } from '@/utils/search'
import { SortSchema } from '@/utils/sort'

import { UserEntity } from '../entity/user'
import { IUserRepository } from '../repository/user'

export const UserListSchema = Schema.intersection(PaginationSchema, SortSchema.and(SearchSchema))

export type UserListUsecaseArgs = {
  readonly repository: IUserRepository
}
@WithErrorOperation()
export class UserListUsecase implements IUsecase {
  private readonly args: UserListUsecaseArgs

  constructor(args: UserListUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(UserListSchema)
  async execute(input: UserListInput): Promise<UserListOutput> {
    return await this.args.repository.paginate(input)
  }
}

export type UserListInput = PaginationInput<UserEntity>
export type UserListOutput = PaginationOutput<UserEntity>
