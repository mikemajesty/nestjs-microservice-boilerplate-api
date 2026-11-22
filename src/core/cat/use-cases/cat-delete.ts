/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ICatRepository } from '@/core/cat/repository/cat'
import { ValidateSchema } from '@/utils/decorators'
import { InferSchema } from '@/utils/schema'
import { IUsecase } from '@/utils/usecase'

import { CatEntity, CatEntitySchema, CatNotFoundException } from '../entity/cat'

export const CatDeleteSchema = CatEntitySchema.pick({
  id: true
})

export class CatDeleteUsecase implements IUsecase {
  constructor(private readonly catRepository: ICatRepository) {}

  @ValidateSchema(CatDeleteSchema)
  async execute({ id }: CatDeleteInput): Promise<CatDeleteOutput> {
    const cat = await this.catRepository.findById(id)

    if (!cat) {
      throw new CatNotFoundException({ identifier: id })
    }

    cat.deactivate()

    await this.catRepository.softRemove({ id: cat.id })

    return cat.toData()
  }
}

export type CatDeleteInput = InferSchema<typeof CatDeleteSchema>
export type CatDeleteOutput = CatEntity
