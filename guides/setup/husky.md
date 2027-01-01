# Git Hooks (Husky)

This project uses **Husky** to enforce code quality at every step of the git workflow. Git hooks run automatically and **cannot be bypassed** without explicit flags.

## Hook Execution Flow

```
┌─────────────────────────────────────────────────────────────────────┐
│                         GIT WORKFLOW                                 │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│   git add .                                                          │
│       │                                                              │
│       ▼                                                              │
│   git commit -m "feat(module): message"                              │
│       │                                                              │
│       ├──► [pre-commit] ─► lint-staged, i18n:check, jscpd             │
│       │                                                              │
│       ├──► [commit-msg] ─► commitlint                                │
│       │         │                                                    │
│       │         └──► Validates: type(scope): message                 │
│       │                                                              │
│       ▼                                                              │
│   git push                                                           │
│       │                                                              │
│       └──► [pre-push] ─► build, audit, test, coverage badges         │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 1️⃣ Pre-Commit Hook

**File:** `.husky/pre-commit`

```bash
npx lint-staged

echo '\nI Know What You Did Last Commit\n'
```

### What Happens

When you run `git commit`, this hook executes **before** the commit is created.

**lint-staged** only processes **staged files** (not the entire codebase), making it fast.

### lint-staged Configuration

**File:** `.lintstagedrc.json`

```json
{
  "*.{ts,js}": [
    "eslint --fix",
    "npm run test -- --findRelatedTests --passWithNoTests --bail"
  ]
}
```

### Actions Performed

| Step | Command | Purpose |
|------|---------|---------|
| 1 | `eslint --fix` | Fix linting errors automatically |
| 2 | `npm run test -- --findRelatedTests --passWithNoTests --bail` | Run related tests for staged files |

After `lint-staged`, the hook runs `npm run i18n:check` and `npx jscpd ./src`
with `.jscpd-baseline.json`, then adds the generated
`.jscpd/jscpd-report.html` to the index.

### Flags Explained

- `--findRelatedTests`: Only runs tests that import the changed files
- `--passWithNoTests`: Doesn't fail if no tests exist for the file
- `--bail`: Stops at first test failure (fail fast)

### Example

```bash
# You modify: src/modules/cat/controller.ts
# lint-staged will:
# 1. ESLint fix controller.ts
# 2. Run related tests for the changed file
```

---

## 2️⃣ Commit-Msg Hook

**File:** `.husky/commit-msg`

```bash
npx --no -- commitlint --edit $1
```

### What Happens

After pre-commit passes, this hook validates your **commit message format**.

### Conventional Commits Format

```
type(scope): message

Examples:
✅ feat(cat): add create endpoint
✅ fix(user): resolve password hash issue
❌ added new feature          (missing type and scope)
❌ feat: add feature          (missing scope)
❌ feat(cat) add feature      (missing colon)
```

### Allowed Types

From `@commitlint/config-conventional`:

| Type | Purpose |
|------|---------|
| `feat` | New feature |
| `fix` | Bug fix |
| `docs` | Documentation only |
| `style` | Formatting, missing semicolons |
| `refactor` | Code change that neither fixes a bug nor adds a feature |
| `perf` | Performance improvement |
| `test` | Adding or updating tests |
| `build` | Build system or dependencies |
| `ci` | CI configuration |
| `chore` | Other changes that don't modify src or test |
| `revert` | Reverts a previous commit |

### Allowed Scopes

**File:** [commitlint.config.js](../../commitlint.config.js)

Scopes are **dynamically generated** by reading subdirectories from `src/`:

```javascript
// 1. Read top-level folders in src/
getDirectories('./src')  // → ['core', 'infra', 'libs', 'middlewares', 'modules', 'utils']

