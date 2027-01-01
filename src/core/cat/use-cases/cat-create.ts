/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/usecase.md
 */
import { CreatedModel } from '@/infra/repository'
import { ValidateSchema, WithErrorOperation } from '@/utils/decorators'
import { IUsecase } from '@/utils/domain/usecase'
import { InferSchema } from '@/utils/schema'
import { UUIDUtils } from '@/utils/uuid'

import { CatEntity, CatEntitySchema } from '../entity/cat'
import { ICatRepository } from '../repository/cat'

export const CatCreateSchema = CatEntitySchema.pick({
  name: true,
  breed: true,
  age: true
})

export type CatCreateUsecaseArgs = {
  readonly repository: ICatRepository
}

@WithErrorOperation()
export class CatCreateUsecase implements IUsecase {
  private readonly args: CatCreateUsecaseArgs

  constructor(args: CatCreateUsecaseArgs) {
    this.args = args
  }

  @ValidateSchema(CatCreateSchema)
  async execute(input: CatCreateInput): Promise<CatCreateOutput> {
    const entity = new CatEntity({ id: UUIDUtils.v4(), ...input })

    const created = await this.args.repository.create(entity.toData())

    return created
  }
}

export type CatCreateInput = InferSchema<typeof CatCreateSchema>
export type CatCreateOutput = CreatedModel
