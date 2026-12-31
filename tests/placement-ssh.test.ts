import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { constants, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { localTransport, must, q, runScript, sshTransport } from '../server/agents/babysitter/placement/ssh.ts'

function withFakeSsh(t: test.TestContext, scriptBody: string | ((dir: string) => string)) {
  const dir = mkdtempSync(join(tmpdir(), 'babysitter-ssh-test-'))
  const sshPath = join(dir, 'ssh')
  const body = typeof scriptBody === 'function' ? scriptBody(dir) : scriptBody
  writeFileSync(sshPath, `#!${process.execPath}\n${body}\n`, 'utf8')
  chmodSync(sshPath, 0o755)
  const previousPath = process.env.PATH ?? ''
  process.env.PATH = `${dir}${delimiter}${previousPath}`
  t.after(() => {
    process.env.PATH = previousPath
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir }
}

async function waitForFile(path: string, timeoutMs = 2000): Promise<string> {
  const deadline = Date.now() + timeoutMs
  while (!existsSync(path) || !readFileSync(path, 'utf8')) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${path}`)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  return readFileSync(path, 'utf8')
}

test('q safely single-quotes arbitrary strings for POSIX sh', async () => {
  const transport = localTransport()
  const samples = [
    '',
    'plain',
    `it's a 'quoted' value`,
    '$(echo injected) `uname` $HOME "double"',
    'line1\nline2\t\\slash',
  ]
  for (const sample of samples) {
    const result = await runScript(transport, `printf '%s' ${q(sample)}`)
    assert.equal(result.code, 0)
    assert.equal(result.stdout.toString('utf8'), sample)
  }
})

test('sshTransport.start passes multiplexed SSH flags, control path, target, and script', async (t) => {
  withFakeSsh(t, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
  const transport = sshTransport({
    target: 'svc@host.example',
    controlDirectory: '/tmp/ctrl',
    knownHosts: '/tmp/known_hosts',
    connectTimeoutSeconds: 17,
  })
  const result = await runScript(transport, 'echo hello && true')
  assert.equal(result.code, 0)
  const argv = JSON.parse(result.stdout.toString('utf8')) as string[]
  assert.deepEqual(argv, [
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'UserKnownHostsFile=/tmp/known_hosts',
    '-o', 'ConnectTimeout=17',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=4',
    '-o', 'LogLevel=ERROR',
    '-o', 'ControlMaster=auto',
    '-o', 'ControlPath=/tmp/ctrl/%C',
    '-o', 'ControlPersist=300',
    'svc@host.example',
    '--',
    'echo hello && true',
  ])
})

test('sshTransport.tunnel returns an empty map without spawning ssh when given no ports', async (t) => {
  let spawnedMarker = ''
  withFakeSsh(t, (dir) => {
    spawnedMarker = join(dir, 'spawned')
    return `require('node:fs').writeFileSync(${JSON.stringify(spawnedMarker)}, 'yes'); process.exit(1)`
  })

  const transport = sshTransport({ target: 'svc@host', controlDirectory: '/tmp/c', knownHosts: '/tmp/k' })
  const tunnel = await transport.tunnel!([])
  assert.equal(tunnel.ports.size, 0)
  tunnel.close()
  assert.equal(existsSync(spawnedMarker), false)
})

test('sshTransport.tunnel parses split port allocations into local->remote map and closes with SIGTERM', async (t) => {
  let argsFile = ''
  let closedFile = ''
  withFakeSsh(t, (dir) => {
    argsFile = join(dir, 'args.json')
    closedFile = join(dir, 'closed.txt')
    return `
const fs = require('node:fs')
fs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)))
process.stderr.write('Allocated port 41001 for remote forward to 127.0.')
setTimeout(() => {
  process.stderr.write('0.1:8317\\nAllocated port 41002 for remote forward to 127.0.0.1:9000\\n')
}, 15)
const keepAlive = setInterval(() => {}, 1000)
process.on('SIGTERM', () => {
  clearInterval(keepAlive)
  fs.writeFileSync(${JSON.stringify(closedFile)}, 'SIGTERM')
  process.exit(0)
})
`
  })

  const transport = sshTransport({ target: 'svc@host', controlDirectory: '/tmp/c', knownHosts: '/tmp/k' })
  const tunnel = await transport.tunnel!([8317, 9000])
  try {
    assert.equal(tunnel.ports.get(8317), 41001)
    assert.equal(tunnel.ports.get(9000), 41002)
    assert.equal(tunnel.ports.size, 2)
    const argv = JSON.parse(readFileSync(argsFile, 'utf8')) as string[]
    assert.ok(argv.includes('LogLevel=INFO'))
    assert.ok(argv.includes('ExitOnForwardFailure=yes'))
    assert.ok(argv.includes('127.0.0.1:0:127.0.0.1:8317'))
    assert.ok(argv.includes('127.0.0.1:0:127.0.0.1:9000'))
  }
  finally {
    tunnel.close()
  }
  assert.equal(await waitForFile(closedFile), 'SIGTERM')
})

test('sshTransport.tunnel rejects with exit code and stderr when ssh exits before allocating all ports', async (t) => {
  withFakeSsh(t, `
process.stderr.write('Allocated port 41001 for remote forward to 127.0.0.1:8317\\nError: remote port forwarding failed\\n')
process.exit(255)
`)
  const transport = sshTransport({ target: 'svc@host', controlDirectory: '/tmp/c', knownHosts: '/tmp/k' })
  await assert.rejects(
    transport.tunnel!([8317, 9000]),
    /\[placement\] Tunnel to svc@host failed: ssh exited 255\. .*remote port forwarding failed/s,
  )
})

test('runScript handles Readable input, pre-aborted signals, mid-flight aborts, and timeouts', async () => {
  const transport = localTransport()

  const piped = await runScript(transport, 'cat', { input: Readable.from(['hello ', 'stream']) })
  assert.equal(piped.code, 0)
  assert.equal(piped.stdout.toString('utf8'), 'hello stream')

  let started = false
  const aborted = AbortSignal.abort(new Error('already cancelled'))
  await assert.rejects(
    runScript({ start: (script) => { started = true; return transport.start(script) } }, 'echo should-not-run', { signal: aborted }),
    /already cancelled/,
  )
  assert.equal(started, false)

  const controller = new AbortController()
  setTimeout(() => controller.abort(new Error('stop now')), 40)
  await assert.rejects(
    runScript(transport, 'exec sleep 10', { signal: controller.signal }),
    /stop now/,
  )

  const timedOut = await runScript(transport, 'exec sleep 10', { timeout: 50 })
  assert.equal(timedOut.code, 128 + constants.signals.SIGTERM)
})

test('must returns RunResult on exit 0 and truncates error stderr to the last 2000 characters on failure', async () => {
  const transport = localTransport()
  const ok = await must(transport, 'printf ok', 'probe')
  assert.equal(ok.stdout.toString('utf8'), 'ok')

  const prefix = 'A'.repeat(2500)
  const suffix = 'TAIL_MARKER'
  await assert.rejects(
    must(transport, `printf '%s%s\\n' ${q(prefix)} ${q(suffix)} >&2; exit 7`, 'remote sync'),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /^\[placement\] remote sync failed \(7\): /)
      const tail = error.message.slice('[placement] remote sync failed (7): '.length)
      assert.equal(tail.length, 2000)
      assert.ok(tail.endsWith(suffix))
      return true
    },
  )
})
