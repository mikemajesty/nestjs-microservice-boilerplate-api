# Authorization Guard

Guard that verifies if an **authenticated** request has **permission to access** a protected endpoint. Uses a **Role-Based Access Control (RBAC)** system with roles and permissions. Runs **after** the Authentication Guard.

## The Problem

```
❌ Without Authorization:
- Any authenticated user can access any endpoint
- No fine-grained access control
- Can't restrict admin-only features

✅ With Authorization Guard:
- Permission-based access control
- Users have roles, roles have permissions
- Flexible and scalable authorization
```

## RBAC Model

```
┌─────────────────────────────────────────────────────────────────┐
│                     RBAC HIERARCHY                               │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│   User ───────▶ Roles ───────▶ Permissions                      │
│                                                                  │
│   ┌────────┐    ┌─────────┐    ┌──────────────────┐            │
│   │  John  │───▶│  Admin  │───▶│ user:create      │            │
│   └────────┘    └─────────┘    │ user:delete      │            │
│                     │          │ role:update      │            │
│                     │          └──────────────────┘            │
│                     ▼                                           │
│                ┌─────────┐    ┌──────────────────┐             │
│                │  User   │───▶│ user:read        │             │
│                └─────────┘    │ user:update      │             │
│                               └──────────────────┘             │
└─────────────────────────────────────────────────────────────────┘
```

## How It Works

```
┌─────────────────────────────────────────────────────────────────┐
│  1. Check if endpoint requires permission (@Permission)         │
│  2. Extract user ID from request.user.id                        │
│  3. Fetch user with roles from database                         │
│  4. Collect all permissions from user's roles                   │
│  5. Check if required permission exists                         │
│  6. Allow or deny request                                       │
└─────────────────────────────────────────────────────────────────┘
```

## Usage

### Protecting an Endpoint

```typescript
import { Permission } from '@/utils/decorators'

@Controller('users')
export class UserController {
  @Post()
  @Permission('user:create') // Only users with this permission
  async createUser(@Req() { body }: ApiRequest) {
    return this.userService.create(body)
  }

  @Delete(':id')
  @Permission('user:delete') // Admin-only operation
  async deleteUser(@Param('id') id: string) {
    return this.userService.delete(id)
  }
}
```

### Permission Format

Permissions follow the pattern `resource:action`:

| Permission    | Description  |
| ------------- | ------------ |
| `user:create` | Create users |
| `user:read`   | Read users   |
| `user:update` | Update users |
| `user:delete` | Delete users |
| `role:create` | Create roles |
| `role:update` | Update roles |

### No Permission = Public (to authenticated users)

If no `@Permission()` decorator is present, the endpoint is accessible to any **authenticated** user:

```typescript
@Get('profile')
// No @Permission - any authenticated user can access
async getProfile() {
  return this.userService.getProfile()
}
```

## Guard Flow

```
Request
   │
   ▼
┌──────────────────────────┐
│ Has @Permission?         │──── No ────▶ ✅ Allow
└──────────────────────────┘
   │ Yes
   ▼
┌──────────────────────────┐
│ Has valid user token?    │──── No ────▶ ❌ 401 Unauthorized
└──────────────────────────┘
   │ Yes
   ▼
┌──────────────────────────┐
│ User exists in DB?       │──── No ────▶ ❌ 403 Forbidden
└──────────────────────────┘
   │ Yes
   ▼
┌──────────────────────────┐
│ User has permission?     │──── No ────▶ ❌ 403 Forbidden
└──────────────────────────┘
   │ Yes
   ▼
✅ Allow Request
```

## Error Responses

**401 Unauthorized** - No valid token (from Authentication Guard):

```json
{
  "error": {
    "code": "AUTH_TOKEN_INVALID",
    "status": 401,
    "name": "ApiUnauthorizedException",
    "message": ["Unauthorized"],
    "timestamp": "2025-01-15T10:30:00.000Z",
    "path": "/api/users",
    "observability": {
      "correlationId": "corr-abc",
      "requestId": "req-abc",
      "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
      "spanId": "00f067aa0ba902b7"
    }
  }
}
```

**403 Forbidden** - Permission denied:

```json
{
  "error": {
    "code": "AUTH_PERMISSION_DENIED",
    "status": 403,
    "name": "AuthorizationException",
    "message": ["You Shall Not Pass"],
    "timestamp": "2025-01-15T10:30:00.000Z",
    "path": "/api/users",
    "observability": {
      "correlationId": "corr-abc",
      "requestId": "req-abc",
      "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
      "spanId": "00f067aa0ba902b7"
    }
  }
}
```

The exception's `operation` metadata is used for server-side error context; it
is not included in the response body. The filter exposes `details`, not
arbitrary metadata such as the required permission.

## Summary

| Feature       | Description                                          |
| ------------- | ---------------------------------------------------- |
| **Model**     | Role-Based Access Control (RBAC)                     |
| **Decorator** | `@Permission('resource:action')`                     |
| **Check**     | User → Roles → Permissions                           |
| **401**       | Invalid or missing token (from Authentication Guard) |
| **403**       | Valid token, no permission                           |
| **Runs**      | After `AuthenticationGuard`                          |

**Authorization Guard** - _Fine-grained access control with RBAC._
