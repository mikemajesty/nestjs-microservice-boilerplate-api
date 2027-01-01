# Public Decorator

`@Public()` marks a controller or route as public for authentication
purposes. The `AuthenticationGuard` reads this metadata and skips the
requirement for an access token.

```typescript
@Controller()
@Public()
export class LoginController {
  @Post('login')
  async login() {
    // No access token is required.
  }

  @Get('account')
  @Public(false)
  async account() {
    // Handler metadata overrides the controller's public metadata.
  }
}
```

The decorator accepts an optional boolean and defaults to `true`. It can be
applied at controller or handler level; handler metadata takes precedence over
controller metadata. Public means authentication is not required when no
authorization header is present. If a header is supplied, the guard still
validates the token and checks that its session is active.

`@Public()` does not grant authorization or bypass other guards such as
`AuthorizationGuard` when a route also declares `@Permission(...)`.

Implementation: [`public.decorator.ts`](../../src/utils/decorators/public.decorator.ts)
and [`authentication.guard.ts`](../../src/middlewares/guards/authentication.guard.ts).
See [Middlewares](../middlewares/README.md) for guard documentation and
[Permission](./permission.md) for permission metadata.
