/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/repository.md
 */
import { Injectable } from '@nestjs/common'
import { FindOptionsWhere, MoreThan } from 'typeorm'

import { ResetPasswordEntity } from '@/core/reset-password/entity/reset-password'
import { IResetPasswordRepository } from '@/core/reset-password/repository/reset-password'
import {
  ResetPasswordPostgresModel,
  ResetPasswordPostgresModelRepository
} from '@/infra/database/postgres/schemas/reset-password'
import { PostgresRepository } from '@/infra/repository/postgres/repository'
import { DateUtils } from '@/utils/date'

export type ResetPasswordRepositoryArgs = {
  readonly repository: ResetPasswordPostgresModelRepository
}
@Injectable()
export class ResetPasswordRepository
  extends PostgresRepository<ResetPasswordPostgresModel, ResetPasswordEntity>
  implements IResetPasswordRepository
{
  private readonly args: ResetPasswordRepositoryArgs

  constructor(args: ResetPasswordRepositoryArgs) {
    super({ repository: args.repository, entity: ResetPasswordEntity })
    this.args = args
  }

  async findByIdUserId(id: string): Promise<ResetPasswordEntity | null> {
    const date = DateUtils.toDate(DateUtils.subtractElapsedTime(DateUtils.currentInstant(), { minutes: 30 }))
    const model = await this.args.repository.findOne({
      where: { user: { id }, createdAt: MoreThan(date) } as FindOptionsWhere<unknown>
    })
    return model ? this.hydrate(model) : null
  }
}
