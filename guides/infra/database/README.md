# Database Infrastructure

The database infrastructure keeps persistence mappings and schema changes separate from domain behavior:

- `src/core/{domain}/entity/` owns domain validation and behavior.
- `src/infra/database/{mongo,postgres}/schemas/` maps domain data to each database.
- `src/infra/database/{mongo,postgres}/migrations/` applies persisted structure and data changes.
- `src/modules/{domain}/module.ts` registers the schema with the selected database connection and builds the module repository.

See [Schemas](./schema.md) for the shared schema-repository pattern and its MongoDB/PostgreSQL implementations. See [Migrations](./migration.md) for database change history and commands.

## Connections

MongoDB is configured through `MongoDatabasePrimaryModule` and `MongoService`. PostgreSQL has separate configuration for the Nest runtime (`PostgresDatabasePrimaryModule`) and the TypeORM CLI (`src/infra/database/postgres/config.ts`). Runtime modules obtain connection details from the secrets adapter; migration CLIs read environment variables. Keep credentials out of source. Connection names are defined in `src/infra/database/types.ts`; use those names when registering models or repositories so Nest resolves the intended connection.

MongoDB models are created by feature modules from their schema classes, bound to the named Mongoose connection. PostgreSQL entities are discovered from the schema folder and registered by the TypeORM DataSource/feature modules. PostgreSQL migrations are disabled in the TypeORM CLI configuration until explicitly run. `npm run start:dev` and `npm run start:debug` run both migration commands before starting the app.

## Source map

```text
src/infra/database/
├── adapter.ts
├── enum.ts
├── mongo/
│   ├── module.ts
│   ├── service.ts
│   ├── schemas/
│   └── migrations/
└── postgres/
    ├── config.ts
    ├── module.ts
    ├── service.ts
    ├── schemas/
    └── migrations/
```
