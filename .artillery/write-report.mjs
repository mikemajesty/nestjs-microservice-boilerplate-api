import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const formatValue = (value, suffix = '') => (typeof value === 'number' ? `${value}${suffix}` : 'n/a')

const readArtilleryReport = (reportPath) => {
  if (!existsSync(reportPath)) return null

  try {
    return JSON.parse(readFileSync(reportPath, 'utf8'))
  } catch {
    return null
  }
}

export function buildRunArtifact({ context, exitCode, interrupted = false, artilleryReport }) {
  const aggregate = artilleryReport?.aggregate ?? null
  const counters = aggregate?.counters ?? {}
  const rates = aggregate?.rates ?? {}
  const summaries = aggregate?.summaries ?? {}
  const responseTime = summaries['http.response_time'] ?? {}
  const completedAt = context.completedAt ?? new Date().toISOString()
  const config = parse(readFileSync(context.configPath, 'utf8'))
  const environmentConfig = config.config.environments[context.environment] ?? {}
  const ensure = environmentConfig.plugins?.ensure ?? {}
  const phases =
    context.testOption === 'smoke'
      ? [{ duration: 10, arrivalRate: 1 }]
      : context.testOption === 'quick'
        ? [{ duration: 30, arrivalRate: 10 }]
        : (environmentConfig.phases ?? config.config.phases)
  const requestRateMinimum = context.testOption === 'smoke' ? 2 : context.testOption === 'quick' ? 20 : null
  const conditions = (ensure.conditions ?? []).map(({ expression }) =>
    expression.startsWith('http.request_rate >=') && requestRateMinimum !== null
      ? `http.request_rate >= ${requestRateMinimum}`
      : expression
  )
  const hasMetrics = Number(counters['http.requests']) > 0 && Number(counters['vusers.created']) > 0
  const status = interrupted ? 'interrupted' : exitCode === 0 && artilleryReport && hasMetrics ? 'passed' : 'failed'
  const failureReason =
    exitCode !== 0
      ? `Artillery exited with code ${exitCode}; ${artilleryReport ? 'inspect the console output and JSON metrics.' : 'no readable JSON report was produced.'}`
      : !artilleryReport
        ? 'Artillery did not produce a readable JSON report.'
        : !hasMetrics
          ? 'The JSON report does not contain completed request and VU metrics.'
          : null

  return {
    schemaVersion: 1,
    runId: context.runId,
    environment: context.environment,
    profile: context.profile,
    scenarios: context.profile === 'read-only' ? ['read-workload'] : ['read-workload', 'write-cat'],
    targetOrigin: new URL(context.target).origin,
    startedAt: context.startedAt,
    completedAt,
    durationSeconds: Math.max(0, (Date.parse(completedAt) - Date.parse(context.startedAt)) / 1000),
    status,
    exitCode,
    failureReason,
    effectiveConfig: {
      phases,
      thresholds: ensure.thresholds ?? [],
      conditions
    },
    metrics: {
      requests: counters['http.requests'] ?? null,
      requestRate: rates['http.request_rate'] ?? null,
      virtualUsersCreated: counters['vusers.created'] ?? null,
      virtualUsersCompleted: counters['vusers.completed'] ?? null,
      virtualUsersFailed: counters['vusers.failed'] ?? null,
      responseTime
    },
    artilleryReport
  }
}

export function renderRunSummary(artifact) {
  const metrics = artifact.metrics
  const scenarios = artifact.scenarios.join(', ')
  const phaseRows = artifact.effectiveConfig.phases
    .map(({ duration, arrivalRate }) => `| ${duration}s | ${arrivalRate} VUs/s |`)
    .join('\n')
  const thresholdRows = artifact.effectiveConfig.thresholds
    .map((threshold) => {
      const [metric, limit] = Object.entries(threshold)[0] ?? []
      return metric ? `| ${metric} | < ${limit} |` : ''
    })
    .filter(Boolean)
    .join('\n')
  const conditionRows = artifact.effectiveConfig.conditions.map((condition) => `| ${condition} |`).join('\n')
  const responseTime = metrics.responseTime

  return `# Artillery run ${artifact.runId}

- **Status:** ${artifact.status.toUpperCase()} (exit code ${artifact.exitCode})
- **Environment:** ${artifact.environment}
- **Profile:** ${artifact.profile}
- **Scenarios:** ${scenarios}
- **Target origin:** ${artifact.targetOrigin}
- **Started:** ${artifact.startedAt}
- **Duration:** ${formatValue(artifact.durationSeconds, 's')}

## Effective phases

| Duration | Arrival rate |
| --- | --- |
${phaseRows}

## SLO checks

| Metric | Limit |
| --- | --- |
${thresholdRows || '| None | |'}

| Condition |
| --- |
${conditionRows || '| None |'}

## Results

| Metric | Value |
| --- | ---: |
| HTTP requests | ${formatValue(metrics.requests)} |
| HTTP request rate | ${formatValue(metrics.requestRate, ' requests/s')} |
| Virtual users created | ${formatValue(metrics.virtualUsersCreated)} |
| Virtual users completed | ${formatValue(metrics.virtualUsersCompleted)} |
| Virtual users failed | ${formatValue(metrics.virtualUsersFailed)} |
| Response time p95 | ${formatValue(responseTime.p95, ' ms')} |
| Response time p99 | ${formatValue(responseTime.p99, ' ms')} |
| Response time max | ${formatValue(responseTime.max, ' ms')} |

${artifact.failureReason ? `Report note: ${artifact.failureReason}\n` : ''}
`
}

export function writeRunArtifacts({ runDirectory, artilleryReportPath, context, exitCode, interrupted = false }) {
  mkdirSync(runDirectory, { recursive: true })
  const artifact = buildRunArtifact({
    context,
    exitCode,
    interrupted,
    artilleryReport: readArtilleryReport(artilleryReportPath)
  })

  writeFileSync(path.join(runDirectory, 'run.json'), `${JSON.stringify(artifact, null, 2)}\n`)
  writeFileSync(path.join(runDirectory, 'summary.md'), renderRunSummary(artifact))
  return artifact
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [runDirectory, artilleryReportPath, contextJson, exitCode, interrupted] = process.argv.slice(2)
    const artifact = writeRunArtifacts({
      runDirectory,
      artilleryReportPath,
      context: JSON.parse(contextJson),
      exitCode: Number(exitCode),
      interrupted: interrupted === 'true'
    })
    console.log(`Run report [${artifact.status}]: ${path.join(runDirectory, 'summary.md')}`)
  } catch (error) {
    console.error(`Could not write Artillery run report: ${error.message}`)
    process.exitCode = 1
  }
}
