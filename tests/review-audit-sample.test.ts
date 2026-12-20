import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('the audit writes packets only for the PRs left in scope', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-sample-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const repository = 'vite-hub/vitehub'
  const key = repository + '#1'
  const empty = { nodes: [] }
  const thread = { comments: { nodes: [{ url: 'finding', body: 'Check the result.' }] } }
  const raw = { repository, number: 1, commits: empty, reviews: empty, comments: empty, reviewThreads: { nodes: [thread] } }
  mkdirSync(join(dir, 'raw/days/repo'), { recursive: true })
  writeFileSync(join(dir, 'raw/days/repo/day.jsonl'), JSON.stringify(raw))
  mkdirSync(join(dir, 'derived'))
  writeFileSync(join(dir, 'derived/prs.json'), JSON.stringify([{ repository, key, touched: true, state: 'Merged', createdAt: '2026-12-01' }]))
  writeFileSync(join(dir, 'derived/findings.json'), JSON.stringify([{ pr: key, id: 'finding' }]))

  const packets = join(dir, 'packets')
  function sample(scope: string) {
    execFileSync(process.execPath, ['ops/review-audit/sample.mjs', dir, '3', '2', scope, '7'])
    return JSON.parse(readFileSync(join(packets, `manifest-${scope}.json`), 'utf8'))
  }
  assert.deepEqual(sample('other'), { plan: [], tooBig: [], batches: [] })
  const selected = sample('vitehub')
  assert.equal(selected.plan[0].batches, 1)
  assert.equal(selected.batches.length, 1)
  assert.equal(selected.batches[0].batch, 7)
  assert.deepEqual(readdirSync(packets).sort(), ['batch-7.json', 'manifest-other.json', 'manifest-vitehub.json'])
})
