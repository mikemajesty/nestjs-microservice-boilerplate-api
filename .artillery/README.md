# Artillery load tests

This repository is a **boilerplate**, not a deployed production service. It has no real production traffic measurements. Every phase size, timeout, and SLO number in this guide and `.artillery/config.yaml` is a fixed starter example. When adapting the boilerplate, replace those values with measurements and approved limits for your own service before using the load test as a performance gate.

> **Production values are placeholders.** The `prod` row in the tables does not describe this API's production performance. Production execution remains blocked in code.

Use the guarded runner, not `artillery run` directly. The runner validates the target, selects the environment profile, enforces the write opt-in, applies the smoke/quick overrides, and writes a report for each run.

## Quick start

1. Use Node.js `26.13.1` from `.nvmrc` and install the locked dependencies:

   ```bash
   npm ci
   ```

2. Start the local API and its dependencies. Set a dedicated non-production test account in `.env`:

   ```env
   ARTILLERY_TARGET_LOCAL=http://localhost:5000
   ARTILLERY_TEST_EMAIL=<dedicated-test-account>
   ARTILLERY_TEST_PASSWORD=<dedicated-test-password>
   ```

3. Run a short authenticated smoke test:

   ```bash
   make artillery-local-smoke
   ```

   This runs for 10 seconds at 1 new virtual user per second. Each virtual user logs in, captures the returned access token, then requests cats and users. It does not create cat records. Login creates a Redis session that expires according to the application's refresh-token TTL.

Start with `--smoke`. Use `--quick` next if needed. The regular environment profiles run for 10–16 minutes at much higher arrival rates.

## Commands and arguments

```bash
# Show runner options
./.artillery/run-artillery.sh --help

# Short local run, authenticated GET workload, no cat creation
./.artillery/run-artillery.sh local --read-only --smoke

# 30-second local run at 10 new VUs/s, no cat creation
./.artillery/run-artillery.sh local --read-only --quick

# Run the full configured local profile
./.artillery/run-artillery.sh local

# Run a short 90/10 read/write mix. This creates persistent cat records.
ARTILLERY_ALLOW_WRITES=YES ./.artillery/run-artillery.sh local --with-writes --smoke

# Equivalent npm entry point
npm run test:artillery-load -- local --read-only --smoke

# Production is blocked
./.artillery/run-artillery.sh prod --read-only --smoke
```

Arguments:

| Argument                          | Meaning                                                                                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `local`, `dev`, `preprod`, `prod` | Select the target environment. If omitted, the runner uses `ARTILLERY_ENV`, defaulting to `local`. Production always exits before Artillery starts. |
| `--read-only`                     | Select only `read-workload` (the default). It logs in and performs GET requests. It creates Redis session state, but no cat records.                |
| `--with-writes`                   | Run both weighted scenarios: 90% `read-workload`, 10% `write-cat`. Cat records persist and are tagged with the run ID.                              |
| `--smoke`                         | Override the phases to 10 seconds at 1 new VU/s. The minimum request-rate check becomes 2 requests/s.                                               |
| `--quick`                         | Override the phases to 30 seconds at 10 new VUs/s. The minimum request-rate check becomes 20 requests/s.                                            |

The write scenario checks `ARTILLERY_ALLOW_WRITES=YES` before login and again before creating a cat. Set it only on that command. Do not put it in `.env`. There is no cat cleanup yet, so avoid `--with-writes` against shared data.

`arrivalRate` means **new virtual users per second**, not simultaneous users or HTTP requests per second. One read-workload VU sends three requests: login, `GET /api/v1/cats`, and `GET /api/v1/users`. The write-cat VU sends login and `POST /api/v1/cats`. Scenario weights apply to VUs, not individual requests.

## Environment settings

| Variable                            | Required for          | Notes                                                                                                                                                               |
| ----------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARTILLERY_TARGET_LOCAL`            | Local                 | Defaults to `http://localhost:5000`; only loopback targets are accepted. The legacy `ARTILLERY_TARGET` is also accepted for local and is subject to the same check. |
| `ARTILLERY_TEST_EMAIL`              | All current scenarios | Use a dedicated non-production test account.                                                                                                                        |
| `ARTILLERY_TEST_PASSWORD`           | All current scenarios | Keep it in local `.env` or a secret store. Never commit or print it.                                                                                                |
| `ARTILLERY_TARGET_DEV`              | Dev                   | Required HTTPS URL. Its origin must exactly match `ARTILLERY_ALLOWED_ORIGINS_DEV`.                                                                                  |
| `ARTILLERY_ALLOWED_ORIGINS_DEV`     | Dev                   | Comma-separated approved HTTPS origins.                                                                                                                             |
| `ARTILLERY_TARGET_PREPROD`          | Preprod               | Required HTTPS URL. Its origin must exactly match `ARTILLERY_ALLOWED_ORIGINS_PREPROD`.                                                                              |
| `ARTILLERY_ALLOWED_ORIGINS_PREPROD` | Preprod               | Comma-separated approved HTTPS origins.                                                                                                                             |
| `ARTILLERY_TARGET_PROD`             | Not used              | Production is blocked; there is no approved production target.                                                                                                      |
| `ARTILLERY_ENV`                     | Optional              | Environment used when the command has no environment argument. Defaults to `local`.                                                                                 |
| `ARTILLERY_ALLOW_WRITES=YES`        | `--with-writes` only  | One-command acknowledgment. The runner never reads this from `.env`.                                                                                                |

