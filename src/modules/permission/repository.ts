/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/repository.md
 */
import { Injectable } from '@nestjs/common'

import { PermissionEntity } from '@/core/permission/entity/permission'
import { IPermissionRepository } from '@/core/permission/repository/permission'
import { PermissionListInput, PermissionListOutput } from '@/core/permission/use-cases/permission-list'
import {
  PermissionPostgresModel,
  PermissionPostgresModelRepository
} from '@/infra/database/postgres/schemas/permission'
import { PostgresRepository } from '@/infra/repository/postgres/repository'
import { SearchTypeEnum, TransformSort, TransformTypeormSearch } from '@/utils/decorators'

export type PermissionRepositoryArgs = {
  readonly repository: PermissionPostgresModelRepository
}

@Injectable()
export class PermissionRepository
  extends PostgresRepository<PermissionPostgresModel, PermissionEntity>
  implements IPermissionRepository
{
  constructor(args: PermissionRepositoryArgs) {
    super({ repository: args.repository, entity: PermissionEntity })
  }

  @TransformTypeormSearch<PermissionEntity>([{ name: 'name', type: SearchTypeEnum.like }])
  @TransformSort<PermissionEntity>({ name: 'name' }, { name: 'createdAt' })
  async paginate(input: PermissionListInput): Promise<PermissionListOutput> {
    return this.applyPagination(input)
  }
}
