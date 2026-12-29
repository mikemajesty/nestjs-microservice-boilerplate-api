import type { ResetPasswordEntity } from '@/core/reset-password/entity/reset-password'
import type { IResetPasswordRepository } from '@/core/reset-password/repository/reset-password'
import { ResetPasswordPostgresSchema } from '@/infra/database/postgres/schemas/reset-password'
import type { PickProperties } from '@/utils/types'

import type { ITestFixture } from './adpater'
import { DatabaseFixture } from './database-fixture'

export class ResetPasswordFixture
  extends DatabaseFixture<ResetPasswordPostgresSchema>
  implements PickProperties<ITestFixture<ResetPasswordEntity>, 'down'>
{
  constructor() {
    super(ResetPasswordPostgresSchema)
  }

  async down(repository: IResetPasswordRepository): Promise<void> {
    await this.deleteAllRows(repository)
  }
}
