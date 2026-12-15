import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { agentInvocationId, defineCapability } from 'vite-hub/agent'
import { papercuts } from 'vite-hub/agent/capabilities'

const categories = ['sandbox-blocked', 'ci-logs-incomplete', 'external-wait']

interface Report {
  category: string
  invocation: string
  version: string
}

async function record(directory: string, createdAt: string, report: Report) {
  const monday = new Date(createdAt)
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7)
  const file = join(directory, monday.toISOString().slice(0, 10) + '.json')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  let reports: Report[]
  try {
    reports = JSON.parse(await readFile(file, 'utf8')).reports
  }
  catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    reports = []
  }
  if (reports.some(entry => entry.invocation === report.invocation && entry.category === report.category)) return
  reports.push(report)
  const groups = Map.groupBy(reports, entry => entry.category)
  const counts = Object.fromEntries(Array.from(groups, ([category, entries]) => [category, entries.length]))
  await writeFile(file + '.tmp', JSON.stringify({ counts, reports }, null, 2) + '\n', { mode: 0o600, flush: true })
  await rename(file + '.tmp', file)
}

export function privatePapercuts(version: string, directory = join(process.cwd(), '.vitehub', 'papercuts')) {
  // One host owns the data directory. Serialize concurrent passes and publish only complete digests.
  let pending = Promise.resolve()
  const capability = papercuts({
    dedupe: false,
    async report({ papercut }) {
      if (!papercut.run || !categories.includes(papercut.message)) throw new Error('Invalid paper cut')
      const invocation = await agentInvocationId(papercut.run.runId, papercut.agent?.name)
      const save = pending.then(() => record(directory, papercut.createdAt, { category: papercut.message, invocation, version }))
      pending = save.catch(() => {})
      await save
    },
  })
  return defineCapability({
    ...capability,
    resolve(context) {
      context.tools.transform((tools) => {
        const execute = tools?.report_papercut?.execute
        if (!execute) throw new Error('Missing paper cut tool')
        return {
          ...tools,
          report_papercut: {
            name: 'report_papercut',
            description: 'Report one obstacle once per pass. Choose a category and continue the repair.',
            inputSchema: {
              type: 'object',
              properties: { category: { type: 'string', enum: categories } },
              required: ['category'],
              additionalProperties: false,
            },
            async execute(input) {
              if (!input || typeof input !== 'object' || !('category' in input) || Object.keys(input).length !== 1
                || typeof input.category !== 'string' || !categories.includes(input.category)) return { reported: false, reason: 'invalid category' }
              try {
                return await execute({ message: input.category })
              }
              catch {
                return { reported: false, reason: 'private storage unavailable' }
              }
            },
          },
        }
      })
    },
  })
}
