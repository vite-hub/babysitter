import assert from 'node:assert/strict'
import { ChildProcess, execFile, execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { launch, readOnlyReviewer, reviewSandbox } from '../server/agents/babysitter/reviewer.ts'

test('the reviewer reads Git changes but cannot write to the checkout or share the host network', {
  skip: !existsSync('/usr/bin/bwrap'),
}, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'review-checkout-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q'], { cwd })
  writeFileSync(join(cwd, 'change'), 'new content\n')
  execFileSync('git', ['add', 'change'], { cwd })
  const sandbox = [...reviewSandbox(cwd), '--']
  const result = spawnSync('bwrap', [...sandbox, 'sh', '-ec',
    'readlink /proc/self/ns/net; git -C /checkout diff --cached; touch /checkout/forbidden',
  ], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } })
  assert.notEqual(result.stdout.split('\n')[0], readlinkSync('/proc/self/ns/net'))
  assert.match(result.stdout, /\+new content/)
  assert.match(result.stderr, /Read-only file system/)
  assert.equal(existsSync(join(cwd, 'forbidden')), false)
})

test('a reviewer that logs a large diff still returns its review, and a failed one says why', {
  skip: !existsSync('/usr/bin/bwrap'),
}, async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'review-log-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const codex = join(cwd, 'codex')
  // Like Codex, it fails when a write to stderr finds a non-blocking pipe full.
  writeFileSync(codex, `#!/node
require('node:fs').writeSync(2, 'diff '.repeat(1_000_000) + 'last line')
console.log('review')
process.exit(Number(process.argv[2]))
`, { mode: 0o755 })
  const run = (code: string) => promisify(execFile)('bwrap', [
    ...reviewSandbox(cwd), '--ro-bind', codex, '/codex', '--ro-bind', process.execPath, '/node',
    '--', '/node', '-e', launch, '--', code,
  ], { env: { PATH: '/usr/bin:/bin' }, maxBuffer: 8 * 1024 * 1024 })
  assert.equal((await run('0')).stdout, 'review\n')
  await assert.rejects(run('3'), { code: 3, stderr: /last line\n$/ })
})

test('a superseded review stops before setup or while the model relay starts', async (t) => {
  const env = process.env
  t.after(() => { process.env = env })
  process.env = {}
  const spawn = t.mock.method(ChildProcess.prototype, 'spawn', () => assert.fail('unexpected review process'))
  const review = readOnlyReviewer('test')
  const input = { cwd: '/checkout', base: 'main', head: 'old', instructions: 'review' }
  const reason = new Error('Pull request head changed.')
  await assert.rejects(review({ ...input, signal: AbortSignal.abort(reason) }), error => error === reason)

  process.env = { OPENAI_BASE_URL: 'https://example.invalid', CLIPROXY_API_KEY: 'test' }
  const controller = new AbortController()
  const pending = review({ ...input, signal: controller.signal })
  controller.abort(reason)
  await assert.rejects(pending, error => error === reason)
  assert.equal(spawn.mock.callCount(), 0)
})
