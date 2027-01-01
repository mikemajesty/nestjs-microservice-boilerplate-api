# Libs Documentation

Shared libraries for cross-cutting concerns. Each lib provides centralized, reusable functionality used throughout the application.

| Lib | Purpose | Docs | Code |
|-----|---------|------|------|
| **Token** | JWT sign/verify for authentication | [token.md](./token.md) | [service.ts](../../src/libs/token/service.ts) |
| **Session** | Login sessions, refresh rotation, logout | [session.md](./session.md) | [service.ts](../../src/libs/session/service.ts) |
| **i18n** | Multi-language internationalization | [i18n.md](./i18n.md) | [service.ts](../../src/libs/i18n/service.ts) |
| **Event emitter** | In-process pub/sub event system | [event-emitter.md](./event-emitter.md) | [service.ts](../../src/libs/event-emitter/service.ts) |

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         LIBS LAYER                              │
│  Cross-cutting concerns: auth, events, i18n                    │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│   ┌─────────────┐  ┌─────────────┐  ┌─────────────┐            │
│   │   Token     │  │   Event     │  │    i18n     │            │
│   │   (JWT)     │  │  (Pub/Sub)  │  │  (Locales)  │            │
│   └─────────────┘  └─────────────┘  └─────────────┘           │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
              Used by: Modules, Use Cases, Infra
```

Each lib follows the pattern:
- `adapter.ts` - Abstract interface (port)
- `service.ts` - Concrete implementation
- `module.ts` - NestJS module with DI setup

---

## Adding a New Lib

### Using Scaffold (Recommended)

The best practice is to use the scaffold command to create new libs:

```bash
npm run scaffold
```

Then select **LIB**:

```
Selecting template...
( ) POSTGRES:CRUD
( ) MONGO:CRUD
(x) LIB
( ) INFRA
( ) MODULE
( ) CORE
```

This generates the correct structure with all boilerplate code following the project patterns.
