// Everything an operator sets per deployment. The defaults name no person, bot or check of any
// one organization; vite-hub's own values live in its host environment.

type Env = Record<string, string | undefined>

/**
 * The lists and the JSON map, parsed by the `env.server.babysitter` declarations in vite.config.ts from
 * BABYSITTER_REPOS, BABYSITTER_MAINTAINERS and the other variables of the same names.
 */
export interface BabysitterLists {
  repos: readonly string[]
  repositoryPriorityMinutes: unknown
  maintainers: readonly string[]
  contributors: readonly string[]
  trustedContributors: readonly string[]
  botAuthors: readonly string[]
  reviewChecks: readonly string[]
  codeReviewRepos: readonly string[]
  mainRepairRepos: readonly string[]
  mainRepairWorkflows: readonly string[]
  bypassInheritedChecks: unknown
  foldChecks: unknown
  forkHeadBranches: unknown
  counterparts: unknown
}

const counterpartOwners = ['onmax', 'vite-hub', 'words-with-agents']
const repositoryName = /^([a-z0-9](?:[a-z0-9-]{0,38}))\/([a-z0-9._-]{1,100})$/

function counterpartTargets(value: unknown, served: readonly string[]) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('BABYSITTER_COUNTERPARTS must be a JSON object of source to target repositories')
  const entries = Object.entries(value)
  if (!entries.length) return undefined
  const lower = (name: string) => name.trim().toLowerCase()
  const servedNames = served.map(lower)
  const targets: Record<string, string[]> = {}
  for (const [source, list] of entries) {
    const from = lower(source)
    if (!Array.isArray(list) || !list.length || !list.every(item => typeof item === 'string')) throw new Error(`BABYSITTER_COUNTERPARTS: ${source} needs a list of target repositories`)
    const to = list.map(lower)
    for (const name of [from, ...to]) {
      const match = repositoryName.exec(name)
      if (!match || match[2] === '.' || match[2] === '..' || !counterpartOwners.includes(match[1]!)) throw new Error(`BABYSITTER_COUNTERPARTS: ${name} is not a repository of ${counterpartOwners.join(', ')}`)
      if (!servedNames.includes(name)) throw new Error(`BABYSITTER_COUNTERPARTS: ${name} is not in BABYSITTER_REPOS`)
    }
    if (to.includes(from)) throw new Error(`BABYSITTER_COUNTERPARTS: ${source} cannot target itself`)
    if (Object.hasOwn(targets, from)) throw new Error(`BABYSITTER_COUNTERPARTS: ${source} appears twice`)
    targets[from] = [...new Set(to)]
  }
  return targets
}

function count(env: Env, name: string) {
  const raw = env[name]
  if (raw === undefined || raw.trim() === '') return undefined
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} must be a non-negative integer`)
  return value
}

export function babysitterConfig(lists: BabysitterLists, env: Env = process.env) {
  const maxRounds = count(env, 'BABYSITTER_CODE_REVIEW_ROUNDS') ?? 3
  const repositories = lists.codeReviewRepos.map(name => name.trim().toLowerCase())
  for (const name of repositories) {
    if (!lists.repos.some(repo => repo.toLowerCase() === name)) throw new Error(`BABYSITTER_CODE_REVIEW_REPOS: ${name} is not in BABYSITTER_REPOS`)
  }
  const targets = counterpartTargets(lists.counterparts, lists.repos)
  const maintainers = [...lists.maintainers]
  const contributors = [...lists.contributors]
  const trustedContributors = [...lists.trustedContributors]
  // The preset matches a bot in either spelling, `renovate` or `renovate[bot]`.
  const bots = [...lists.botAuthors]
  const model = env.BABYSITTER_MODEL || 'gpt-6.2-sol'
  const failedRepairModel = env.BABYSITTER_FAILED_REPAIR_MODEL ?? (model === 'gpt-6.2-sol' ? 'gpt-6.3-astra' : undefined)
  return {
    repositories: [...lists.repos],
    // SAFETY: The preset validates the repository names and minute values before starting the queue.
    repositoryPriorityMinutes: lists.repositoryPriorityMinutes as Record<string, number>,
    maintainers,
    contributors,
    // Authors without write access whose PRs merge with no approval: the bot accounts, which the gate
    // matches only in their `[bot]` spelling, and the outside contributors an operator trusts.
    mergeWithoutApproval: [...bots.map(name => name.endsWith('[bot]') ? name : `${name}[bot]`), ...trustedContributors],
    // Authors whose drafts the merge gate marks ready: everyone listed except outside contributors.
    trustedAuthors: maintainers.length ? [...maintainers, ...bots] : [],
    // Without a maintainer list, GitHub's roles on the repository decide whose PRs get worked.
    authorFilter: maintainers.length
      ? { author: { allow: [...maintainers, ...contributors, ...trustedContributors, ...bots] } }
      : { authorAssociation: { allow: ['OWNER', 'MEMBER', 'COLLABORATOR'] } },
    reviewChecks: [...lists.reviewChecks],
    codeReview: maxRounds && repositories.length ? { maxRounds, repositories } : false as const,
    // JSON, such as {"acme/app":["ci"]}: required checks the host may merge past when they fail the
    // same way on the base branch.
    // SAFETY: The value is JSON from the environment; the preset validates its shape before use.
    bypassInheritedChecks: lists.bypassInheritedChecks as Record<string, string[]>,
    // JSON, such as {"acme/app":["stacked / ci"]}: the checks that let a stack child land in its parent.
    // SAFETY: The value is JSON from the environment; the preset validates its shape before use.
    foldChecks: lists.foldChecks as Record<string, string[]>,
    // JSON, such as {"acme/app":"preview/pr-{number}"}: where an approved fork head goes when a required
    // check runs only on pushes to the repository. The preset validates it.
    // SAFETY: The value is JSON from the environment; the preset validates its shape before use.
    forkHeadBranches: lists.forkHeadBranches as Record<string, string>,
    counterparts: targets ? { targets, maintainers } : false as const,
    // Repositories whose default branch gets a repair PR when one of the workflows fails on it.
    mainRepair: lists.mainRepairRepos.length
      ? { repositories: [...lists.mainRepairRepos], workflows: [...lists.mainRepairWorkflows] }
      : false as const,
    concurrency: count(env, 'BABYSITTER_MAX_OWNERS') ?? 16,
    modelConcurrency: count(env, 'BABYSITTER_MODEL_CONCURRENCY'),
    inputTokens: {
      hourly: count(env, 'BABYSITTER_HOURLY_INPUT_TOKENS'),
      daily: count(env, 'BABYSITTER_DAILY_INPUT_TOKENS'),
    },
    model,
    failedRepairModel: failedRepairModel?.trim() || undefined,
    reasoningEffort: env.BABYSITTER_REASONING_EFFORT || 'medium',
  }
}
