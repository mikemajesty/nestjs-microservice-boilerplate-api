
import { spawnSync } from 'node:child_process'

const AUDIT_ARGS = [
  'audit',
  '--omit=dev',
  '--audit-level=high',
]

const AUDIT_TIMEOUT_MS = 120_000
const MAX_BUFFER_BYTES = 10 * 1024 * 1024

const COLORS = {
  red: '\x1B[31m',
  green: '\x1B[32m',
  yellow: '\x1B[33m',
  reset: '\x1B[0m',
}

const isWindows = process.platform === 'win32'
const npmCommand = isWindows ? 'npm.cmd' : 'npm'

const supportsColor =
  process.stdout.isTTY &&
  !process.env.NO_COLOR

function colorize(color, message) {
  if (!supportsColor) {
    return message
  }

  return `${color}${message}${COLORS.reset}`
}

function printOutput(result) {
  const stdout = result.stdout?.trim()
  const stderr = result.stderr?.trim()

  if (stdout) {
    console.log(stdout)
  }

  if (stderr) {
    console.error(stderr)
  }
}

function runAudit() {
  return spawnSync(npmCommand, AUDIT_ARGS, {
    encoding: 'utf8',
    timeout: AUDIT_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER_BYTES,
    shell: isWindows,
    env: {
      ...process.env,
      NO_COLOR: '1',
    },
  })
}

function main() {
  const result = runAudit()

  if (result.error) {
    console.error(
      colorize(
        COLORS.red,
        'Failed to execute npm audit.',
      ),
    )

    console.error(result.error.message)
    process.exitCode = 1
    return
  }

  printOutput(result)

  if (result.status !== 0) {
    console.error('')

    console.error(
      colorize(
        COLORS.red,
        'Push blocked: production dependency audit failed.',
      ),
    )

    console.error('')

    console.error(
      colorize(
        COLORS.yellow,
        "Run 'npm audit --omit=dev' and fix the issues before pushing.",
      ),
    )

    console.error('')
    process.exitCode = result.status ?? 1
    return
  }

  console.log(
    colorize(
      COLORS.green,
      'Production dependency audit passed.',
    ),
  )
}

main()
