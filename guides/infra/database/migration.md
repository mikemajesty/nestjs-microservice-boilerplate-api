# Database Migrations

A schema class describes how the application reads and writes data. A migration changes data or database structure that already exists. Keep migrations as historical, reviewable changes; do not rewrite an applied migration to match the current schema.

## MongoDB

Mongo migrations implement `IMongoMigration` from `@mikemajesty/mongo-migration`. Each class has a stable `version` and `up`/`down` methods. The CLI registers migrations explicitly in `src/infra/database/mongo/migrations/cli.ts`; add each new migration there.

```typescript
export class CreateCatsCollection implements IMongoMigration {
  get version(): string {
    return '0001'
  }

  async up(db: Db): Promise<void> {
    await db.createCollection('cats')
  }

  async down(db: Db): Promise<void> {
    await db.dropCollection('cats')
  }
}
```

Use fixed collection names and identifiers in migrations. Migrations record historical database decisions; they should not import the current schema to derive names that could change later. `0002_createFencingTokenSequence.ts` is an example of initializing Mongo's shared fencing counter.

Commands:

```bash
npm run migration-mongo:create
npm run migration-mongo:run
npm run migration-mongo:rollback
npm run migration-mongo:status
```

## PostgreSQL

PostgreSQL migrations implement TypeORM's `MigrationInterface`. Use the `QueryRunner` for SQL and transactional database operations. The CLI DataSource loads files from `src/infra/database/postgres/migrations/`; use timestamped filenames and keep each migration's `up` and `down` behavior paired where rollback is safe.

The schema describes the current TypeORM mapping, while the migration contains the SQL needed to move an existing database to that structure. Keep migration literals fixed rather than importing names from the current schema.

Commands:

```bash
npm run migration-postgres:create
npm run migration-postgres:run
npm run migration-postgres:undo
```

`npm run migration:run` runs both database migration commands. PostgreSQL schema synchronization is disabled in the CLI DataSource; use migrations to update a persisted database. The runtime module enables synchronization only for local mode.
