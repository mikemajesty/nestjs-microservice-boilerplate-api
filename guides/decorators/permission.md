# Permission

`@Permission(name)` validates a permission name and stores it as Nest metadata
for the route. The decorator does **not** enforce access by itself;
`AuthorizationGuard` reads the metadata and checks the authenticated user's
permissions.

## Permission names

Names must match `^[a-z]+:[a-z-]+$`: a lowercase resource, a colon, then a
lowercase action that may contain hyphens.

```typescript
@Permission('cat:create')
@Permission('permission:routes-view')
```

Uppercase letters, spaces, underscores, and other formats are rejected; the
decorator does not automatically lowercase invalid input. Invalid names throw
`ApiInternalServerException` with code `DECORATOR_PERMISSION_FORMAT`.

The existing permission records are created by the
[permission seed migration](../../src/infra/database/postgres/migrations/1727654555722-insertPermissions.ts).
When adding a new route permission, add the matching database record and
associate it with the appropriate role as well.

## Applying and enforcing permissions

Apply the decorator to a route handler, as current controllers do:

```typescript
@Controller('cats')
export class CatController {
  @Post()
  @Permission('cat:create')
  async create(@Req() request: ApiRequest) {
    return this.catService.create(request.body)
  }
}
```

The [`GuardsModule`](../../src/middlewares/guards/module.ts) registers
`AuthenticationGuard` before `AuthorizationGuard`. Authentication validates a
supplied bearer token and its active session, then populates `request.user`.
Authorization reads the route's permission metadata and checks the user's
assigned roles for an exact match against their permission names. It uses the
repositories and cache-aside layer; the decorator itself does not load roles,
permissions, or database records. Role and permission lookups are cached, so
review cache invalidation and TTL behavior when immediate revocation matters.

Authentication failures return `401`; an authenticated user without the
required permission is rejected with `403`. `@Public()` affects the
authentication guard only; it does not bypass a permission declared on the
same route. See [Public](./public.md).