Example remote entries, only after the owners approve the origins:

```env
ARTILLERY_TARGET_DEV=https://<approved-dev-host>
ARTILLERY_ALLOWED_ORIGINS_DEV=https://<approved-dev-host>
ARTILLERY_TARGET_PREPROD=https://<approved-preprod-host>
ARTILLERY_ALLOWED_ORIGINS_PREPROD=https://<approved-preprod-host>
```

Do not use a personal or production account. Do not put credentials in target URLs. The runner validates local as loopback and dev/preprod as HTTPS plus an exact origin match. Production is blocked because the current login creates Redis session state and no production-safe authentication flow has been approved.

## Regular profile sizes

These are configured arrival schedules, not capacity claims. Approximate arrivals are `duration × arrivalRate`; they are not concurrent-user counts.

| Profile | Phases                                                     | Approx. duration | Approx. VU arrivals |
| ------- | ---------------------------------------------------------- | ---------------: | ------------------: |
| Local   | 120s × 25, 300s × 50, 180s × 75, 120s × 25 VUs/s           |           12 min |              34,500 |
| Dev     | 60s × 5, 120s × 10, 300s × 20, 120s × 10 VUs/s             |           10 min |               8,700 |
| Preprod | 120s × 5, 180s × 15, 360s × 30, 120s × 45, 180s × 10 VUs/s |           16 min |              21,300 |
| Prod    | 30s × 1 VU/s placeholder                                   |           30 sec |         30; blocked |

The full local profile is a stress profile, not a smoke test. It can create tens of thousands of Redis login sessions over the run, although each session expires by TTL. Use it only when the local service and dependencies are prepared for that load.

## Starter performance gates

These are fixed boilerplate defaults, **not measurements or valid SLAs for your application**. Before using this test in your project, edit `.artillery/config.yaml` and replace the environment phases (`duration`/`arrivalRate`), HTTP timeout/pool settings, and `plugins.ensure` p95/p99/request-rate limits with values based on your own service, workload, and agreed SLOs. Do not copy the `prod` values as production targets; they are placeholders, and the runner still blocks production.

| Profile | Allowed failed VUs | p95 response time | p99 response time |                  Minimum aggregate HTTP rate |
| ------- | -----------------: | ----------------: | ----------------: | -------------------------------------------: |
| Local   |                  0 |        < 1,000 ms |        < 2,000 ms |       100 requests/s for the regular profile |
| Dev     |                  0 |        < 6,000 ms |       < 10,000 ms |        30 requests/s for the regular profile |
| Preprod |                  0 |       < 10,000 ms |       < 15,000 ms |        45 requests/s for the regular profile |
| Prod    |                  0 |        < 5,000 ms |       < 10,000 ms | 2 requests/s placeholder; profile is blocked |

The smoke and quick commands override only the request-rate minimum to 2 and 20 requests/s, respectively. They still use the selected environment's p95/p99 gates. A passed run means the measured run met these configured checks; it does not prove the service's maximum capacity.

## How to read a run

Each run writes a unique directory under `.artillery/reports/<run-id>/`:

- `summary.md` is the first file to open. It shows pass/fail, environment, selected phases, configured gates, request count/rate, failed VUs, and p95/p99/max latency.
- `run.json` includes the same summary data, effective configuration, exit code, and Artillery metrics.
- `artillery.json` is Artillery's raw aggregate and intermediate metrics report.

Use these checks in order:

1. **Status and failed VUs:** `PASSED` and zero failed VUs are required. Any non-2xx status outside the scenario's 200/201 expectations fails the run.
2. **p95 and p99:** p95 is the latency at or below which 95% of measured requests completed; p99 is the corresponding 99th-percentile latency. Compare both to the gates in the report. The mean can hide a slow tail, so do not use it alone.
3. **Request rate:** compare actual HTTP requests/s to the selected profile's minimum. This is throughput, not the number of concurrent users.
4. **Compare like with like:** use the same target, profile, data, and environment when comparing runs. A smoke test checks basic behavior; it is too short to estimate capacity. A slow percentile or rising failure count signals a problem to investigate, but Artillery alone cannot identify whether the API, database, Redis, or load generator caused it.

A failed SLO makes the command return non-zero. The runner also writes `run.json` and `summary.md` on SLO failure and interruption. The reports omit credentials and request payloads and are ignored by Git. No health probes run during the measured phases.

## Production and extending the boilerplate

Production is intentionally unavailable, including for `--read-only`. The login route writes Redis session state, and no production-safe authentication mechanism, origin approval, or stop procedure has been supplied. The `prod` thresholds and phase are placeholders only. When implementing real production testing, replace the placeholder values with measured, approved SLOs, provide a no-write authentication/read path, add target authorization and an operational stop procedure, and review the data lifecycle first. Do not just remove the production guard.

Before running the full profile in dev or preprod, obtain explicit target-owner approval, set the matching target and allowlist, agree on test timing and monitoring, and verify a stop procedure. Cat-write tests additionally need a bounded dataset and verified cleanup.

## Validation commands

```bash
npm run test:artillery-policy
bash -n .artillery/run-artillery.sh
node --check .artillery/user-flow.mjs
node --check .artillery/write-report.mjs
```

The test suite includes a one-request ensure test against a temporary loopback mock server; it does not contact the API or a remote target. Remote smoke, preprod performance testing, cat cleanup, and Make/package command consolidation remain follow-up work.
