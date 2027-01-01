# Database Schemas

Database schemas are persistence mappings, not domain entities. Keep domain validation and behavior in `src/core/{domain}/entity/`. Keep database-specific collection/table names, columns, indexes, relations, plugins, and database factory methods in `src/infra/database/{mongo,postgres}/schemas/`.

Both kinds expose a method named `repository`, but its return value is intentionally database-specific:

```typescript
interface IMongoSchema<T extends MongoDocument> {
  repository(connection: Connection): MongoRepositoryModelSessionType<PaginateModel<T>>
  connectionName: string
}

interface IPostgresSchema {
  repository(): AnyFunction | string
  connectionName: string
}
```

`IMongoSchema.repository(connection)` creates or retrieves a Mongoose model on the caller's connection. `IPostgresSchema.repository()` returns the Nest injection token for the TypeORM repository. Both schema contracts expose `connectionName`; the consuming module uses it to inject the Mongo connection or register the PostgreSQL feature repository. Repository behavior remains in `src/infra/repository/`.

## MongoDB

A Mongo schema uses `@nestjs/mongoose` decorators and builds a Mongoose schema with `SchemaFactory`. `CatMongo` in `src/infra/database/mongo/schemas/cat.ts` is the reference implementation.

Important parts of `CatMongo`:

- `CatMongoModel` combines the Mongoose `Document` with `CatEntity`, so repository results retain the domain entity shape.
- `_id` is stored as a string to match the domain UUID. The `id` virtual exposes that value using the repository's common `id` property.
- `deletedAt` and the partial indexes support active-record queries without duplicating soft-delete state in callers.
- The pagination plugin is attached because `MongoRepository.applyPagination` calls the model's `paginate` method.
- `repository(connection)` calls `connection.model(...)`. Passing the connection explicitly avoids registering the model on Mongoose's global/default connection and lets runtime and tests use the same schema on their own connections.
- `connectionName` is set on the schema (for example, `MongoConnectionName.PRIMARY`); the module injects that named connection with `getConnectionToken(schema.connectionName)`.

The module injects the connection named by the schema, creates the model
through its factory, and wraps it in `CatRepository`:

```typescript
const schema = new CatMongo()

{
  provide: ICatRepository,
  useFactory: (connection: Connection) => {
    const model = schema.repository(connection)
    model.connection = connection
    return new CatRepository({ repository: model })
  },
  inject: [getConnectionToken(schema.connectionName)]
}
```

The same factory is useful in integration tests that need the real Cat repository without booting `CatModule`:

```typescript
const schema = new CatMongo()
const connection = mongoContainer.getConnection()
const model = schema.repository(connection)
model.connection = connection
const repository = new CatRepository({ repository: model })
```

Use the repository for feature operations and assertions. Use the model directly only when the test specifically exercises Mongoose behavior that the repository does not expose. `FencingCounterMongo` uses the same `IMongoSchema<T>` pattern for its separate counter collection.

When adding a Mongo schema:

1. Define the document type from `Document` and the corresponding domain entity.
2. Set the collection name explicitly and map `_id`/`id` consistently with the entity.
3. Add the indexes, timestamps, soft-delete field, and plugins required by actual repository operations.
4. Implement `repository(connection)` to create or retrieve the model on the supplied connection.
5. Register that model through the feature module's provider, then expose the domain repository interface.

## PostgreSQL

A PostgreSQL schema is a TypeORM entity that maps a table. `RolePostgresSchema` in `src/infra/database/postgres/schemas/role.ts` is the reference for the schema repository method; `UserPostgresSchema` shows relations.

`RolePostgresSchema.repository()` returns `getRepositoryToken(RolePostgresSchema, this.connectionName)`. It does not create a repository instance. The schema's `connectionName` is the source of truth for both the repository token and the feature registration:

```typescript
const schema = new RolePostgresSchema()
TypeOrmModule.forFeature([RolePostgresSchema], schema.connectionName)

{
  provide: IRoleRepository,
  useFactory: (repository: RolePostgresModelRepository) => new RoleRepository({ repository }),
  inject: [schema.repository()]
}
```

Keeping token construction on the schema prevents each module from rebuilding the named-connection token and accidentally injecting a repository from another connection. Tests can use `TestPostgresContainer.getDomainRepository(...)` when they need the project's schema repository; use its native repository only for setup or assertions that specifically require TypeORM operations outside the domain repository.

The schema owns the connection name. Set it on the entity class and use that
same value in `TypeOrmModule.forFeature` and `getRepositoryToken`:

```typescript
export class RolePostgresSchema implements IPostgresSchema {
  connectionName = PostgresConnectionName.PRIMARY

  repository(): AnyFunction | string {
    return getRepositoryToken(RolePostgresSchema, this.connectionName)
  }
}
```

Do not move `PostgresConnectionName.PRIMARY` into the consuming module as a
separate connection declaration.

When adding a PostgreSQL schema:

1. Define an `@Entity` with the explicit table name and mapped columns.
2. Add TypeORM relations and indexes that support actual queries.
3. Use `@CreateDateColumn`, `@UpdateDateColumn`, and `@DeleteDateColumn` for the standard timestamp and soft-delete fields where the table needs them.
4. Set `connectionName` and implement `IPostgresSchema.repository()` with `getRepositoryToken(Entity, this.connectionName)`.
5. Set the schema's `connectionName` to the connection used by its `repository()` token. Register the entity in the owning module with `TypeOrmModule.forFeature([Entity], schema.connectionName)` and inject it through the schema's `repository()` token.

The TypeORM CLI and runtime DataSource discover entities from `src/infra/database/postgres/schemas/`. A new schema still needs a migration for persisted database changes; see [Migrations](./migration.md).
