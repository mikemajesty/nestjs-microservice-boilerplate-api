# Repository (Implementation)

The Repository in `modules/` is the **concrete implementation** of the abstract repository defined in `core/`. This is where database-specific code lives.

## Where Abstraction Becomes Real

```
Core (abstraction)                    →  Modules (implementation)
─────────────────────────────────────────────────────────────────
ICatRepository extends IRepository    →  CatRepository extends MongoRepository
IUserRepository extends IRepository   →  UserRepository extends PostgresRepository
```

The Module then binds them together:

```typescript
// module.ts
{ provide: ICatRepository, useFactory: ... → new CatRepository({ repository }) }
```

---

## Location & Naming Conventions

| Convention | Pattern                 | Example            |
| ---------- | ----------------------- | ------------------ |
| **Folder** | `src/modules/{domain}/` | `src/modules/cat/` |
| **File**   | `repository.ts`         | `repository.ts`    |
| **Class**  | `{Domain}Repository`    | `CatRepository`    |

---

## Mandatory: Extend the Generic Repository

**Every repository must extend** the appropriate generic repository:

```typescript
// MongoDB
export class CatRepository extends MongoRepository<CatMongoModel> implements ICatRepository

// PostgreSQL
export class UserRepository extends PostgresRepository<Model> implements IUserRepository
```

This is **mandatory** because:

- Generic repositories provide all CRUD operations
- Consistent API across all repositories
- Only override what you need to customize

---

## MongoDB Repository

```typescript
import { Injectable } from '@nestjs/common'

import { CatEntity } from '@/core/cat/entity/cat'
import { ICatRepository } from '@/core/cat/repository/cat'
import { CatListInput, CatListOutput } from '@/core/cat/use-cases/cat-list'
import { Cat, CatMongoModel, CatMongoModelRepository } from '@/infra/database/mongo/schemas/cat'
import { MongoRepository } from '@/infra/repository'
import { TransformMongooseSearch, SearchTypeEnum, TransformSort } from '@/utils/decorators'
import { IEntity } from '@/utils/domain'
import { FilterQuery } from '@/utils/mongoose'

@Injectable()
export class CatRepository extends MongoRepository<CatMongoModel, CatEntity> implements ICatRepository {
  constructor(args: CatRepositoryArgs) {
    super({ repository: args.repository, entity: CatEntity })
  }

  @TransformSort<CatEntity>({ name: 'createdAt' }, { name: 'breed' })
  @TransformMongooseSearch<CatEntity>([
    { name: 'name', type: SearchTypeEnum.like },
    { name: 'breed', type: SearchTypeEnum.like },
    { name: 'age', type: SearchTypeEnum.equal, format: 'Number' }
  ])
  async paginate(input: CatListInput): Promise<CatListOutput> {
    return this.applyPagination(input)
  }
}

export type CatRepositoryArgs = {
  readonly repository: CatMongoModelRepository
}
```

**Key elements:**

- `extends MongoRepository<CatMongoModel, CatEntity>` — Generic Mongo operations with domain entity hydration
- `implements ICatRepository` — Core abstraction contract
- `CatMongoModelRepository` — Schema-exported alias for the paginated Mongoose model
- Constructor receives an args object containing the Mongoose model

---

## PostgreSQL Repository

```typescript
import { Injectable } from '@nestjs/common'
import { Repository } from 'typeorm'

import { UserEntity } from '@/core/user/entity/user'
import { IUserRepository } from '@/core/user/repository/user'
import { UserListInput, UserListOutput } from '@/core/user/use-cases/user-list'
import { UserSchema } from '@/infra/database/postgres/schemas/user'
import { PostgresRepository } from '@/infra/repository/postgres/repository'
import { TransformTypeormSearch, SearchTypeEnum, TransformSort } from '@/utils/decorators'
import { PaginationUtils } from '@/utils/pagination'

@Injectable()
export class UserRepository extends PostgresRepository<Model> implements IUserRepository {
  constructor(args: UserRepositoryArgs) {
    super({ repository: args.repository, entity: UserEntity })
  }

  @TransformTypeormSearch<UserEntity>([
    { name: 'email', type: SearchTypeEnum.equal },
    { name: 'name', type: SearchTypeEnum.like }
  ])
  @TransformSort<UserEntity>({ name: 'email' }, { name: 'name' }, { name: 'createdAt' })
  async paginate(input: UserListInput): Promise<UserListOutput> {
    const skip = PaginationUtils.calculateSkip(input)

    const [docs, total] = await this.repository.findAndCount({
      take: input.limit,
      skip,
      order: input.sort as FindOptionsOrder<unknown>,
      where: input.search as FindOptionsWhere<unknown>
    })

    return { docs: docs as UserEntity[], limit: input.limit, page: input.page, total }
  }
}

export type UserRepositoryArgs = {
  readonly repository: Repository<Model>
}
```

**Key elements:**

- `extends PostgresRepository<Model>` — Generic TypeORM operations
- `implements IUserRepository` — Core abstraction contract
- Constructor receives the TypeORM `Repository`

---

## Constructor Differences

| Database       | Constructor Parameter | Type                      |
| -------------- | --------------------- | ------------------------- |
| **MongoDB**    | `{ repository }`      | `CatMongoModelRepository` |
| **PostgreSQL** | `{ repository }`      | `Repository<Schema>`      |

---

## Decorators for Pagination

### `@TransformSort`

Validates that only allowed fields can be used for sorting:

```typescript
@TransformSort<CatEntity>({ name: 'createdAt' }, { name: 'breed' })
async paginate(input: CatListInput): Promise<CatListOutput>
```

See [TransformSort](../decorators/transform-sort.md).

### `@TransformMongooseSearch`

Converts search input to Mongoose query format:

```typescript
@TransformMongooseSearch<CatEntity>([
  { name: 'name', type: SearchTypeEnum.like },
  { name: 'breed', type: SearchTypeEnum.like },
  { name: 'age', type: SearchTypeEnum.equal, format: 'Number' }
])
```

See [TransformMongooseSearch](../decorators/transform-mongoose-search.md).

### `@TransformTypeormSearch`

Converts search input to TypeORM query format:

```typescript
@TransformTypeormSearch<UserEntity>([
  { name: 'email', type: SearchTypeEnum.equal },
  { name: 'name', type: SearchTypeEnum.like }
])
```

See [TransformTypeormSearch](../decorators/transform-typeorm-search.md).

---

## Binding in Module

The Module binds the abstract `ICatRepository` to the concrete `CatRepository`:

```typescript
// MongoDB
{
  provide: ICatRepository,
  useFactory: async (connection: Connection) => {
    const repository = connection.model<CatMongoModel, Model>(Cat.name, CatSchema as Schema)
    repository.connection = connection
    return new CatRepository({ repository })
  },
  inject: [getConnectionToken(ConnectionName.CATS)]
}

// PostgreSQL
{
  provide: IUserRepository,
  useFactory: (repository: UserPostgresModel) => {
    return new UserRepository({ repository })
  },
  inject: [new UserSchema().repository()]
}
```

See [Module](./module.md) for full details.

---

## Related Links

- [Repository (Core)](../core/repository.md) — Abstract interface
- [Module](./module.md) — Where binding happens
- [MongoRepository](../infra/repository.md) — Generic MongoDB repository
- [PostgresRepository](../infra/repository.md) — Generic PostgreSQL repository
- [TransformSort](../decorators/transform-sort.md) — Sort validation
- [TransformMongooseSearch](../decorators/transform-mongoose-search.md) — Mongoose filter conversion
- [TransformTypeormSearch](../decorators/transform-typeorm-search.md) — TypeORM filter conversion
