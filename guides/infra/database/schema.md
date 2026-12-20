# Database Schemas

Database schemas are persistence mappings, not domain entities. Keep domain validation and behavior in `src/core/{domain}/entity/`. Keep database-specific collection/table names, columns, indexes, relations, plugins, and database factory methods in `src/infra/database/{mongo,postgres}/schemas/`.

Both kinds expose a method named `repository`, but its return value is intentionally database-specific:

```typescript
interface IMongoSchema<T> {
  repository(connection: Connection): PaginateModel<T>
}

interface IPostgresSchema {
  repository(): AnyFunction | string
}
```

`IMongoSchema.repository(connection)` creates or retrieves a Mongoose model on the caller's connection. `IPostgresSchema.repository()` returns the Nest injection token for the TypeORM repository. This centralizes connection-specific model/token creation on each schema, while leaving repository behavior in `src/infra/repository/`.

## MongoDB

A Mongo schema uses `@nestjs/mongoose` decorators and builds a Mongoose schema with `SchemaFactory`. `Cat` in `src/infra/database/mongo/schemas/cat.ts` is the reference implementation.

Important parts of `Cat`:

- `CatMongoModel` combines the Mongoose `Document` with `CatEntity`, so repository results retain the domain entity shape.
- `_id` is stored as a string to match the domain UUID. The `id` virtual exposes that value using the repository's common `id` property.
- `deletedAt` and the partial indexes support active-record queries without duplicating soft-delete state in callers.
- The pagination plugin is attached because `MongoRepository.applyPagination` calls the model's `paginate` method.
- `repository(connection)` calls `connection.model(...)`. Passing the connection explicitly avoids registering the model on Mongoose's global/default connection and lets runtime and tests use the same schema on their own connections.

The module registers the model through this factory and wraps it in `CatRepository`:

```typescript
const model = new Cat().repository(connection)
model.connection = connection
return new CatRepository(model)
```

The same factory is useful in integration tests that need the real Cat repository without booting `CatModule`:

```typescript
const repository = new CatRepository(new Cat().repository(mongoContainer.getConnection()))
```

Use the repository for feature operations and assertions. Use the model directly only when the test specifically exercises Mongoose behavior that the repository does not expose. `FencingCounter` uses the same `IMongoSchema<T>` pattern for its separate counter collection.

When adding a Mongo schema:

1. Define the document type from `Document` and the corresponding domain entity.
2. Set the collection name explicitly and map `_id`/`id` consistently with the entity.
3. Add the indexes, timestamps, soft-delete field, and plugins required by actual repository operations.
4. Implement `repository(connection)` to create or retrieve the model on the supplied connection.
5. Register that model through the feature module's provider, then expose the domain repository interface.

## PostgreSQL

A PostgreSQL schema is a TypeORM entity that maps a table. `RoleSchema` in `src/infra/database/postgres/schemas/role.ts` is the reference for the schema repository method; `UserSchema` shows relations.

`RoleSchema.repository()` returns `getRepositoryToken(RoleSchema, PostgresConnectionName.PRIMARY)`. It does not create a repository instance. The module first registers the entity with `TypeOrmModule.forFeature`, then uses the token in its provider:

```typescript
TypeOrmModule.forFeature([RoleSchema], PostgresConnectionName.PRIMARY)

{
  provide: IRoleRepository,
  useFactory: (repository: RolePostgresModelRepository) => new RoleRepository(repository),
  inject: [new RoleSchema().repository()]
}
```

Keeping token construction on the schema prevents each module from rebuilding the named-connection token and accidentally injecting a repository from another connection. Tests can use `TestPostgresContainer.getDomainRepository(...)` when they need the project's schema repository; use its native repository only for setup or assertions that specifically require TypeORM operations outside the domain repository.

When adding a PostgreSQL schema:

1. Define an `@Entity` with the explicit table name and mapped columns.
2. Add TypeORM relations and indexes that support actual queries.
3. Use `@CreateDateColumn`, `@UpdateDateColumn`, and `@DeleteDateColumn` for the standard timestamp and soft-delete fields where the table needs them.
4. Implement `IPostgresSchema.repository()` with `getRepositoryToken(Entity, PostgresConnectionName.PRIMARY)`.
5. Register the entity with `TypeOrmModule.forFeature` in the owning module and inject it through the schema's `repository()` token.

The TypeORM CLI and runtime DataSource discover entities from `src/infra/database/postgres/schemas/`. A new schema still needs a migration for persisted database changes; see [Migrations](./migration.md).
