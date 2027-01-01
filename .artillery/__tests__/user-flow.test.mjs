import assert from 'node:assert/strict'
import test from 'node:test'

import { assertWriteScenarioEnabled, generateLoginCredentials } from '../user-flow.mjs'

function withEnvironment(values, operation) {
  const originalValues = new Map(Object.keys(values).map((key) => [key, process.env[key]]))
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }

  try {
    operation()
  } finally {
    for (const [key, value] of originalValues) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('when the Artillery environment is production, should reject before login', () => {
  withEnvironment({ ARTILLERY_ENV: undefined }, () => {
    const context = {
      vars: {
        $environment: 'prod',
        target: 'https://api.production.example',
        artilleryEnvironment: 'local',
        artilleryTarget: 'http://localhost:5000'
      }
    }
    let error

    generateLoginCredentials(context, {}, (nextError) => {
      error = nextError
    })

    assert.match(error.message, /production profile is disabled/)
  })
})

test('when the request target is not loopback, should reject despite a legacy local target value', () => {
  withEnvironment({ ARTILLERY_ENV: undefined }, () => {
    const context = {
      vars: {
        $environment: 'local',
        target: 'https://api.example.test',
        artilleryEnvironment: 'local',
        artilleryTarget: 'http://localhost:5000'
      }
    }
    let error

    generateLoginCredentials(context, {}, (nextError) => {
      error = nextError
    })

    assert.match(error.message, /loopback/)
  })
})

test('when the write opt-in is missing, should reject before login', () => {
  withEnvironment({ ARTILLERY_ALLOW_WRITES: undefined, ARTILLERY_ENV: undefined }, () => {
    const context = { vars: { $environment: 'local', target: 'http://localhost:5000' } }
    let error

    assertWriteScenarioEnabled(context, {}, (nextError) => {
      error = nextError
    })

    assert.match(error.message, /ARTILLERY_ALLOW_WRITES=YES/)
  })
})
