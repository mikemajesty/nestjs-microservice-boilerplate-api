import { assertArtilleryTarget, assertArtilleryWritesEnabled } from './target-policy.mjs'

function assertScenarioTarget(context) {
  const environment = context.vars?.$environment ?? process.env.ARTILLERY_ENV
  const target = context.vars?.target ?? process.env.ARTILLERY_TARGET
  const allowedOrigins = context.vars?.artilleryAllowedOrigins || process.env.ARTILLERY_ALLOWED_ORIGINS

  assertArtilleryTarget({ environment, target, allowedOrigins })
}

export function generateLoginCredentials(context, events, next) {
  try {
    assertScenarioTarget(context)
  } catch (error) {
    return next(error)
  }

  const email = process.env.ARTILLERY_TEST_EMAIL
  const password = process.env.ARTILLERY_TEST_PASSWORD

  if (!email || !password) {
    return next(
      new Error(
        `Missing artillery credentials: email=${email ? 'set' : 'missing'}, password=${password ? 'set' : 'missing'}`
      )
    )
  }

  context.vars ??= {}
  context.vars.email = email
  context.vars.password = password
  return next()
}

export function assertWriteScenarioEnabled(context, events, next) {
  try {
    assertScenarioTarget(context)
    assertArtilleryWritesEnabled(process.env.ARTILLERY_ALLOW_WRITES)
  } catch (error) {
    return next(error)
  }

  return next()
}

export function generateCatData(requestParams, context, events, next) {
  try {
    assertScenarioTarget(context)
    assertArtilleryWritesEnabled(process.env.ARTILLERY_ALLOW_WRITES)
  } catch (error) {
    return next(error)
  }

  context.vars ??= {}
  const runId = context.vars.artilleryRunId ?? process.env.ARTILLERY_RUN_ID
  if (typeof runId !== 'string' || !runId) {
    return next(new Error('ARTILLERY_RUN_ID is required to identify load-test data'))
  }

  const catNames = [
    'Artillery Cat',
    'Test Cat',
    'Load Cat',
    'Stress Cat',
    'Benchmark Cat',
    'Thunder Cat',
    'Lightning Cat',
    'Storm Cat',
    'Speed Cat',
    'Power Cat'
  ]
  const breeds = [
    'Persian',
    'Siamese',
    'Maine Coon',
    'British Shorthair',
    'Ragdoll',
    'Bengal',
    'Russian Blue',
    'Abyssinian',
    'Scottish Fold',
    'Sphynx'
  ]

  context.vars.catName = `artillery-${runId}-${catNames[Math.floor(Math.random() * catNames.length)]}-${Math.floor(Math.random() * 1000)}`
  context.vars.catAge = Math.floor(Math.random() * 15) + 1
  context.vars.catBreed = breeds[Math.floor(Math.random() * breeds.length)]

  return next()
}

export default {
  assertWriteScenarioEnabled,
  generateCatData,
  generateLoginCredentials
}
