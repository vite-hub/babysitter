import assert from 'node:assert/strict'
import test from 'node:test'
import { babysitterConfig, type BabysitterLists } from '../server/agents/babysitter/config.ts'

// The defaults that vite.config.ts declares. ViteHub's env.list() and env.json() parse the variables.
function lists(values: Partial<BabysitterLists> = {}): BabysitterLists {
  return {
    repos: [],
    repositoryPriorityMinutes: {},
    maintainers: [],
    contributors: [],
    trustedContributors: [],
    botAuthors: ['renovate', 'dependabot'],
    reviewChecks: [],
    codeReviewRepos: [],
    mainRepairRepos: [],
    mainRepairWorkflows: ['ci'],
    bypassInheritedChecks: {},
    foldChecks: {},
    forkHeadBranches: {},
    counterparts: {},
    ...values,
  }
}

test('repository priority does not extend the allow list', () => {
  const repositoryPriorityMinutes = { 'org/core': 10, 'org/other': 5 }
  const config = babysitterConfig(lists({ repos: ['org/core'], repositoryPriorityMinutes }), {})
  assert.deepEqual(config.repositories, ['org/core'])
  assert.deepEqual(config.repositoryPriorityMinutes, repositoryPriorityMinutes)
})

test('an empty environment names no organization', () => {
  const config = babysitterConfig(lists(), {})
  assert.deepEqual(config.repositories, [])
  assert.deepEqual(config.repositoryPriorityMinutes, {})
  assert.deepEqual(config.maintainers, [])
  assert.deepEqual(config.contributors, [])
  assert.deepEqual(config.reviewChecks, [])
  assert.equal(config.codeReview, false)
  assert.deepEqual(config.trustedAuthors, [])
  assert.deepEqual(config.bypassInheritedChecks, {})
  assert.deepEqual(config.foldChecks, {})
  assert.equal(config.mainRepair, false)
  assert.deepEqual(config.authorFilter, { authorAssociation: { allow: ['OWNER', 'MEMBER', 'COLLABORATOR'] } })
  assert.equal(config.model, 'gpt-6.2-sol')
  assert.equal(config.reasoningEffort, 'medium')
  assert.equal(config.failedRepairModel, 'gpt-6.3-astra')
  assert.equal(config.concurrency, 16)
  assert.equal(config.modelConcurrency, undefined)
  assert.deepEqual(config.inputTokens, { hourly: undefined, daily: undefined })
})

test('only Sol defaults to Astra after a failed repair, and operators can override or disable it', () => {
  const config = babysitterConfig(lists(), { BABYSITTER_MODEL: 'gpt-6.2-sol', BABYSITTER_REASONING_EFFORT: 'medium' })
  assert.equal(config.failedRepairModel, 'gpt-6.3-astra')
  assert.equal(babysitterConfig(lists(), { BABYSITTER_MODEL: 'other' }).failedRepairModel, undefined)
  assert.equal(babysitterConfig(lists(), { BABYSITTER_FAILED_REPAIR_MODEL: 'stronger' }).failedRepairModel, 'stronger')
  assert.equal(babysitterConfig(lists(), { BABYSITTER_FAILED_REPAIR_MODEL: '' }).failedRepairModel, undefined)
})

test('maintainers switch the filter to a login list with Renovate and Dependabot', () => {
  const config = babysitterConfig(lists({ maintainers: ['alice', 'bob'], contributors: ['carol'] }), {})
  assert.deepEqual(config.authorFilter, { author: { allow: ['alice', 'bob', 'carol', 'renovate', 'dependabot'] } })
  assert.deepEqual(config.trustedAuthors, ['alice', 'bob', 'renovate', 'dependabot'])
})

test('bot authors replace the defaults', () => {
  const config = babysitterConfig(lists({ maintainers: ['alice'], botAuthors: ['my-app'] }), {})
  assert.deepEqual(config.authorFilter, { author: { allow: ['alice', 'my-app'] } })
})

test('the merge gate trusts bots in their [bot] spelling', () => {
  assert.deepEqual(babysitterConfig(lists(), {}).mergeWithoutApproval, ['renovate[bot]', 'dependabot[bot]'])
  assert.deepEqual(babysitterConfig(lists({ botAuthors: ['my-app', 'other[bot]'] }), {}).mergeWithoutApproval, ['my-app[bot]', 'other[bot]'])
})

test('trusted contributors get passes and merge with no approval, and their drafts stay drafts', () => {
  const config = babysitterConfig(lists({ maintainers: ['alice'], contributors: ['carol'], trustedContributors: ['dave'] }), {})
  assert.deepEqual(config.authorFilter, { author: { allow: ['alice', 'carol', 'dave', 'renovate', 'dependabot'] } })
  assert.deepEqual(config.mergeWithoutApproval, ['renovate[bot]', 'dependabot[bot]', 'dave'])
  assert.deepEqual(config.trustedAuthors, ['alice', 'renovate', 'dependabot'])
})

test('inherited checks to merge past are a JSON map of repository to check names', () => {
  const config = babysitterConfig(lists({ bypassInheritedChecks: { 'vite-hub/vitehub': ['ci', 'publish preview packages'] } }), {})
  assert.deepEqual(config.bypassInheritedChecks, { 'vite-hub/vitehub': ['ci', 'publish preview packages'] })
})

test('fork head branches are a JSON map of repository to branch', () => {
  assert.deepEqual(babysitterConfig(lists(), {}).forkHeadBranches, {})
  const config = babysitterConfig(lists({ forkHeadBranches: { 'vite-hub/vitehub': 'preview/pr-{number}' } }), {})
  assert.deepEqual(config.forkHeadBranches, { 'vite-hub/vitehub': 'preview/pr-{number}' })
})

