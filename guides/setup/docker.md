<!-- @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/setup/docker.md -->

# Docker Reference

Docker reference for building and running the API and its local infrastructure.

## Quick Reference

| Command                | Description        |
| ---------------------- | ------------------ |
| `npm run docker:build` | Build the image    |
| `npm run docker:run`   | Run the container  |
| `npm run docker:stop`  | Stop the container |
| `npm run docker:start` | Stop + Build + Run |

---

## Dockerfile

The Dockerfile uses **multi-stage build** for optimization:

### Stage 1: Build

```dockerfile
ARG NODE_VERSION=26.13.1
FROM node:${NODE_VERSION} AS build
```

- **Full image** (not Alpine): supports build dependencies such as SWC that require glibc
- **npm ci**: deterministic installation from `package-lock.json`
- **Builds** the application with `npm run build`

### Stage 2: Production

```dockerfile
FROM node:${NODE_VERSION}-alpine AS production
```

- **Alpine**: smaller runtime base image
- **Non-root user**: security (doesn't run as root)
- **npm ci --omit=dev --ignore-scripts**: production dependencies only
- **Runtime config**: `NODE_ENV=prod`, `APP_MAIN=main`; the app listens on `PORT` (default `5000`)
- **Health check**: probes `http://localhost:5000/health`
- **OpenAPI assets**: copies `api-spec/tsp-output` for Swagger

The Dockerfile's `EXPOSE` and health check use port `5000`; if you override
`PORT`, update those Dockerfile settings as well.

### Best Practices Applied

| Practice                 | Benefit                                     |
| ------------------------ | ------------------------------------------- |
| Multi-stage build        | Smaller final image, no devDependencies     |
| Alpine for runtime       | Reduces attack surface and size             |
| Non-root user            | Security (principle of least privilege)     |
| COPY package*.json first | Better layer caching                        |
| npm ci                   | Reproducible builds                         |
| HEALTHCHECK              | Orchestration knows if container is healthy |
| Labels                   | Metadata for identification                 |

---

## Docker Compose (Infrastructure)

The `docker-compose-infra.yml` manages all local infrastructure:

### Databases

| Service             | Port  | Description              |
| ------------------- | ----- | ------------------------ |
| MongoDB (primary)   | 27017 | Primary replica set node |
| MongoDB (secondary) | 27018 | Secondary node           |
| MongoDB (tertiary)  | 27019 | Tertiary node            |
| PostgreSQL          | 5432  | Relational database      |
| Redis               | 6379  | Cache and sessions       |

### Observability

| Service                     | Port      | Description                     |
| --------------------------- | --------- | ------------------------------- |
| Zipkin                      | 9411      | Distributed tracing             |
| Prometheus                  | 9090      | Metrics                         |
| Grafana                     | 3000      | Dashboards                      |
| Loki                        | 3100      | Log aggregation                 |
| OpenTelemetry Collector     | 4317/4318 | Telemetry collection            |
| Collector Prometheus export | 9464      | Collector metrics endpoint      |
| Alertmanager                | 9093      | Alert management                |

### Admin UIs

| Service       | Port  | Description   |
| ------------- | ----- | ------------- |
| Mongo Express | 8081  | MongoDB UI    |
| pgAdmin       | 16543 | PostgreSQL UI |
| RedisInsight  | 5540  | Start separately with `npm run redis:web` |

### Commands

```bash
# Recreates infrastructure and deletes its volumes/data
npm run setup

# Just start (without clearing)
docker-compose -f docker-compose-infra.yml up -d

# Stop everything
docker-compose -f docker-compose-infra.yml down

# Stop and remove infrastructure volumes/data
docker-compose -f docker-compose-infra.yml down -v

# View logs
docker-compose -f docker-compose-infra.yml logs -f
```

`npm run setup` runs `docker-compose ... down -v --remove-orphans` before starting
the services, so it deletes their persistent database and observability data.
Use `up -d` to start the existing services without clearing volumes.
MongoDB's `mongo-init-replica` service initializes the three-node replica set.

---

## Running the API in Container

### Prerequisites

1. Infrastructure running: `npm run setup`
2. Image built: `npm run docker:build`

### macOS/Windows

`npm run docker:run` uses `--network host`, which is intended for Linux and may
not behave the same on Docker Desktop. Build the image with `npm run docker:build`,
then use bridge networking and `host.docker.internal` to reach the ports published
by `docker-compose-infra.yml`:

```bash
docker run -p 5000:5000 --env-file .env \
  -e MONGO_URL='mongodb://admin:admin123@host.docker.internal:27017/nestjs_microservice?authSource=admin&replicaSet=rs0&directConnection=true' \
  -e POSTGRES_HOST=host.docker.internal \
  -e REDIS_URL='redis://:redis123@host.docker.internal:6379' \
  --name nestjs-api --rm nestjs-api
```

The MongoDB URL uses `directConnection=true` because this container connects to
the primary through its published host port; without it, MongoDB discovery can
return replica-set hostnames that are only resolvable on the Compose network.
Replace the example credentials with the values from your local `.env`.

### Linux

On Linux, `npm run docker:run` uses host networking and reads `.env`. With host
networking, port publishing (`-p`) has no effect; the API listens directly on
the host's configured `PORT` (default `5000`).

```bash
npm run docker:run
```

## Compose note

`docker-compose-infra.yml` is the Compose file for local dependencies. The root
`docker-compose.yml` is not used by the commands above and currently maps
`3000:3000`, while the Dockerfile and application default to port `5000`. It
also mounts `./src` into an image that starts the compiled `/app/dist` output.
Do not use it to run the API without reconciling the port and mount behavior.

---

## Related Files

- [Dockerfile](../../Dockerfile) - Image build
- [docker-compose.yml](../../docker-compose.yml) - Root API Compose file (see the note above)
- [docker-compose-infra.yml](../../docker-compose-infra.yml) - Infrastructure
- [.dockerignore](../../.dockerignore) - Files ignored during build
