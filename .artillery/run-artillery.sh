#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
CONFIG_FILE="$SCRIPT_DIR/config.yaml"
REPORT_SCRIPT="$SCRIPT_DIR/write-report.mjs"
ARTILLERY_BIN="$REPO_ROOT/node_modules/.bin/artillery"
ENVIRONMENT=""
PROFILE="read-only"
TEST_OPTION=""
ARTILLERY_PID=""
REPORT_FINALIZED=0

show_help() {
  cat <<'HELP'
Artillery load-test runner

Usage: ./.artillery/run-artillery.sh [local|dev|preprod|prod] [options]

Environments:
  local, dev, preprod, prod (production remains blocked)

Options:
  --read-only    Run the authenticated GET workload; creates a Redis session (default)
  --with-writes  Run the weighted read/write mix; creates persistent cat records
  --quick        Run for 30s at 10 arrivals/s
  --smoke        Run for 10s at 1 arrival/s
  -h, --help     Show this help

The write scenario requires ARTILLERY_ALLOW_WRITES=YES in the invoking environment.
The acknowledgment is intentionally never loaded from .env.
HELP
}

load_env_variables() {
  [[ -f "$REPO_ROOT/.env" ]] || return 0

  while IFS= read -r -d '' key && IFS= read -r -d '' value; do
    # Import only Artillery inputs. The write acknowledgment must stay one-shot.
    if [[ "$key" =~ ^ARTILLERY_(TARGET(_LOCAL|_DEV|_PREPROD)?|ENV|TEST_(EMAIL|PASSWORD)|ALLOWED_ORIGINS_(DEV|PREPROD))$ ]] && [[ -z "${!key+x}" ]]; then
      printf -v "$key" '%s' "$value"
      export "$key"
    fi
  done < <(node --input-type=module -e '
    import fs from "node:fs";
    import { parseEnv } from "node:util";
    const parsed = parseEnv(fs.readFileSync(process.argv[1], "utf8"));
    for (const [key, value] of Object.entries(parsed)) process.stdout.write(`${key}\0${value}\0`);
  ' "$REPO_ROOT/.env")
}

while (($#)); do
  case "$1" in
    local|dev|preprod|prod)
      if [[ -n "$ENVIRONMENT" ]]; then
        echo "❌ Specify only one environment." >&2
        exit 2
      fi
      ENVIRONMENT="$1"
      shift
      ;;
    --read-only)
      PROFILE="read-only"
      shift
      ;;
    --with-writes)
      PROFILE="mixed"
      shift
      ;;
    --quick|--smoke)
      if [[ -n "$TEST_OPTION" ]]; then
        echo "❌ Specify only one of --quick or --smoke." >&2
        exit 2
      fi
      TEST_OPTION="${1#--}"
      shift
      ;;
    -h|--help)
      show_help
      exit 0
      ;;
    *)
      echo "❌ Unknown argument: $1" >&2
      show_help
      exit 2
      ;;
  esac
done

load_env_variables
if [[ -z "$ENVIRONMENT" ]]; then
  ENVIRONMENT="${ARTILLERY_ENV:-local}"
fi

if [[ ! "$ENVIRONMENT" =~ ^(local|dev|preprod|prod)$ ]]; then
  echo "❌ Invalid environment: $ENVIRONMENT" >&2
  exit 2
fi

if [[ "$ENVIRONMENT" == "prod" ]]; then
  echo "❌ Production load tests remain disabled. The authenticated read workload creates Redis sessions." >&2
  exit 1
fi

if [[ "$PROFILE" == "mixed" && "${ARTILLERY_ALLOW_WRITES:-}" != "YES" ]]; then
  echo "❌ The weighted scenario creates persistent cat records. Set ARTILLERY_ALLOW_WRITES=YES for this invocation." >&2
  exit 1
fi

if [[ ! -x "$ARTILLERY_BIN" ]]; then
  echo "❌ Artillery is not installed. Run npm ci first." >&2
  exit 1
fi

export ARTILLERY_ENV="$ENVIRONMENT"
case "$ENVIRONMENT" in
  local)
    ARTILLERY_TARGET="${ARTILLERY_TARGET_LOCAL:-${ARTILLERY_TARGET:-http://localhost:5000}}"
    ARTILLERY_ALLOWED_ORIGINS=""
    ;;
  dev)
    ARTILLERY_TARGET="${ARTILLERY_TARGET_DEV:-}"
    ARTILLERY_ALLOWED_ORIGINS="${ARTILLERY_ALLOWED_ORIGINS_DEV:-}"
    ;;
  preprod)
    ARTILLERY_TARGET="${ARTILLERY_TARGET_PREPROD:-}"
    ARTILLERY_ALLOWED_ORIGINS="${ARTILLERY_ALLOWED_ORIGINS_PREPROD:-}"
    ;;
esac

if [[ -z "$ARTILLERY_TARGET" ]]; then
  echo "❌ No target configured for environment: $ENVIRONMENT" >&2
  exit 1
fi

export ARTILLERY_TARGET ARTILLERY_ALLOWED_ORIGINS
export ARTILLERY_RUN_ID="$(node -p "require('node:crypto').randomUUID()")"
export ARTILLERY_TEST_RUN_ID="$ARTILLERY_RUN_ID"

