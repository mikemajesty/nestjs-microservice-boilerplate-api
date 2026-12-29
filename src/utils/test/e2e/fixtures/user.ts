import type { EntityManager } from 'typeorm'

import { RoleEntity } from '@/core/role/entity/role'
import { UserEntity } from '@/core/user/entity/user'
import { UserPasswordEntity } from '@/core/user/entity/user-password'
import type { IUserRepository } from '@/core/user/repository/user'
import type { UserPostgresModel } from '@/infra/database/postgres/schemas/user'
import { UserPostgresSchema } from '@/infra/database/postgres/schemas/user'
import type { IRepository } from '@/infra/repository'
import { createRelations } from '@/infra/repository/utils'
import type { DatabaseTransaction } from '@/utils/types'
import { UUIDUtils } from '@/utils/uuid'

import { MockUtils } from '../../mock'
import type { ITestFixture } from './adpater'
import { DatabaseFixture } from './database-fixture'
import { PasswordFixture } from './password'

export class UserFixture extends DatabaseFixture<UserPostgresSchema> implements ITestFixture<UserEntity> {
  private password = new UserPasswordEntity({
    id: UUIDUtils.v4(),
    password: PasswordFixture.ADMIN.hash
  })

  public entity = new UserEntity({
    id: UUIDUtils.v4(),
    email: MockUtils.faker.internet.email(),
    name: MockUtils.faker.person.fullName(),
    password: this.password,
    roles: []
  })

  constructor() {
    super(UserPostgresSchema)
  }

  override(overrides: Partial<UserEntity>): UserEntity {
    return new UserEntity({ ...this.entity.toData(), ...overrides })
  }

  async removeRoles(userRepository: IUserRepository, role: RoleEntity): Promise<void> {
    await userRepository.runInTransaction(async (ctx: DatabaseTransaction) => {
      const context = ctx as EntityManager
      const user = await context.findOne(UserPostgresSchema, {
        where: { id: this.entity.id },
        relations: createRelations<UserEntity>({ roles: true })
      })
      if (user) {
        const userEntity = new UserEntity(user)
        userEntity.set(
          `roles`,
          user.roles.map((u) => new RoleEntity(u).toData()).filter((r) => r.id !== role.id)
        )
        await context.save(UserPostgresSchema, userEntity.toData() as UserPostgresModel)
      }
    })
  }

  async up(userRepository: IUserRepository): Promise<void> {
    await this.insertIfNotExists({
      repository: userRepository,
      entities: [this.entity],
      where: (entity) => ({ email: entity.email })
    })
  }

  async down(repository: IRepository<UserEntity>): Promise<void> {
    await this.deleteAllRows(repository)
  }
}
