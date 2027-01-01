/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { PermissionEntity } from '@/core/permission/entity/permission'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { PaginationInput, PaginationOutput, PaginationSchema } from '@/utils/pagination'
import { Schema } from '@/utils/schema'
import { SearchSchema } from '@/utils/search'
import { SortSchema } from '@/utils/sort'

import { IPermissionRepository } from '../repository/permission'

export const PermissionListSchema = Schema.intersection(PaginationSchema, SortSchema.and(SearchSchema))

export type PermissionListUsecaseArgs = {
  readonly repository: IPermissionRepository
}

@WithErrorOperation()
export class PermissionListUsecase implements IUsecase {
  private readonly args: PermissionListUsecaseArgs

  constructor(args: PermissionListUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(PermissionListSchema)
  async execute(input: PermissionListInput): Promise<PermissionListOutput> {
    return await this.args.repository.paginate(input)
  }
}

export type PermissionListInput = PaginationInput<PermissionEntity>
export type PermissionListOutput = PaginationOutput<PermissionEntity>
