/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/repository.md
 */
import { Injectable } from '@nestjs/common'

import { RoleEntity } from '@/core/role/entity/role'
import { IRoleRepository } from '@/core/role/repository/role'
import { RoleListInput, RoleListOutput } from '@/core/role/use-cases/role-list'
import { RolePostgresModel, RolePostgresModelRepository } from '@/infra/database/postgres/schemas/role'
import { PostgresRepository } from '@/infra/repository/postgres/repository'
import { SearchTypeEnum, TransformSort, TransformTypeormSearch } from '@/utils/decorators'

export type RoleRepositoryArgs = {
  readonly repository: RolePostgresModelRepository
}

@Injectable()
export class RoleRepository extends PostgresRepository<RolePostgresModel, RoleEntity> implements IRoleRepository {
  constructor(args: RoleRepositoryArgs) {
    super({ repository: args.repository, entity: RoleEntity })
  }

  @TransformTypeormSearch<RoleEntity>([{ name: 'name', type: SearchTypeEnum.like }])
  @TransformSort<RoleEntity>({ name: 'name' }, { name: 'createdAt' })
  async paginate(input: RoleListInput): Promise<RoleListOutput> {
    return this.applyPagination(input)
  }
}
