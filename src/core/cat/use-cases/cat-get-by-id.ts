/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { CatEntitySchema, CatNotFoundException } from '@/core/cat/entity/cat'
import { ValidateSchema } from '@/utils/decorators'
import { InferSchema } from '@/utils/schema'
import { IUsecase } from '@/utils/usecase'

import { CatEntity } from '../entity/cat'
import { ICatRepository } from '../repository/cat'

export const CatGetByIdSchema = CatEntitySchema.pick({
  id: true
})

export class CatGetByIdUsecase implements IUsecase {
  constructor(private readonly catRepository: ICatRepository) {}

  @ValidateSchema(CatGetByIdSchema)
  async execute({ id }: CatGetByIdInput): Promise<CatGetByIdOutput> {
    const cat = await this.catRepository.findById(id)

    if (!cat) {
      throw new CatNotFoundException({ identifier: id })
    }

    return cat.toData()
  }
}

export type CatGetByIdInput = InferSchema<typeof CatGetByIdSchema>
export type CatGetByIdOutput = CatEntity
