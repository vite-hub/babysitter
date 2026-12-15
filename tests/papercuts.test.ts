import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { installObservability } from '@vite-hub/agent/observability/host'
import { agentInvocationId, defineAgent, runAgent } from 'vite-hub/agent'
import { privatePapercuts } from '../server/agents/babysitter/papercuts.ts'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'paper-cuts-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  return join(root, 'reports')
}

async function worker(capability, runId, action) {
  const agent = defineAgent({
    name: 'babysitter-worker',
    capabilities: [capability],
    driver: { run: ({ tools }) => action(tools.report_papercut) },
  })
  const pending = []
  const [error, result] = await runAgent(agent, { prompt: 'Check the PR' }, {
    runtimeContext: { runtime: 'vite', run: { runId, threadId: 'private/repo#42' }, waitUntil(task) { pending.push(task) } },
  })
  await Promise.all(pending)
  if (error) throw error.cause ?? error
  return result.output
}

test('the worker accepts only a category and passes no report to analytics', async (t) => {
  const directory = await fixture(t)
  const exported = []
  const record = async (...values) => { exported.push(values) }
  const install = installObservability({ service: 'test', exporter: { capture: record, logs: record, exception: record, flush: async () => {} } })
  install({ hooks: { hook(name, callback) { if (name === 'close') t.after(callback) }, removeHook() {} } })
  const result = await worker(privatePapercuts('ab1cdef', directory), 'run-1', async (tool) => {
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.deepEqual(tool.inputSchema.required, ['category'])
    assert.deepEqual(tool.inputSchema.properties.category.enum, ['sandbox-blocked', 'ci-logs-incomplete', 'external-wait'])
    for (const input of [{ category: 'secret command' }, { category: 'sandbox-blocked', log: 'secret command' }, { message: 'secret command' }, null]) {
      assert.equal((await tool.execute(input)).reported, false)
    }
    return await tool.execute({ category: 'ci-logs-incomplete' })
  })
  assert.equal(result.reported, true)
  assert.ok(exported.some(([name]) => name === '$ai_trace'))
  assert.doesNotMatch(JSON.stringify(exported), /secret command|ci-logs-incomplete|papercut_reported/)
  const [file] = await readdir(directory)
  const body = await readFile(join(directory, file), 'utf8')
  assert.doesNotMatch(body, /secret command|private\/repo|run-1|sandbox-blocked/)
  assert.equal(JSON.parse(body).reports.length, 1)
  assert.equal((await stat(directory)).mode & 0o777, 0o700)
  assert.equal((await stat(join(directory, file))).mode & 0o777, 0o600)
})

test('the weekly digest counts each invocation once per category across restarts and concurrent passes', async (t) => {
  const directory = await fixture(t)
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-13T23:59:59Z') })
  const report = (capability, id, category = 'sandbox-blocked') => worker(capability, id, tool => tool.execute({ category }))
  const first = privatePapercuts('abc1234', directory)
  await Promise.all(['one', 'one', 'two'].map(id => report(first, id)))
  await report(first, 'one', 'external-wait')
  const restarted = privatePapercuts('def5678', directory)
  await report(restarted, 'two')
  const read = async week => JSON.parse(await readFile(join(directory, week + '.json'), 'utf8'))
  const previous = await read('2026-12-07')
  assert.deepEqual(previous.counts, { 'sandbox-blocked': 2, 'external-wait': 1 })
  assert.equal(previous.reports.length, 3)
  assert.ok(previous.reports.every(entry => entry.version === 'abc1234'))
  const reference = await agentInvocationId('one', 'babysitter-worker')
  assert.ok(previous.reports.some(entry => entry.invocation === reference && entry.category === 'external-wait'))
  t.mock.timers.tick(1000)
  await report(restarted, 'three')
  const current = await read('2026-12-14')
  assert.deepEqual(current.counts, { 'sandbox-blocked': 1 })
  assert.equal(current.reports[0].version, 'def5678')
  assert.deepEqual(await read('2026-12-07'), previous)
})

test('a storage failure neither fails the pass nor reports success', async (t) => {
  const directory = await fixture(t)
  await writeFile(directory, 'occupied')
  const result = await worker(privatePapercuts('ab1cdef', directory), 'one', tool => tool.execute({ category: 'external-wait' }))
  assert.equal(result.reported, false)
  assert.doesNotMatch(JSON.stringify(result), /reports|ENOTDIR|EEXIST/)
})