cd "$REPO_ROOT"
export ARTILLERY_DISABLE_TELEMETRY=1
unset ARTILLERY_DISABLE_ENSURE
ARTILLERY_TARGET_ENV="$ENVIRONMENT" \
ARTILLERY_POLICY_TARGET="$ARTILLERY_TARGET" \
ARTILLERY_POLICY_ALLOWED_ORIGINS="$ARTILLERY_ALLOWED_ORIGINS" \
  node --input-type=module -e '
    import { assertArtilleryTarget } from "./.artillery/target-policy.mjs";
    try {
      assertArtilleryTarget({
        environment: process.env.ARTILLERY_TARGET_ENV,
        target: process.env.ARTILLERY_POLICY_TARGET,
        allowedOrigins: process.env.ARTILLERY_POLICY_ALLOWED_ORIGINS
      });
    } catch (error) {
      console.error(`❌ ${error.message}`);
      process.exit(1);
    }
  '

RUN_DIRECTORY="$SCRIPT_DIR/reports/$ARTILLERY_RUN_ID"
ARTILLERY_REPORT_FILE="$RUN_DIRECTORY/artillery.json"
mkdir -p "$RUN_DIRECTORY"
STARTED_AT="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
export ARTILLERY_PROFILE="$PROFILE" ARTILLERY_TEST_OPTION="$TEST_OPTION" ARTILLERY_STARTED_AT="$STARTED_AT"
RUN_CONTEXT="$(ARTILLERY_CONFIG_PATH="$CONFIG_FILE" node -e 'console.log(JSON.stringify({
  configPath: process.env.ARTILLERY_CONFIG_PATH,
  runId: process.env.ARTILLERY_RUN_ID,
  environment: process.env.ARTILLERY_ENV,
  profile: process.env.ARTILLERY_PROFILE,
  testOption: process.env.ARTILLERY_TEST_OPTION,
  target: process.env.ARTILLERY_TARGET,
  startedAt: process.env.ARTILLERY_STARTED_AT
}))')"

SCENARIO_ARGS=()
if [[ "$PROFILE" == "read-only" ]]; then
  SCENARIO_ARGS=(--scenario-name read-workload)
fi

OVERRIDE_ARGS=()
case "$TEST_OPTION" in
  smoke)
    OVERRIDE_ARGS=(--overrides '{"config":{"phases":[{"duration":10,"arrivalRate":1}],"plugins":{"ensure":{"conditions":[{"expression":"vusers.created > 0"},{"expression":"vusers.failed == 0"},{"expression":"http.request_rate >= 2"}]}}}}')
    ;;
  quick)
    OVERRIDE_ARGS=(--overrides '{"config":{"phases":[{"duration":30,"arrivalRate":10}],"plugins":{"ensure":{"conditions":[{"expression":"vusers.created > 0"},{"expression":"vusers.failed == 0"},{"expression":"http.request_rate >= 20"}]}}}}')
    ;;
esac

VARIABLES="$(node -e 'console.log(JSON.stringify({
  artilleryAllowedOrigins: process.env.ARTILLERY_ALLOWED_ORIGINS,
  artilleryRunId: process.env.ARTILLERY_RUN_ID
}))')"

finalize_report() {
  local exit_code="$1"
  local interrupted="$2"

  if [[ "$REPORT_FINALIZED" -eq 1 ]]; then
    return 0
  fi
  REPORT_FINALIZED=1

  node "$REPORT_SCRIPT" \
    "$RUN_DIRECTORY" \
    "$ARTILLERY_REPORT_FILE" \
    "$RUN_CONTEXT" \
    "$exit_code" \
    "$interrupted"
}

handle_signal() {
  local exit_code="$1"

  if [[ -n "$ARTILLERY_PID" ]]; then
    kill -TERM "$ARTILLERY_PID" 2>/dev/null || true
    wait "$ARTILLERY_PID" 2>/dev/null || true
    ARTILLERY_PID=""
  fi

  if ! finalize_report "$exit_code" true; then
    echo "❌ Could not write the interrupted-run report: $RUN_DIRECTORY" >&2
  fi
  exit "$exit_code"
}

trap 'handle_signal 130' INT
trap 'handle_signal 143' TERM

printf '🎯 Artillery profile: %s / %s\n' "$ENVIRONMENT" "$PROFILE"
printf 'Target: %s\n' "$ARTILLERY_TARGET"
printf 'Run ID: %s\n' "$ARTILLERY_RUN_ID"
printf 'Report directory: %s\n' "$RUN_DIRECTORY"
if [[ "$PROFILE" == "mixed" ]]; then
  echo 'Cat writes: explicitly enabled; created cat records persist.'
else
  echo 'Cat writes: disabled; login creates expiring Redis session state.'
fi

"$ARTILLERY_BIN" run \
  --environment "$ENVIRONMENT" \
  --target "$ARTILLERY_TARGET" \
  --variables "$VARIABLES" \
  --output "$ARTILLERY_REPORT_FILE" \
  "${SCENARIO_ARGS[@]}" \
  "${OVERRIDE_ARGS[@]}" \
  "$CONFIG_FILE" &
ARTILLERY_PID=$!

if wait "$ARTILLERY_PID"; then
  ARTILLERY_EXIT_CODE=0
else
  ARTILLERY_EXIT_CODE=$?
fi
ARTILLERY_PID=""
trap - INT TERM

if ! finalize_report "$ARTILLERY_EXIT_CODE" false; then
  echo "❌ Could not write the Artillery report artifacts: $RUN_DIRECTORY" >&2
  if [[ "$ARTILLERY_EXIT_CODE" -eq 0 ]]; then
    ARTILLERY_EXIT_CODE=1
  fi
fi

exit "$ARTILLERY_EXIT_CODE"
