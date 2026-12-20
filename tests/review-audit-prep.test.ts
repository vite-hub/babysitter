import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('the review audit counts unclear findings in the charts and totals', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-prep-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'derived'))
  mkdirSync(join(dir, 'judged'))
  const write = (file: string, value: unknown) => writeFileSync(join(dir, file), JSON.stringify(value))
  const repository = 'vite-hub/vitehub'
  const pr = repository + '#1'
  const createdAt = '2026-11-09T12:00:00Z'
  const findings = ['valid-bug', 'unclear'].map(valid => ({ id: valid, valid, verdict: 'n/a', action: 'ignored', reply: 'no-reply', codeOwner: 'author', note: 'Checked' }))
  write('derived/prs.json', [{ key: pr, repository, touched: true, createdAt, state: 'Open' }])
  write('derived/passes.json', [])
  write('derived/findings.json', findings.map(({ id }) => ({ id, pr, repository, reviewer: 'Pullfrog', severity: 'P1', title: 'Review', createdAt })))
  write('judged/one.json', { prs: [{ pr, findings, note: 'Checked' }] })

  const output = join(dir, 'report.json')
  execFileSync(process.execPath, ['ops/review-audit/prep.mjs', dir, output])
  const report = JSON.parse(readFileSync(output, 'utf8'))
  for (const rows of [report.data.byReviewer, report.data.bySeverity]) {
    assert.equal(rows[0].end, '2')
    assert.equal(rows[0].Unclear, 1)
  }
  const matrix = report.views.flatMap((view: { blocks: unknown[] }) => view.blocks)
    .find((block: { data: string }) => block.data === 'matrixRows')
  assert.ok(matrix.columns.includes('Unclear'))
})
