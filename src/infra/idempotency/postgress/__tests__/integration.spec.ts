/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { IdempotencySchema } from '@/infra/database/postgres/schemas/idempotency'
import { MockInfraUtils } from '@/utils/test'
import { TestPostgresContainer } from '@/utils/test/e2e'

import { IIdempotencyAdapter } from '../../adapter'
import { IdempotencyEntity } from '../../entity'
import type { IIdempotencyRepository } from '../../repository'
import { IdempotencyPostgresRepository } from '../repository'
import { IdempotencyPostgresService } from '../service'

describe(IdempotencyPostgresService.name, () => {
  describe(IIdempotencyAdapter.name, () => {
    const postgres = new TestPostgresContainer()

    let service: IIdempotencyAdapter
    let repository: IIdempotencyRepository

    beforeAll(async () => {
      await postgres.start()
      repository = postgres.getDomainRepository(IdempotencySchema, IdempotencyEntity, IdempotencyPostgresRepository)
      service = new IdempotencyPostgresService(repository, MockInfraUtils.Logger())
    })


    afterAll(async () => {
      await postgres.close()
    })

    test('when all infra is defined, should expect success', async () => {
      expect(service).toBeDefined()
      expect(repository).toBeDefined()
    })
  })
})
