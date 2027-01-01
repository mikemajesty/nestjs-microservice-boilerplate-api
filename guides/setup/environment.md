<!-- @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/setup/environment.md -->

# Environment Variables Reference

Complete reference for all environment variables used in this project.

## Quick Setup

```bash
# Create the local environment file from the variables documented below
nano .env
```

There is no checked-in `.env.example`; `.env` is local configuration and must
not be committed.

---

## Application

| Variable                  | Default                 | Description                                                                                                                                                                                          |
| ------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                    | `5000`                  | HTTP server port                                                                                                                                                                                     |
| `HTTP_REQUEST_TIMEOUT_MS` | `5000`                  | Global HTTP request timeout in milliseconds; routes may override it with `@RequestTimeout()`. Also used to derive the dependency timeout budget, see [timeout-budget.md](../infra/timeout-budget.md) |
| `NODE_ENV`                | `local`                 | Environment: `local`, `test`, `dev`, `hml`, `prod`                                                                                                                                                   |
| `HOST`                    | `http://localhost:5000` | Application base URL                                                                                                                                                                                 |
| `LOG_LEVEL`               | `trace`                 | Log verbosity: `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`                                                                                                                          |
| `CORS_ORIGINS`            | -                       | Comma-separated production origins allowed by CORS                                                                                                                                                   |

---

## MongoDB

| Variable               | Default                                        | Description                                                  |
| ---------------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| `MONGO_URL`            | `mongodb://admin:admin123@127.0.0.1:27017/...` | Full connection string with replica set                      |
| `MONGO_DATABASE`       | `nestjs_microservice`                          | Database name                                                |
| `IS_DOCUMENTDB`        | `false`                                        | Optional flag used to identify Amazon DocumentDB deployments |
| `MONGO_ADMIN_PASSWORD` | `admin123`                                     | Admin user password                                          |

**Connection String Format:**

```
mongodb://user:password@host:port/database?authSource=admin&replicaSet=rs0&directConnection=true
```

---

## PostgreSQL

| Variable               | Default               | Description                              |
| ---------------------- | --------------------- | ---------------------------------------- |
| `POSTGRES_HOST`        | `localhost`           | Database host                            |
| `POSTGRES_PORT`        | `5432`                | Database port                            |
| `POSTGRES_USER`        | `admin`               | Database user                            |
| `POSTGRES_PASSWORD`    | `admin`               | Database password                        |
| `POSTGRES_DATABASE`    | `nestjs_microservice` | Database name                            |
| `POSTGRES_DB`          | `nestjs_microservice` | Alias for database name (used by Docker) |
| `POSTGRES_INITDB_ARGS` | `--encoding=UTF-8...` | PostgreSQL initialization arguments      |

---

## Redis

| Variable         | Default                            | Description               |
| ---------------- | ---------------------------------- | ------------------------- |
| `REDIS_URL`      | `redis://:redis123@localhost:6379` | Full Redis connection URL |
| `REDIS_PASSWORD` | `redis123`                         | Redis password            |

**URL Format:**

```
redis://:password@host:port
```

---

## Authentication

### JWT

| Variable                   | Default          | Description                                       |
| -------------------------- | ---------------- | ------------------------------------------------- |
| `JWT_SECRET_KEY`           | `MIGeMA0GCSq...` | Secret key for signing JWT tokens                 |
| `JWT_REFRESH_SECRET_KEY`   | -                | Separate secret used to sign refresh tokens       |
| `TOKEN_EXPIRATION`         | -                | Access-token lifetime in seconds (numeric value)  |
| `REFRESH_TOKEN_EXPIRATION` | -                | Refresh-token lifetime in seconds (numeric value) |

### Google OAuth

| Variable               | Default                                              | Description                |
| ---------------------- | ---------------------------------------------------- | -------------------------- |
| `GOOGLE_CLIENT_ID`     | -                                                    | Google OAuth client ID     |
| `GOOGLE_CLIENT_SECRET` | -                                                    | Google OAuth client secret |
| `GOOGLE_REDIRECT_URI`  | `http://localhost:5000/api/v1/login/google/callback` | OAuth callback URL         |

---

## Email (SMTP)

| Variable     | Default                 | Description            |
| ------------ | ----------------------- | ---------------------- |
| `EMAIL_HOST` | `smtp-mail.outlook.com` | SMTP server host       |
| `EMAIL_PORT` | `587`                   | SMTP server port       |
| `EMAIL_USER` | `admin@admin.com`       | SMTP username          |
| `EMAIL_PASS` | -                       | SMTP password          |
| `EMAIL_FROM` | `admin@admin.com`       | Default "from" address |

---

## Observability

### Tracing

