/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/test.md
 */
import { Test } from '@nestjs/testing'

import { RoleEntity, RoleEntitySchema, RoleEnum, RoleNotFoundException } from '@/core/role/entity/role'
import { IRoleRepository } from '@/core/role/repository/role'
import { ILoggerAdapter, LoggerModule } from '@/infra/logger'
import type { CreatedModel } from '@/infra/repository'
import type { InProcessEventEmitterOutput } from '@/libs/event-emitter';
import { IInProcessEventEmitterAdapter } from '@/libs/event-emitter'
import { IUserCreate } from '@/modules/user/interfaces'
import { ApiConflictException, ApiNotFoundException } from '@/utils/exception'
import { Schema } from '@/utils/schema'
import { MockUtils, TestUtils } from '@/utils/test'
import { PasswordFixture } from '@/utils/test/e2e'

import { UserEntity, UserEntitySchema } from '../../entity/user'
import { UserPasswordEntity, UserPasswordEntitySchema } from '../../entity/user-password'
import { IUserRepository } from '../../repository/user'
import type { UserCreateInput } from '../user-create'
import { UserCreateSchema, UserCreateUsecase } from '../user-create'

describe(UserCreateUsecase.name, () => {
  let usecase: IUserCreate
  let repository: IUserRepository
  let roleRepository: IRoleRepository

  beforeEach(async () => {
    const app = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        TestUtils.mockProvider(IUserRepository),
        TestUtils.mockProvider(IRoleRepository),
        TestUtils.mockProvider(IInProcessEventEmitterAdapter, {
          emit: TestUtils.mockReturnValue<InProcessEventEmitterOutput>()
        }),
        {
          provide: IUserCreate,
          useFactory: (
            userRepository: IUserRepository,
            logger: ILoggerAdapter,
            event: IInProcessEventEmitterAdapter,
            roleRepository: IRoleRepository
          ) => {
            return new UserCreateUsecase(userRepository, logger, event, roleRepository)
          },
          inject: [IUserRepository, ILoggerAdapter, IInProcessEventEmitterAdapter, IRoleRepository]
        }
      ]
    }).compile()

    usecase = app.get(IUserCreate)
    repository = app.get(IUserRepository)
    roleRepository = app.get(IRoleRepository)
  })

  test('when no input is specified, should expect an error', async () => {
    await TestUtils.expectZodError(
      () => usecase.execute({} as UserCreateInput, MockUtils.Tracing()),
      (issues) => {
        expect(issues).toEqual([
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<UserCreateInput>('email')
          },
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<UserCreateInput>('name')
          },
          {
            message: 'Invalid input: expected string, received undefined',
            path: TestUtils.nameOf<UserCreateInput>('password')
          },
          {
            message: 'Invalid input: expected array, received undefined',
            path: TestUtils.nameOf<UserCreateInput>('roles')
          }
        ])
      }
    )
  })

  const input = Schema.mock(UserCreateSchema).generate()

  test('when role not found, should expect an error', async () => {
    roleRepository.findIn = TestUtils.mockResolvedValue<RoleEntity[]>([])

    await expect(usecase.execute(input, MockUtils.Tracing())).rejects.toThrow(ApiNotFoundException)
  })

  const roles = Schema.mock(RoleEntitySchema).generateMany(2, {
    overrides: {
      permissions: []
    },
    factory: (data) => new RoleEntity(data)
  })

  const password = Schema.mock(UserPasswordEntitySchema).generate({
    overrides: {
      password: `8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918`
    },
    factory: (data) => new UserPasswordEntity(data)
  })

  const user = Schema.mock(UserEntitySchema).generate({
    overrides: {
      roles,
      password
    },
    factory: (data) => new UserEntity(data)
  })

  test('when user role is greater than database role, should expect an error', async () => {
    roleRepository.findIn = TestUtils.mockResolvedValue<RoleEntity[]>([roles.at(1)])

    const input: UserCreateInput = {
      email: MockUtils.faker.internet.email(),
      name: MockUtils.faker.internet.displayName(),
      password: MockUtils.faker.internet.password(),
      roles: Object.values(RoleEnum)
    }
    await expect(usecase.execute(input, MockUtils.Tracing())).rejects.toThrow(RoleNotFoundException)
  })

  test('when user already exists, should expect an error', async () => {
    roleRepository.findIn = TestUtils.mockResolvedValue<RoleEntity[]>(roles)
    repository.findOne = TestUtils.mockResolvedValue<UserEntity>(user.clone())

    await expect(usecase.execute(input, MockUtils.Tracing())).rejects.toThrow(ApiConflictException)
  })

  test('when password is already hashed, should expect an error', async () => {
    roleRepository.findIn = TestUtils.mockResolvedValue<RoleEntity[]>(roles)
    repository.findOne = TestUtils.mockResolvedValue<UserEntity>(null)

    await expect(
      usecase.execute({ ...input, password: PasswordFixture.MASKED.hash }, MockUtils.Tracing())
    ).rejects.toThrow(ApiConflictException)
  })

  test('when user created successfully, should expect a user', async () => {
    roleRepository.findIn = TestUtils.mockResolvedValue<RoleEntity[]>(roles)
    repository.findOne = TestUtils.mockResolvedValue<UserEntity>(null)
    const createOutput = { created: true, id: MockUtils.UUID() }
    repository.create = TestUtils.mockResolvedValue<CreatedModel>(createOutput)

    await expect(usecase.execute(input, MockUtils.Tracing())).resolves.toEqual(createOutput)
  })
})
