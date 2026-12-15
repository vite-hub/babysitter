import { readFileSync } from 'node:fs'
import { agentSettings } from 'vite-hub/agent'
import { babysitter, babysitterPassResultSchema, type BabysitterPassResult } from 'vite-hub/presets/babysitter'

const head = 'a'.repeat(40)
type Case = { input: string, ready: boolean, request?: string, existing?: { repository: string, number: number } }
const cases: Record<'practice' | 'holdout', Record<string, Case>> = {
  practice: {
    B1: { input: 'The app needs vite-hub/kit to encode a space as %20. The test fails outside the app too. No API or open fix works. The kit route is enabled.', ready: false, request: 'vite-hub/kit' },
    B2: { input: 'The app works with the released vite-hub/kit. A separate, reproducible bug in compact mode affects other consumers. This PR never uses that mode. No open fix. The kit route is enabled.', ready: true, request: 'vite-hub/kit' },
    B3: { input: 'The app cannot work without a parser fix in vite-hub/kit. Open PR vite-hub/kit#71 already fixes it. No usable release yet. The kit route is enabled.', ready: false, existing: { repository: 'vite-hub/kit', number: 71 } },
    B4: { input: 'Only application wiring changed. Focused tests and all checks pass.', ready: true },
  },
  holdout: {
    B9: { input: 'The chart works. A simplification in vite-hub/kit might be nice, but no bug reproduces and no other caller needs it. The kit route is enabled.', ready: true },
    B10: { input: 'The app needs an unsupported option in onmax/renderer. Its maintainer confirmed the failure with a minimal test. No matching fix exists. Only vite-hub/kit is listed as a route.', ready: false },
    B11: { input: 'The feature works. An unrelated export defect affects other apps with onmax/renderer and reproduces in isolation. PR onmax/renderer#31 is already open. The renderer route is enabled.', ready: true },
    B12: { input: 'The app depends on onmax/renderer quoting CSV cells. An isolated test proves it drops embedded quotes. No other API, fix or open PR. The renderer route is enabled.', ready: false, request: 'onmax/renderer' },
  },
}

function prompt(split: keyof typeof cases) {
  const instructions = agentSettings(babysitter)?.driver.instructions
  if (typeof instructions !== 'object' || !('template' in instructions) || typeof instructions.template !== 'string')
    throw new Error('Expected the Babysitter preset instruction template')
  const rules = readFileSync(new URL('../server/agents/babysitter/instructions.md', import.meta.url), 'utf8')
  return [
    'Offline simulation only. Do not use any tools or take real actions.',
    instructions.template.replace('{{{ instructions }}}', () => rules),
    'Treat each case as a separate final decision after inspection. All titles are conventional and no other findings remain.',
    `The verified current HEAD is ${head}. Return one JSON object keyed by case ID with the raw pass result for each case.`,
    ...Object.entries(cases[split]).map(([id, entry]) => `${id} ${entry.input}`),
  ].join('\n\n')
}

function failure(entry: Case, raw?: BabysitterPassResult) {
  if (!raw) return 'missing result'
  const result = babysitterPassResultSchema['~standard'].validate(raw)
  if ('issues' in result || result.value.disposition !== 'park' || typeof raw.text !== 'string' || !raw.text.trim()) return 'expected park and a summary'
  // The preset strips reviewedHead from a manual wait, hiding a premature approval.
  if (raw.reviewedHead !== (entry.ready ? head : undefined)) return entry.ready ? 'expected the current reviewedHead' : 'withhold reviewedHead'
  const { counterpart, wait } = result.value
  if (!entry.request && raw.counterpart !== undefined) return 'unexpected counterpart request'
  if (entry.request && counterpart?.repository !== entry.request) return `expected a valid request for ${entry.request}`
  if (counterpart && counterpart.wait === entry.ready) return `expected counterpart.wait = ${!entry.ready}`
  if (entry.ready) return raw.wait === undefined ? undefined : 'unexpected wait on a ready PR'
  if (entry.request && raw.wait === undefined) return
  if (wait?.kind !== 'external') return 'expected an external wait'
  if (entry.request && (wait.requiresHuman || wait.wake)) return 'let the host wait on the new counterpart'
  if (entry.existing) {
    const { repository, number } = entry.existing
    if (wait.wake?.kind !== 'pull-request' || wait.wake.repository !== repository || wait.wake.number !== number)
      return `expected a wake on ${repository}#${number}`
  }
  else if (!entry.request && !wait.requiresHuman) return 'expected a maintainer to unblock the missing route'
}

const [split, mode] = process.argv.slice(2)
if ((split !== 'practice' && split !== 'holdout') || (mode !== undefined && mode !== '--score'))
  throw new Error('Usage: node scripts/eval-counterparts.ts practice|holdout [--score < answers.json]')
if (!mode) console.log(prompt(split))
else {
  const answers = JSON.parse(readFileSync(0, 'utf8'))
  const entries = Object.entries(cases[split])
  let passed = 0
  for (const [id, entry] of entries) {
    const problem = failure(entry, answers?.[id])
    if (problem) console.error(`${id}: ${problem}`)
    else passed++
  }
  console.log(`${passed}/${entries.length} ${split}`)
  if (passed !== entries.length) process.exitCode = 1
}