| Variable     | Default                 | Description                                                                                                                           |
| ------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `ZIPKIN_URL` | `http://localhost:9411` | Zipkin URL shown in the startup summary; the collector's exporter endpoint is configured in `.docker/collector/collector-config.yaml` |

### Metrics & Logs

| Variable                     | Default                  | Description                     |
| ---------------------------- | ------------------------ | ------------------------------- |
| `PROMETHUES_URL`             | `http://localhost:9090`  | Prometheus server URL           |
| `GRAFANA_URL`                | `http://localhost:3000`  | Grafana server URL              |
| `GRAFANA_PASSWORD`           | `grafana123`             | Grafana admin password          |
| `GF_SECURITY_ADMIN_PASSWORD` | `grafana123`             | Grafana admin password (Docker) |
| `GF_INSTALL_PLUGINS`         | `grafana-piechart-panel` | Grafana plugins to install      |
| `LOKI_URL`                   | `http://localhost:3100`  | Loki log aggregator URL         |

---

## Admin UIs

| Variable                   | Default                  | Description            |
| -------------------------- | ------------------------ | ---------------------- |
| `MONGO_EXPRESS_URL`        | `http://localhost:4000`  | Mongo Express URL      |
| `PGADMIN_URL`              | `http://localhost:16543` | pgAdmin URL            |
| `PGADMIN_DEFAULT_EMAIL`    | `pgadmin@gmail.com`      | pgAdmin login email    |
| `PGADMIN_DEFAULT_PASSWORD` | `PgAdmin2019!`           | pgAdmin login password |

---

---

## Load Testing (Artillery)

| Variable                            | Default                 | Description                                                                                |
| ----------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------ |
| `ARTILLERY_TARGET_LOCAL`            | `http://localhost:5000` | Local target; must resolve to loopback.                                                    |
| `ARTILLERY_TARGET_DEV`              | Required                | HTTPS development target; origin must exactly match `ARTILLERY_ALLOWED_ORIGINS_DEV`.       |
| `ARTILLERY_ALLOWED_ORIGINS_DEV`     | Required                | Comma-separated HTTPS origins approved for the dev profile.                                |
| `ARTILLERY_TARGET_PREPROD`          | Required                | HTTPS preproduction target; origin must exactly match `ARTILLERY_ALLOWED_ORIGINS_PREPROD`. |
| `ARTILLERY_ALLOWED_ORIGINS_PREPROD` | Required                | Comma-separated HTTPS origins approved for preprod.                                        |
| `ARTILLERY_TARGET_PROD`             | Reserved                | Production profile is disabled by both the runner and target policy.                       |
| `ARTILLERY_ENV`                     | `local`                 | Profile selection when no environment argument is passed.                                  |
| `ARTILLERY_TEST_EMAIL`              | Required                | Dedicated test account used by the authenticated read and write scenarios.                 |
| `ARTILLERY_TEST_PASSWORD`           | Required                | Secret for the dedicated test account; do not use a personal or production admin account.  |

The local profile also accepts the legacy `ARTILLERY_TARGET` variable, but validates that its hostname is loopback. Remote profiles do not use that variable. The default `read-workload` scenario logs in with the dedicated account, captures the access token, and sends it to the GET routes. Login creates an expiring Redis session. `--with-writes` selects the 90/10 scenario mix and adds persistent cat records tagged with a run ID.

`ARTILLERY_ALLOW_WRITES=YES` is a per-invocation acknowledgment for the mixed scenario. Do not put this acknowledgment in `.env`. Production remains blocked because the current authenticated read flow creates Redis session state.

---

## Environment-Specific Values

### Local Development

```env
NODE_ENV=local
POSTGRES_HOST=localhost
MONGO_URL=mongodb://admin:admin123@127.0.0.1:27017/...
REDIS_URL=redis://:redis123@localhost:6379
```

### Docker Container (macOS/Windows)

```env
POSTGRES_HOST=host.docker.internal
MONGO_URL=mongodb://admin:admin123@host.docker.internal:27017/nestjs_microservice?authSource=admin&replicaSet=rs0&directConnection=true
REDIS_URL=redis://:redis123@host.docker.internal:6379
```

When connecting from a container outside the Compose network through the
published primary MongoDB port, keep `directConnection=true`; otherwise replica
set discovery may return Compose-only hostnames. Replace example credentials
with the values from your local `.env`.

### Production

```env
NODE_ENV=prod
LOG_LEVEL=info
# Use real credentials and hosts
```

---

## Related Files

- [Secrets schema](../../src/infra/secrets/types.ts) - Required application configuration and validation
- [Secrets builder](../../src/infra/secrets/service.ts) - Maps environment variables into the secrets adapter
- [Docker Reference](docker.md) - Container setup
