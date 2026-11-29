/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/repository.md
 */
import { IRepository } from '@/infra/repository'

import type { RoleEntity } from '../entity/role'
import type { RoleListInput, RoleListOutput } from '../use-cases/role-list'

export abstract class IRoleRepository extends IRepository<RoleEntity> {
  abstract paginate(input: RoleListInput): Promise<RoleListOutput>
}
