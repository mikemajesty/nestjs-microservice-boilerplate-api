# Token Service

`TokenService` implements `ITokenAdapter` and wraps the project's
`jsonwebtoken` operations with a fixed HS256 algorithm. Login sessions are
managed by the [Session lib](./session.md), which uses this adapter to issue
access and refresh tokens.

## API

```typescript
import type { JwtPayload, SignOptions } from 'jsonwebtoken'

type TokenSignInput = {
  secret?: string
  body: unknown
  options?: SignOptions
}

type TokenSignOutput = { token: string }
type TokenVerifyInput = { secret?: string; token: string }
type TokenDecodeInput = { token: string }
```

`sign` uses `JWT_SECRET_KEY` unless a secret is supplied. `verify` verifies
with the supplied secret or `JWT_SECRET_KEY`; verification restricts accepted
tokens to HS256. `decode` decodes a token without verifying it, so do not use
decoded data as authenticated input.

```typescript
const { token } = tokenService.sign({
  body: { id: user.id, email: user.email },
  options: { expiresIn: 900 }
})

const payload = await tokenService.verify<UserRequest>({ token })
const unverified = tokenService.decode<JwtPayload>({ token })
```

The numeric `expiresIn` value is in seconds, as defined by `jsonwebtoken`.
Configured expirations are parsed as numbers by `SecretsSchema`; unit suffixes
such as `1h` are not converted.

## Session tokens

`SessionService` uses separate secrets and expirations for each token kind:

| Token | Secret | Lifetime | Payload |
| --- | --- | --- | --- |
| Access | `JWT_SECRET_KEY` | `TOKEN_EXPIRATION` | User request fields plus `sid` |
| Refresh | `JWT_REFRESH_SECRET_KEY` | `REFRESH_TOKEN_EXPIRATION` | `userId`, `sid`, `jti` |

`refreshSecret` and `refreshExpiration` expose the refresh-token settings from
`SecretsService.Token`. Session start creates a session ID and token ID, stores
the current refresh token ID in the cache, then returns an access/refresh
token pair. Refresh rotation replaces the token ID atomically and rejects
reuse. Logout revokes the session; password changes can revoke all sessions.
See [Session](./session.md) for the full lifecycle.

## Configuration

| Variable | Description |
| --- | --- |
| `JWT_SECRET_KEY` | Secret used for access tokens |
| `JWT_REFRESH_SECRET_KEY` | Secret used for refresh tokens |
| `TOKEN_EXPIRATION` | Access-token lifetime in seconds |
| `REFRESH_TOKEN_EXPIRATION` | Refresh-token lifetime in seconds |

The environment schema requires numeric values (or numeric strings). Store
both secrets securely and never commit real credentials.

## Current call sites

Login delegates token creation to `ISessionAdapter.start()` after validating
the user's password. The authentication guard calls
`ITokenAdapter.verify<UserRequest>({ token })`, then checks that the session is
still active. Password-reset flows use `sign({ body })` and
`verify({ token })`, with a `purpose` claim to distinguish reset tokens.

See [`TokenService`](../../src/libs/token/service.ts),
[`ITokenAdapter`](../../src/libs/token/adapter.ts), and
[`TokenSignInput` / `TokenVerifyInput`](../../src/libs/token/types.ts).
