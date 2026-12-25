import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'

// The pool size is read when libuv first runs a job, so each case starts a fresh process, runs one
// DNS lookup (a pool job) and counts the `libuv-worker` threads.
const script = `
  import fs from 'node:fs'
  import dns from 'node:dns/promises'
  await import(${JSON.stringify(new URL('../server/agents/babysitter/threadpool.ts', import.meta.url).href)})
  await dns.lookup('localhost')
  const workers = fs.readdirSync('/proc/self/task').filter(t => fs.readFileSync('/proc/self/task/' + t + '/comm', 'utf8').trim() === 'libuv-worker')
  console.log(workers.length)
`
function workers(value?: string) {
  const env = { ...process.env, UV_THREADPOOL_SIZE: value }
  if (value === undefined) delete env.UV_THREADPOOL_SIZE
  return Number(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8' }))
}

test('the service gets 32 pool threads unless the operator sets a size', { skip: process.platform !== 'linux' }, () => {
  assert.equal(workers(), 32)
  assert.equal(workers('8'), 8)
})
