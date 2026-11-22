/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ICatRepository } from '@/core/cat/repository/cat'
import { ILoggerAdapter } from '@/infra/logger'
import { ValidateSchema } from '@/utils/decorators'
import { InferSchema } from '@/utils/schema'
import { IUsecase } from '@/utils/usecase'

import { CatEntity, CatEntitySchema, CatNotFoundException } from '../entity/cat'

export const CatUpdateSchema = CatEntitySchema.pick({
  id: true
}).and(CatEntitySchema.omit({ id: true }).partial())

export class CatUpdateUsecase implements IUsecase {
  constructor(
    private readonly catRepository: ICatRepository,
    private readonly loggerService: ILoggerAdapter
  ) {}

  @ValidateSchema(CatUpdateSchema)
  async execute(input: CatUpdateInput): Promise<CatUpdateOutput> {
    const cat = await this.catRepository.findById(input.id)

    if (!cat) {
      throw new CatNotFoundException({ identifier: input.id })
    }

    cat.merge(input)

    await this.catRepository.updateOne({ id: cat.id }, cat.toData())

    this.loggerService.info({ message: 'cat updated.', metadata: { cat: input } })

    const updated = await this.catRepository.findById(cat.id)

    return updated!.toData()
  }
}

export type CatUpdateInput = InferSchema<typeof CatUpdateSchema>
export type CatUpdateOutput = CatEntity
