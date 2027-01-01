/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/repository.md
 */
import { Injectable } from '@nestjs/common'

import { UserEntity } from '@/core/user/entity/user'
import { IUserRepository } from '@/core/user/repository/user'
import { UserListInput, UserListOutput } from '@/core/user/use-cases/user-list'
import { UserPostgresModel, UserPostgresModelRepository } from '@/infra/database/postgres/schemas/user'
import { PostgresRepository } from '@/infra/repository/postgres/repository'
import { WithDatabaseErrorContext } from '@/infra/repository/utils'
import { SearchTypeEnum, TransformSort, TransformTypeormSearch } from '@/utils/decorators'
import { ApiUnprocessableEntityException } from '@/utils/exception'

export type UserRepositoryArgs = {
  readonly repository: UserPostgresModelRepository
}

@Injectable()
@WithDatabaseErrorContext
export class UserRepository extends PostgresRepository<UserPostgresModel, UserEntity> implements IUserRepository {
  private readonly args: UserRepositoryArgs

  constructor(args: UserRepositoryArgs) {
    super({ repository: args.repository, entity: UserEntity })
    this.args = args
  }

  @TransformTypeormSearch<UserEntity>([
    { name: 'email', type: SearchTypeEnum.equal },
    { name: 'name', type: SearchTypeEnum.like }
  ])
  @TransformSort<UserEntity>({ name: 'email' }, { name: 'name' }, { name: 'createdAt' })
  async paginate(input: UserListInput): Promise<UserListOutput> {
    return this.applyPagination(input, { roles: true })
  }

  /**
   * Executes a function within a transaction that has a specified deadline.
   * @param timeoutMs The maximum time in milliseconds the transaction is allowed to run.
   * @param fn The function to execute within the transaction.
   * @returns The result of the function.
   * @throws ApiUnprocessableEntityException if the timeout is not a positive integer.
   * @throws DatabaseError if any database error occurs during the transaction.
   */
  async withDeadline<R>(timeoutMs: number, fn: (repository: UserRepository) => Promise<R>): Promise<R> {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      throw new ApiUnprocessableEntityException({
        message: 'User repository deadline must be a positive integer in milliseconds',
        metadata: { code: 'USER_REPOSITORY_DEADLINE_INVALID' }
      })
    }

    const queryRunner = this.args.repository.manager.dataSource.createQueryRunner()
    const client: PgClientWithParameters = await queryRunner.connect()
    const previousQueryTimeout = client.connectionParameters.query_timeout
    client.connectionParameters.query_timeout = timeoutMs + 300

    try {
      await queryRunner.startTransaction()
      await queryRunner.query(`SET LOCAL statement_timeout = ${timeoutMs}`)

      const repository = new UserRepository({
        repository: queryRunner.manager.getRepository(this.args.repository.target)
      })
      const result = await fn(repository)

      await queryRunner.commitTransaction()
      return result
    } catch (error) {
      if (queryRunner.isTransactionActive) {
        await queryRunner.rollbackTransaction()
      }

      throw error
    } finally {
      // Never leak the deadline: the connection goes back to the pool with its original timeout.
      client.connectionParameters.query_timeout = previousQueryTimeout
      await queryRunner.release()
    }
  }
}

/** pg reads `connectionParameters.query_timeout` on every query (pg/lib/client.js); @types/pg does not declare it. */
type PgClientWithParameters = { connectionParameters: { query_timeout?: number } }
