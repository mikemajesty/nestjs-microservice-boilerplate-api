# Database Fixtures

A fixture persists real domain entities for end-to-end tests and removes them
afterwards. Fixtures live in `src/utils/test/e2e/fixtures/` and are exported
from `@/utils/test/e2e`.

## When to create one

- **Create a fixture** when an entity must be **persisted** and is needed by
  the end-to-end tests of **more than one module**.
- **Keep the data in the suite** when only one suite uses it.
- **Use a constant class**, not a fixture, for shared data that is never
  persisted (e.g. precomputed hashes): `static readonly` values with
  `as const`, each documented with what it is for.

## Template

```typescript
export class {Entity}Fixture extends DatabaseFixture<{Entity}Schema> implements ITestFixture<{Entity}Entity> {
  public entity = new {Entity}Entity({
    id: UUIDUtils.v4(),
    // fields that drive the tests: literals or shared constants
    // irrelevant fields: MockUtils / MockUtils.faker
  })

  constructor() {
    super({Entity}Schema)
  }

  override(overrides: Partial<{Entity}Entity>): {Entity}Entity {
    return new {Entity}Entity({ ...this.entity.toData(), ...overrides })
  }

  async up(repository: I{Entity}Repository): Promise<void> {
    await this.insertIfNotExists({
      repository,
      entities: [this.entity],
      where: (entity) => ({ /* natural key, e.g. email or name */ })
    })
  }

  async down(repository: IRepository<{Entity}Entity>): Promise<void> {
    await this.deleteAllRows(repository)
  }
}
```

## Rules

### Types

- Extend `DatabaseFixture<Schema>` with the **persistence schema**; it provides
  `insertIfNotExists` and `deleteAllRows`.
- Implement `ITestFixture<Entity>` with the **domain entity**.
- Implement only the members that apply, using `Omit` or `Pick` instead of
  empty methods:
  - `OmitProperties<ITestFixture<Entity>, 'override'>` when `entity` is a list with no
    single item to override;
  - `PickProperties<ITestFixture<Entity>, 'down'>` when the fixture only cleans rows the
    API creates during the test.

### `entity`

- A **real entity instance**, or a list of them, so its invariants and
  transforms apply exactly as in production.
- Built **once per fixture instance**, in the field or the constructor.
- Ids come from `UUIDUtils.v4()`.
- Values the tests depend on are literals or shared constants; irrelevant
  values come from `MockUtils` / `MockUtils.faker`.
- Lists derived from the domain are built from their source of truth (an enum,
  the controllers' metadata) instead of a hand-written copy, so they stay in
  sync with the code.

### `override()`

- Returns a **new** entity from `entity.toData()` plus the overrides.
- Never mutates `entity`: the seeded data stays the same for every test.

### `up()`

- Persists through `insertIfNotExists`, matching by a **natural key** (email,
  name) in `where`, so calling it twice does not duplicate rows.
- Receives the repository from the Nest test module, so it writes through the
  same `DataSource` as the application.

### `down()`

- Removes the rows with `deleteAllRows`, inside a transaction of the given
  repository.
- Removing everything of that table is acceptable because each suite owns its
  container.

### Relations

- Relations are expressed by **named methods on the fixture**, never by ad-hoc
  queries in the test:
  - linking in memory, before `up()` (e.g. `add{Relation}s(...)`);
  - changing persisted relations inside `repository.runInTransaction(...)`
    (e.g. `remove{Relation}(...)`).
- A seed that combines several fixtures goes in `FixtureUtils` as a named
  function, so every suite builds the same base state the same way.

## Lifecycle in a suite

```typescript
const parentFixture = new ParentFixture()
const childFixture = new ChildFixture()

beforeAll(async () => {
  // start containers, compile the module, read the repositories
  await childFixture.down(childRepository)
  await parentFixture.down(parentRepository)
  // link the fixtures in memory (FixtureUtils), if needed
})

beforeEach(async () => {
  await parentFixture.up(parentRepository)
  await childFixture.up(childRepository)
})

afterEach(async () => {
  await childFixture.down(childRepository)
  await parentFixture.down(parentRepository)
})
```

- Fixtures are created at `describe` level, one instance per suite.
- `up()` in dependency order; `down()` in **reverse** order.
- Clean in `beforeAll` as well, so an aborted previous run does not leak rows.
- Seed in `beforeEach` and clean in `afterEach`: every test starts from the
  same state and never depends on data created by another test.

## Adding a fixture

1. Create `src/utils/test/e2e/fixtures/{entity}.ts` from the template.
2. Export it from `src/utils/test/e2e/index.ts`.
3. If it is part of a shared seed, add it to the corresponding `FixtureUtils`
   function.

## Related

- [Test standards](./standards.md)
- [Testcontainers](./containers.md)
