import assert from 'node:assert/strict'
import test from 'node:test'

import { assertArtilleryTarget, assertArtilleryWritesEnabled } from '../target-policy.mjs'

test('allows local load tests only on loopback targets', () => {
  assert.doesNotThrow(() => assertArtilleryTarget({ environment: 'local', target: 'http://localhost:5000' }))
  assert.doesNotThrow(() => assertArtilleryTarget({ environment: 'local', target: 'http://127.0.0.1:5000' }))
  assert.throws(() => assertArtilleryTarget({ environment: 'local', target: 'https://api.example.com' }), /loopback/)
  assert.throws(
    () => assertArtilleryTarget({ environment: 'local', target: 'http://host.docker.internal:5000' }),
    /loopback/
  )
})

test('requires HTTPS and an exact origin allowlist for remote nonproduction environments', () => {
  assert.doesNotThrow(() =>
    assertArtilleryTarget({
      environment: 'dev',
      target: 'https://api.dev.example.com',
      allowedOrigins: 'https://api.dev.example.com,https://other.dev.example.com'
    })
  )
  assert.throws(
    () =>
      assertArtilleryTarget({
        environment: 'dev',
        target: 'https://api.other.example.com',
        allowedOrigins: 'https://api.dev.example.com'
      }),
    /not in the dev allowlist/
  )
  assert.throws(
    () =>
      assertArtilleryTarget({
        environment: 'dev',
        target: 'https://api.dev.example.com:8443',
        allowedOrigins: 'https://api.dev.example.com'
      }),
    /not in the dev allowlist/
  )
  assert.throws(
    () =>
      assertArtilleryTarget({
        environment: 'preprod',
        target: 'http://api.preprod.example.com',
        allowedOrigins: 'http://api.preprod.example.com'
      }),
    /must use HTTPS/
  )
  assert.throws(
    () => assertArtilleryTarget({ environment: 'preprod', target: 'https://api.preprod.example.com' }),
    /must list approved HTTPS origins/
  )
})

test('rejects credential-bearing targets and production runs', () => {
  assert.throws(
    () => assertArtilleryTarget({ environment: 'local', target: 'http://user:password@localhost:5000' }),
    /Do not put credentials/
  )
  assert.throws(
    () => assertArtilleryTarget({ environment: 'prod', target: 'https://api.prod.example.com' }),
    /production profile is disabled/
  )
})

test('requires an explicit opt-in for scenarios that create data', () => {
  assert.throws(() => assertArtilleryWritesEnabled(undefined), /ARTILLERY_ALLOW_WRITES=YES/)
  assert.throws(() => assertArtilleryWritesEnabled('true'), /ARTILLERY_ALLOW_WRITES=YES/)
  assert.doesNotThrow(() => assertArtilleryWritesEnabled('YES'))
})
