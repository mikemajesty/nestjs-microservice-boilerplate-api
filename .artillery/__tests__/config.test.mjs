import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import validateArtilleryScript from '../../node_modules/artillery/dist/lib/util/validate-script.js'

const configPath = new URL('../config.yaml', import.meta.url)
const script = parse(readFileSync(configPath, 'utf8'))

test('defines one canonical Artillery config with complete environment profiles', () => {
  assert.equal(validateArtilleryScript(script), undefined)
  assert.ok(script.config)
  assert.equal(Object.hasOwn(script, 'phases'), false)

  for (const environment of ['local', 'dev', 'preprod', 'prod']) {
    const phases = script.config.environments[environment]?.phases
    assert.ok(Array.isArray(phases) && phases.length > 0, `${environment} phases are required`)
    assert.ok(phases.every(({ duration, arrivalRate }) => duration > 0 && arrivalRate > 0))
  }

  assert.equal(script.config.plugins.expect.reportFailuresAsErrors, true)
  assert.deepEqual(script.config.environments.local.plugins.ensure.thresholds, [
    { 'http.response_time.p95': 1000 },
    { 'http.response_time.p99': 2000 }
  ])
  assert.ok(
    script.config.environments.local.plugins.ensure.conditions.some(
      ({ expression }) => expression === 'vusers.failed == 0'
    )
  )
  assert.ok(
    script.config.environments.dev.plugins.ensure.conditions.some(
      ({ expression }) => expression === 'http.request_rate >= 30'
    )
  )
  assert.ok(
    script.config.environments.preprod.plugins.ensure.conditions.some(
      ({ expression }) => expression === 'http.request_rate >= 45'
    )
  )
})

test('weights the authenticated read workload separately from cat creation', () => {
  const weights = script.scenarios.map(({ weight }) => weight)
  assert.equal(
    weights.reduce((total, weight) => total + weight, 0),
    100
  )

  const readWorkload = script.scenarios.find(({ name }) => name === 'read-workload')
  const writeCat = script.scenarios.find(({ name }) => name === 'write-cat')
  assert.ok(readWorkload)
  assert.ok(writeCat)
  assert.equal(readWorkload.flow[0].function, 'generateLoginCredentials')
  assert.ok(
    readWorkload.flow.some(
      (step) => step.post?.url === '/api/v1/login' && step.post.capture?.some(({ as }) => as === 'authToken')
    )
  )
  assert.deepEqual(
    readWorkload.flow.filter((step) => step.get).map((step) => step.get.url),
    ['/api/v1/cats', '/api/v1/users']
  )
  assert.equal(writeCat.flow[0].function, 'assertWriteScenarioEnabled')
  assert.ok(writeCat.flow.some((step) => step.post?.url === '/api/v1/cats'))
  assert.equal(writeCat.flow.find((step) => step.post?.url === '/api/v1/cats').post.beforeRequest, 'generateCatData')
})
