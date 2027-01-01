/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/repository.md
 */
import { Injectable } from '@nestjs/common'

import { CatEntity } from '@/core/cat/entity/cat'
import { ICatRepository } from '@/core/cat/repository/cat'
import { CatListInput, CatListOutput } from '@/core/cat/use-cases/cat-list'
import { CatMongoModel, CatMongoModelRepository } from '@/infra/database/mongo/schemas/cat'
import { MongoRepository } from '@/infra/repository/mongo/repository'
import { SearchTypeEnum, TransformMongooseSearch, TransformSort } from '@/utils/decorators'

export type CatRepositoryArgs = {
  readonly repository: CatMongoModelRepository
}

@Injectable()
export class CatRepository extends MongoRepository<CatMongoModel, CatEntity> implements ICatRepository {
  constructor(args: CatRepositoryArgs) {
    super({ entity: CatEntity, repository: args.repository })
  }

  @TransformSort<CatEntity>({ name: 'createdAt' }, { name: 'breed' })
  @TransformMongooseSearch<CatEntity>([
    { name: 'name', type: SearchTypeEnum.like },
    { name: 'breed', type: SearchTypeEnum.like },
    {
      name: 'age',
      type: SearchTypeEnum.equal,
      format: 'Number'
    }
  ])
  async paginate(input: CatListInput): Promise<CatListOutput> {
    return this.applyPagination(input)
  }
}
