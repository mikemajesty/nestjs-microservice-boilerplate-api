/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ICatRepository } from '@/core/cat/repository/cat'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'

import { CatEntity, CatEntitySchema, CatNotFoundException } from '../entity/cat'

export const CatDeleteSchema = CatEntitySchema.pick({
  id: true
})

export type CatDeleteUsecaseArgs = {
  readonly repository: ICatRepository
}

@WithErrorOperation()
export class CatDeleteUsecase implements IUsecase {
  private readonly args: CatDeleteUsecaseArgs

  constructor(args: CatDeleteUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(CatDeleteSchema)
  async execute({ id }: CatDeleteInput): Promise<CatDeleteOutput> {
    const cat = await this.args.repository.findById(id)

    if (!cat) {
      throw new CatNotFoundException({ identifier: id })
    }

    cat.deactivate()

    await this.args.repository.softRemove({ id: cat.id })

    return cat.toData()
  }
}

export type CatDeleteInput = InferSchema<typeof CatDeleteSchema>
export type CatDeleteOutput = CatEntity