test('private review defaults to three rounds for selected repositories only', () => {
  const sources = lists({ repos: ['org/app', 'org/lib'], codeReviewRepos: ['Org/App'], reviewChecks: ['audit'] })
  assert.deepEqual(babysitterConfig(sources, {}).codeReview, { maxRounds: 3, repositories: ['org/app'] })
  assert.equal(babysitterConfig(lists(), { BABYSITTER_CODE_REVIEW_ROUNDS: '3' }).codeReview, false)
  assert.throws(() => babysitterConfig(lists({ codeReviewRepos: ['org/unknown'] }), { BABYSITTER_CODE_REVIEW_ROUNDS: '3' }), /BABYSITTER_CODE_REVIEW_REPOS/)
  const config = babysitterConfig(sources, { BABYSITTER_CODE_REVIEW_ROUNDS: '2' })
  assert.deepEqual(config.codeReview, { maxRounds: 2, repositories: ['org/app'] })
  assert.deepEqual(config.reviewChecks, ['audit'])
  assert.equal(babysitterConfig(sources, { BABYSITTER_CODE_REVIEW_ROUNDS: '0' }).codeReview, false)
  assert.throws(() => babysitterConfig(sources, { BABYSITTER_CODE_REVIEW_ROUNDS: '1.5' }), /BABYSITTER_CODE_REVIEW_ROUNDS/)
})

test('counts must be non-negative integers', () => {
  assert.deepEqual(babysitterConfig(lists(), { BABYSITTER_HOURLY_INPUT_TOKENS: '0', BABYSITTER_DAILY_INPUT_TOKENS: ' ' }).inputTokens, { hourly: 0, daily: undefined })
  assert.equal(babysitterConfig(lists(), { BABYSITTER_MODEL_CONCURRENCY: '20' }).modelConcurrency, 20)
  assert.throws(() => babysitterConfig(lists(), { BABYSITTER_DAILY_INPUT_TOKENS: '-1' }), /BABYSITTER_DAILY_INPUT_TOKENS must be a non-negative integer/)
})

test('main repair watches the listed repositories, on ci unless workflows are named', () => {
  assert.deepEqual(babysitterConfig(lists({ mainRepairRepos: ['a/b'] }), {}).mainRepair, { repositories: ['a/b'], workflows: ['ci'] })
  assert.deepEqual(babysitterConfig(lists({ mainRepairRepos: ['a/b'], mainRepairWorkflows: ['ci', 'pkg.pr.new'] }), {}).mainRepair, { repositories: ['a/b'], workflows: ['ci', 'pkg.pr.new'] })
  assert.equal(babysitterConfig(lists({ mainRepairWorkflows: ['ci'] }), {}).mainRepair, false)
})

const both = ['onmax/comark-ui', 'vite-hub/drop']

test('counterparts are off by default', () => {
  assert.equal(babysitterConfig(lists(), {}).counterparts, false)
})

test('counterparts pass explicit routes and only the configured maintainers', () => {
  const config = babysitterConfig(lists({
    repos: both,
    maintainers: ['alice'],
    contributors: ['carol'],
    counterparts: { 'onmax/comark-ui': ['vite-hub/drop'] },
  }), {})
  assert.deepEqual(config.counterparts, { targets: { 'onmax/comark-ui': ['vite-hub/drop'] }, maintainers: ['alice'] })
})

test('counterparts accept any repository of the three owners that is served and routed', () => {
  const repos = ['onmax/any-lib', 'vite-hub/other', 'words-with-agents/readerly']
  const config = babysitterConfig(lists({ repos, counterparts: { 'Onmax/Any-Lib': ['words-with-agents/readerly', 'vite-hub/other'] } }), {})
  assert.deepEqual(config.counterparts, { targets: { 'onmax/any-lib': ['words-with-agents/readerly', 'vite-hub/other'] }, maintainers: [] })
})

test('counterparts fail closed on any other route', () => {
  const bad = (counterparts: unknown, repos = [...both, 'vite-hub/vitehub', 'nuxt/nuxt']) => assert.throws(() => babysitterConfig(lists({ repos, counterparts }), {}), /BABYSITTER_COUNTERPARTS/)
  bad({ 'onmax/comark-ui': ['nuxt/nuxt'] })
  bad({ 'acme/app': ['vite-hub/drop'] })
  bad({ 'onmax/comark-ui': ['onmax/comark-ui'] })
  bad({ 'onmax/comark-ui': ['vite-hub/vitehub'] }, both)
  bad({ 'onmax/comark-ui': [] })
  bad({ 'onmax/comark-ui': 'vite-hub/drop' })
  bad(['onmax/comark-ui'])
  bad(null)
  bad({ 'vite-hub/drop': ['comarkdown/comark'] }, [...both, 'comarkdown/comark'])
  for (const name of ['nuxt/nuxt', 'nitrojs/nitro', 'h3js/h3', 'comarkdown/comark', 'onmax-evil/app', 'vite-hub.evil/app', 'onmax/../app', 'onmax/app/extra', 'onmax/', '/app', 'onmax', 'onmax/a b']) {
    bad({ 'onmax/comark-ui': [name] }, [...both, name])
    bad({ [name]: ['onmax/comark-ui'] }, [...both, name])
  }
  bad({ 'onmax/comark-ui': ['vite-hub/drop'] }, [])
})
