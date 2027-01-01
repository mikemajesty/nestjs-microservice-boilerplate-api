/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { ICatRepository } from '@/core/cat/repository/cat'
import { ILoggerAdapter } from '@/infra/logger'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'

import { CatEntity, CatEntitySchema, CatNotFoundException } from '../entity/cat'

export const CatUpdateSchema = CatEntitySchema.omit({ id: true }).partial()

export const CatUpdateParamsSchema = CatEntitySchema.pick({
  id: true
})

export type CatUpdateUsecaseArgs = {
  readonly repository: ICatRepository
  readonly logger: ILoggerAdapter
}

@WithErrorOperation()
export class CatUpdateUsecase implements IUsecase {
  private readonly args: CatUpdateUsecaseArgs

  constructor(args: CatUpdateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(CatUpdateSchema, CatUpdateParamsSchema)
  async execute(input: CatUpdateInput, params: CatUpdateParamsInput): Promise<CatUpdateOutput> {
    const cat = await this.args.repository.findById(params.id)

    if (!cat) {
      throw new CatNotFoundException({ identifier: params.id })
    }

    cat.merge(input)

    await this.args.repository.updateOne({ id: cat.id }, cat.toData())

    this.args.logger.info({ message: 'cat updated.', metadata: { cat: input } })

    const updated = await this.args.repository.findById(cat.id)

    return updated!.toData()
  }
}

export type CatUpdateInput = InferSchema<typeof CatUpdateSchema>
export type CatUpdateParamsInput = InferSchema<typeof CatUpdateParamsSchema>

export type CatUpdateOutput = CatEntity