// 2. For each folder, read its subdirectories
./src/core/*       → cat, permission, reset-password, role, user
./src/infra/*      → cache, database, distributed-lock, email, http, idempotency, logger, repository, secrets, transactional-outbox
./src/libs/*       → event-emitter, i18n, session, token
./src/middlewares/* → filters, guards, interceptors
./src/modules/*    → alert, cat, health, login, logout, permission, reset-password, role, user
./src/utils/*      → decorators, domain, request, test
```

**Plus hardcoded scopes** for common operations:

| Scope | Use Case |
|-------|----------|
| `remove` | Removing files/features |
| `revert` | Reverting commits |
| `conflict` | Merge conflict resolution |
| `config` | Configuration changes |
| `entity` | Entity modifications |
| `utils` | Utility functions |
| `deps` | Dependency updates |
| `modules` | Module-level changes |
| `migration` | Database migrations |
| `core` | Core layer changes |
| `swagger` | API documentation |
| `usecases` | Use case modifications |
| `ci` | CI/CD pipeline |
| `github` | GitHub workflows/configs |
| `workflow` | Workflow changes |
| `none` | No specific scope |
| `coverage` | Coverage updates |
| `build` | Build changes |
| `changelog` | Changelog changes |
| `IaC` | Infrastructure as code |
| `gitops` | GitOps changes |
| `observability` | Observability changes |
| `global` | Global changes |
| `infra` | Infrastructure changes |

### Configuration Details

```javascript
/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/setup/husky.md
 */
module.exports = {
  extends: ['@commitlint/config-conventional'],
  ignores: [(message) => /^chore\(release\):.*\[skip ci\]$/.test(message)],
  rules: {
    'scope-empty': [2, 'never'],    // Scope is REQUIRED
    'scope-enum': [2, 'always', scopes]  // Must be from allowed list
  }
}
```

**Note:** Only semantic-release messages matching `chore(release): ... [skip ci]` are ignored.

---

## 3️⃣ Pre-Push Hook

**File:** `.husky/pre-push`

```bash
npx npm run build
npm run audit
npm run test
npm run make-badges
```

### What Happens

When you run `git push`, this hook executes **before** pushing to remote.

### Actions Performed

| Step | Command | Purpose |
|------|---------|---------|
| 1 | `npx npm run build` | Type-check and build the application |
| 2 | `npm run audit` | Run the dependency/security audit script |
| 3 | `npm run test` | Run the full Jest test suite |
| 4 | `npm run make-badges` | Update coverage badges in README |

### Why Full Test Suite?

Pre-commit only runs **related tests** for speed. Pre-push runs **everything** to ensure:
- No regressions in unrelated code
- Integration tests pass
- The build is production-ready

### Time Expectation

This hook takes longer because it builds the application, runs the audit and
full Jest suite (including container-backed tests), and updates coverage badges.

---

## Bypassing Hooks (Not Recommended)

### Skip Pre-Commit and Commit-Msg

```bash
git commit -m "message" --no-verify
# or
git commit -m "message" -n
```

### Skip Pre-Push

```bash
git push --no-verify
```

**⚠️ Warning:** Only bypass in emergencies. These hooks exist to prevent broken code from entering the repository.

---

## Troubleshooting

### Hook Not Running

```bash
# Reinstall husky
npm run prepare
```

### Permission Denied

```bash
chmod +x .husky/pre-commit
chmod +x .husky/commit-msg
chmod +x .husky/pre-push
```

### Commit Message Rejected

```bash
# Check what went wrong
npx commitlint --from HEAD~1 --to HEAD --verbose

# Common fixes:
# - Add scope: feat: x → feat(module): x
# - Use valid type: added → feat
# - Use valid scope: feat(xyz) → feat(cat)
```

### Tests Failing on Push

```bash
# Run tests locally to see failures
npm run test

# Run with verbose output
npm run test -- --verbose
```

---

## Summary

| Hook | Trigger | Actions | Fail = Block |
|------|---------|---------|--------------|
| **pre-commit** | `git commit` | lint-staged, i18n check, duplicate-code check | ✅ |
| **commit-msg** | `git commit` | Validate message format | ✅ |
| **pre-push** | `git push` | Build, audit, all tests, badges | ✅ |

This workflow ensures:
- ✅ **Code checks** (ESLint, translation keys, duplicate-code baseline)
- ✅ **No broken tests** committed
- ✅ **Readable git history** (Conventional Commits)
- ✅ **Build always passes** before push
- ✅ **Coverage badges** always up-to-date
