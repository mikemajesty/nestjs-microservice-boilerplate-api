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
import { TypeORMRepository } from '@/infra/repository/postgres/repository'
import { DateUtils } from '@/utils/date'

@Injectable()
export class ResetPasswordRepository
  extends TypeORMRepository<ResetPasswordPostgresModel, ResetPasswordEntity>
  implements IResetPasswordRepository
{
  constructor(readonly repository: ResetPasswordPostgresModelRepository) {
    super(repository, ResetPasswordEntity)
  }

  async findByIdUserId(id: string): Promise<ResetPasswordEntity | null> {
    const date = DateUtils.toDate(DateUtils.subtractElapsedTime(DateUtils.currentInstant(), { minutes: 30 }))
    const model = await this.repository.findOne({
      where: { user: { id }, createdAt: MoreThan(date) } as FindOptionsWhere<unknown>
    })
    return model ? this.hydrate(model) : null
  }
}
