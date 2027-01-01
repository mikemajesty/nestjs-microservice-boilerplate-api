import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { writeRunArtifacts } from '../write-report.mjs'

const configPath = new URL('../config.yaml', import.meta.url)
const baseContext = {
  configPath: fileURLToPath(configPath),
  environment: 'local',
  profile: 'read-only',
  runId: 'run-test-uuid',
  startedAt: '2026-01-01T00:00:00.000Z',
  target: 'http://localhost:5000',
  testOption: 'smoke'
}
const sampleReport = {
  aggregate: {
    counters: {
      'http.requests': 30,
      'vusers.created': 10,
      'vusers.completed': 10,
      'vusers.failed': 0
    },
    rates: { 'http.request_rate': 3 },
    summaries: { 'http.response_time': { p95: 250, p99: 280, max: 300 } }
  },
  intermediate: []
}

function createTemporaryDirectory() {
  return mkdtempSync(path.join(os.tmpdir(), 'artillery-report-test-'))
}

test('when Artillery passes, should write unique JSON and readable reports', () => {
  const runDirectory = createTemporaryDirectory()
  const artilleryReportPath = path.join(runDirectory, 'artillery.json')
  writeFileSync(artilleryReportPath, JSON.stringify(sampleReport))

  try {
    const artifact = writeRunArtifacts({
      runDirectory,
      artilleryReportPath,
      context: { ...baseContext, completedAt: '2026-01-01T00:00:10.000Z' },
      exitCode: 0
    })
    const stored = JSON.parse(readFileSync(path.join(runDirectory, 'run.json'), 'utf8'))
    const summary = readFileSync(path.join(runDirectory, 'summary.md'), 'utf8')

    assert.equal(artifact.status, 'passed')
    assert.equal(stored.metrics.requests, 30)
    assert.equal(stored.effectiveConfig.phases[0].duration, 10)
    assert.ok(stored.effectiveConfig.conditions.includes('http.request_rate >= 2'))
    assert.match(summary, /Response time p95 \| 250 ms/)
    assert.doesNotMatch(summary, /password|admin@/i)
  } finally {
    rmSync(runDirectory, { recursive: true, force: true })
  }
})

test('when Artillery fails with metrics, should retain the failed result in both reports', () => {
  const runDirectory = createTemporaryDirectory()
  const artilleryReportPath = path.join(runDirectory, 'artillery.json')
  writeFileSync(artilleryReportPath, JSON.stringify(sampleReport))

  try {
    const artifact = writeRunArtifacts({
      runDirectory,
      artilleryReportPath,
      context: { ...baseContext, testOption: '' },
      exitCode: 1
    })
    const summary = readFileSync(path.join(runDirectory, 'summary.md'), 'utf8')

    assert.equal(artifact.status, 'failed')
    assert.equal(artifact.exitCode, 1)
    assert.equal(artifact.metrics.virtualUsersFailed, 0)
    assert.match(summary, /FAILED \(exit code 1\)/)
    assert.match(summary, /inspect the console output and JSON metrics/)
  } finally {
    rmSync(runDirectory, { recursive: true, force: true })
  }
})

test('when Artillery does not produce JSON, should still write a failure summary', () => {
  const runDirectory = createTemporaryDirectory()
  const artilleryReportPath = path.join(runDirectory, 'missing-artillery.json')

  try {
    const artifact = writeRunArtifacts({
      runDirectory,
      artilleryReportPath,
      context: { ...baseContext, completedAt: '2026-01-01T00:00:01.000Z' },
      exitCode: 130,
      interrupted: true
    })
    const stored = JSON.parse(readFileSync(path.join(runDirectory, 'run.json'), 'utf8'))
    const summary = readFileSync(path.join(runDirectory, 'summary.md'), 'utf8')

    assert.equal(artifact.status, 'interrupted')
    assert.equal(stored.artilleryReport, null)
    assert.match(summary, /INTERRUPTED/)
    assert.match(summary, /no readable JSON report was produced/)
  } finally {
    rmSync(runDirectory, { recursive: true, force: true })
  }
})
