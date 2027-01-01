/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { RoleEntity } from '@/core/role/entity/role'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { PaginationInput, PaginationOutput, PaginationSchema } from '@/utils/pagination'
import { Schema } from '@/utils/schema'
import { SearchSchema } from '@/utils/search'
import { SortSchema } from '@/utils/sort'

import { IRoleRepository } from '../repository/role'

export const RoleListSchema = Schema.intersection(PaginationSchema, SortSchema.and(SearchSchema))

export type RoleListUsecaseArgs = {
  readonly repository: IRoleRepository
}

@WithErrorOperation()
export class RoleListUsecase implements IUsecase {
  private readonly args: RoleListUsecaseArgs

  constructor(args: RoleListUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(RoleListSchema)
  async execute(input: RoleListInput): Promise<RoleListOutput> {
    return await this.args.repository.paginate(input)
  }
}

export type RoleListInput = PaginationInput<RoleEntity>
export type RoleListOutput = PaginationOutput<RoleEntity>
