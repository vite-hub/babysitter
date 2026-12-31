import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { it } from 'node:test'
import { loadState } from '../ops/review-requests/review-requests.mjs'

it('recovers complete JSON without a trailing newline and ignores malformed pending JSON', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'review-state-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  const state = { 'vite-hub/example#7': { threadId: 'original' } }
  writeFileSync(file, '{}')
  writeFileSync(file + '.tmp', JSON.stringify(state, null, 2))
  assert.deepEqual(loadState(file, false), state)
  writeFileSync(file + '.tmp', '{\n  "broken":\n}\n')
  assert.deepEqual(loadState(file, false), state)
})

for (const action of ['send', 'start']) {
  it(`recovers an acknowledged ${action} after an interrupted state rename without another delivery`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'review-restart-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'state.json')
    const key = 'vite-hub/example#7'
    const requestedAt = new Date().toISOString()
    const pr = {
      number: 7, headRefOid: 'abc1234', baseRefName: 'main', repository: { nameWithOwner: 'vite-hub/example', owner: { login: 'vite-hub' } },
      timelineItems: { nodes: [{ createdAt: requestedAt, actor: { login: 'author' }, requestedReviewer: { login: 'onmax' } }] },
    }
    writeFileSync(file, JSON.stringify(action === 'start' ? {} : { [key]: { requestedAt: '2020-01-01T00:00:00Z', threadId: 'original', remote: 'origin' } }))
    mkdirSync(join(dir, 'userdata'))
    const db = new DatabaseSync(join(dir, 'userdata', 'statev2.sqlite'))
    db.exec("create table projection_projects (project_id text, workspace_root text, created_at text, deleted_at text, archived_at text); insert into projection_projects values ('example', '.', '1', null, null)")
    db.close()
    writeFileSync(join(dir, 'gh'), '#!/bin/sh\necho "$PRS"\n', { mode: 0o755 })
    writeFileSync(join(dir, 'git'), '#!/bin/sh\necho "origin https://github.com/vite-hub/example.git"\n', { mode: 0o755 })
    writeFileSync(join(dir, 't3'), `#!/bin/sh
while read -r _; do :; done
echo "$2" >> "$T3CODE_HOME/log"
echo '{"threadId":"replacement"}'
  `, { mode: 0o755 })
    const fault = join(dir, 'fault.mjs')
    writeFileSync(fault, `
      import fs from 'node:fs'
      import { syncBuiltinESMExports } from 'node:module'
      fs.renameSync = () => { throw new Error('injected rename failure') }
      syncBuiltinESMExports()
    `)
    const run = (mode?: 'fault' | 'preview') => spawnSync(process.execPath, [
      ...mode === 'fault' ? ['--import', fault] : [],
      'ops/review-requests/review-requests.mjs', '--state', file,
      ...mode === 'preview' ? ['--dry-run'] : [],
    ], {
      encoding: 'utf8',
      env: { PATH: dir, T3CODE_HOME: dir, PRS: JSON.stringify({ data: { search: { nodes: [pr] } } }) },
    })
    const interrupted = run('fault')
    assert.equal(interrupted.status, 1, interrupted.stderr)
    assert.match(interrupted.stderr, /injected rename failure/)
    const previous = readFileSync(file, 'utf8')
    const preview = run('preview')
    assert.equal(preview.status, 0, preview.stderr)
    assert.equal(readFileSync(file, 'utf8'), previous)
    const restart = run()
    assert.equal(restart.status, 0, restart.stderr)
    assert.equal(readFileSync(join(dir, 'log'), 'utf8'), action + '\n')
    const entry = JSON.parse(readFileSync(file, 'utf8'))[key]
    assert.equal(entry.threadId, action === 'start' ? 'replacement' : 'original')
    assert.equal(entry.requestedAt, requestedAt)
    // A torn write ending at an inner object's closing brace must not hide the last good state.
    writeFileSync(file + '.tmp', '{\n  "other": {\n  }\n')
    const torn = run()
    assert.equal(torn.status, 0, torn.stderr)
    assert.equal(readFileSync(join(dir, 'log'), 'utf8'), action + '\n')
  })
}
