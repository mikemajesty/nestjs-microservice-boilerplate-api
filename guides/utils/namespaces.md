# Namespaces

`Namespaces` centralizes the currently supported role, user, and session
identifiers. The corresponding prefixes are also exposed through
`NamespacesKeys`:

```text
user:id:42
role:id:42
auth:session:user-42:session-7
```

The same raw ID can exist in different domains without ambiguity. Use a named
builder instead of duplicating these formats:

```ts
import { Namespaces } from '@/utils/namespaces'

const key = Namespaces.userById(' 42 ')
// "user:id:42"
```

The builders trim their input, which prevents logically identical identifiers from being stored with accidental whitespace.

```ts
Namespaces.roleById(' role-42 ') // 'role:id:role-42'
Namespaces.userById('user-42') // 'user:id:user-42'
Namespaces.session('user-42', 'session-7') // 'auth:session:user-42:session-7'
Namespaces.sessionsOf('user-42') // 'auth:session:user-42:*'
```

## `NamespacesKeys`

`NamespacesKeys` exposes the prefixes:

```ts
export const NamespacesKeys = {
  roleById: 'role:id:',
  userById: 'user:id:',
  session: 'auth:session:'
}
```

Use these when matching a prefix or extracting an identifier from a complete key:

```ts
const key = 'user:id:42'
const userId = key.replace(NamespacesKeys.userById, '')
// "42"
```

For session keys, `NamespacesKeys.session` is a common prefix, while
`Namespaces.sessionsOf(userId)` returns a user-specific wildcard key.

## `Namespaces`

All builders trim their string inputs:

```ts
export const Namespaces = {
  session: (userId, sessionId) => `${NamespacesKeys.session}${userId.trim()}:${sessionId.trim()}`,
  sessionsOf: (userId) => `${NamespacesKeys.session}${userId.trim()}:*`,
  userById: (userId) => `${NamespacesKeys.userById}${userId.trim()}`,
  roleById: (roleId) => `${NamespacesKeys.roleById}${roleId.trim()}`
}
```

Use `Namespaces` to build complete keys. The two exports serve different directions:

| Export | Direction | Typical use |
| --- | --- | --- |
| `Namespaces` | domain value → complete identifier | create/read/delete a key |
| `NamespacesKeys` | complete identifier → domain value | parse a received key or match a prefix |

Keeping both in one place prevents:

1. hard-coded prefixes drift when a naming convention changes;
2. callers incorrectly reconstruct an ID with string splitting or duplicated templates.

When adding another supported key, add its prefix to `NamespacesKeys` and a
builder to `Namespaces`.

