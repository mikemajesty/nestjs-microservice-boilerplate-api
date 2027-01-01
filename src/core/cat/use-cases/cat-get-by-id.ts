/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { CatEntitySchema, CatNotFoundException } from '@/core/cat/entity/cat'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'

import { CatEntity } from '../entity/cat'
import { ICatRepository } from '../repository/cat'

export const CatGetByIdSchema = CatEntitySchema.pick({
  id: true
})

export type CatGetByIdUsecaseArgs = {
  readonly repository: ICatRepository
}

@WithErrorOperation()
export class CatGetByIdUsecase implements IUsecase {
  private readonly args: CatGetByIdUsecaseArgs

  constructor(args: CatGetByIdUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(CatGetByIdSchema)
  async execute({ id }: CatGetByIdInput): Promise<CatGetByIdOutput> {
    const cat = await this.args.repository.findById(id)

    if (!cat) {
      throw new CatNotFoundException({ identifier: id })
    }

    return cat.toData()
  }
}

export type CatGetByIdInput = InferSchema<typeof CatGetByIdSchema>
export type CatGetByIdOutput = CatEntity
