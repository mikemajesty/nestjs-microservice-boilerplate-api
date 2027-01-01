/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { CatEntity } from '@/core/cat/entity/cat'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { PaginationInput, PaginationOutput, PaginationSchema } from '@/utils/pagination'
import { Schema } from '@/utils/schema'
import { SearchSchema } from '@/utils/search'
import { SortSchema } from '@/utils/sort'

import { ICatRepository } from '../repository/cat'

export const CatListSchema = Schema.intersection(PaginationSchema, SortSchema).and(SearchSchema)

export type CatListUsecaseArgs = {
  readonly repository: ICatRepository
}

@WithErrorOperation()
export class CatListUsecase implements IUsecase {
  private readonly args: CatListUsecaseArgs

  constructor(args: CatListUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(CatListSchema)
  async execute(input: CatListInput): Promise<CatListOutput> {
    return await this.args.repository.paginate(input)
  }
}

export type CatListInput = PaginationInput<CatEntity>
export type CatListOutput = PaginationOutput<CatEntity>
