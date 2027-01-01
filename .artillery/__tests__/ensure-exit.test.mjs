import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { stringify } from 'yaml'

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url))
const artilleryBinary = path.join(repositoryRoot, 'node_modules/.bin/artillery')

test('when an ensure threshold fails, should return a non-zero Artillery exit code', async (t) => {
  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'artillery-ensure-test-'))
  const reportPath = path.join(temporaryDirectory, 'artillery.json')
  const scriptPath = path.join(temporaryDirectory, 'test.yaml')
  const server = createServer((_request, response) => {
    setTimeout(() => {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end('ok')
    }, 80)
  })

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    rmSync(temporaryDirectory, { recursive: true, force: true })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const script = {
    config: {
      target: `http://127.0.0.1:${address.port}`,
      phases: [{ duration: 1, arrivalRate: 1 }],
      plugins: {
        ensure: {
          thresholds: [{ 'http.response_time.p95': 1 }]
        }
      }
    },
    scenarios: [{ flow: [{ get: { url: '/' } }] }]
  }
  writeFileSync(scriptPath, stringify(script))

  const result = await new Promise((resolve, reject) => {
    let output = ''
    let timedOut = false
    const child = spawn(artilleryBinary, ['run', '--output', reportPath, scriptPath], {
      cwd: repositoryRoot,
      env: { ...process.env, ARTILLERY_DISABLE_TELEMETRY: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const timeout = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, 30000)

    child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk) => (output += chunk))
    child.once('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.once('close', (code, signal) => {
      clearTimeout(timeout)
      if (timedOut) {
        reject(new Error('Artillery ensure test timed out'))
      } else {
        resolve({ code, signal, output })
      }
    })
  })

  assert.notEqual(result.code, 0, result.output)
  assert.match(result.output, /http\.response_time\.p95/)
  assert.ok(readFileSync(reportPath, 'utf8').includes('http.response_time'))
})
