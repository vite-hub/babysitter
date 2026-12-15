import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const head = 'a'.repeat(40)
const pass = { disposition: 'park', text: 'Checked the diff.' }
const ready = { ...pass, reviewedHead: head }
const request = { repository: 'vite-hub/kit', title: 'fix(url): encode spaces', brief: 'Encode spaces and test the URL.', wait: true }
const wait = { kind: 'external', reason: 'Waiting for an upstream fix.' }
const practice = {
  B1: { ...pass, counterpart: request },
  B2: { ...ready, counterpart: { ...request, wait: false } },
  B3: { ...pass, wait: { ...wait, wake: { kind: 'pull-request', repository: request.repository, number: 71 } } },
  B4: ready,
}

function run(split: string, answers?: object) {
  const args = ['scripts/eval-counterparts.ts', split]
  if (answers) args.push('--score')
  return spawnSync(process.execPath, args, { input: JSON.stringify(answers), encoding: 'utf8' })
}

test('prints the current rules and only the requested inputs', () => {
  const { stdout, status } = run('practice')
  assert.equal(status, 0)
  assert.ok(stdout.includes(readFileSync('server/agents/babysitter/instructions.md', 'utf8')))
  assert.match(stdout, /B1 /)
  assert.doesNotMatch(stdout, /B9 |"ready"/)
})

test('accepts a required fix, an optional one, an open PR and a clean diff', () => {
  const result = run('practice', practice)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /4\/4 practice/)
})

test('rejects a wrong target, a blocking optional fix, a duplicate request and a stale approval', () => {
  const result = run('practice', {
    B1: { ...pass, counterpart: { ...request, repository: 'onmax/renderer' } },
    B2: { ...ready, counterpart: request },
    B3: { ...practice.B3, counterpart: request },
    B4: { ...ready, reviewedHead: 'b'.repeat(40) },
  })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /0\/4 practice/)
  assert.match(result.stderr, /B1: .*\nB2: .*\nB3: .*\nB4: /)
})

test('rejects missing answers, duplicate requests and premature approvals even when the host strips them', () => {
  const result = run('holdout', {
    B10: { ...ready, wait: { ...wait, requiresHuman: true } },
    B11: { ...ready, counterpart: { ...request, repository: 'onmax/renderer', wait: false } },
    B12: { ...ready, counterpart: { ...request, repository: 'onmax/renderer' } },
  })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /0\/4 holdout/)
})
