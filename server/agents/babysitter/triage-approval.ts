import type { BabysitterMergeReady } from 'vite-hub/presets/babysitter'

const roles = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])

// A custom ready callback replaces the preset's entire approval gate, including trustedAuthors.
// Manual reviews retain their head-only semantics. Daily triage also records the reviewed target.
export function triageApproval(trustedAuthors: readonly string[]): BabysitterMergeReady {
  const trusted = new Set(trustedAuthors.map(login => login.toLowerCase()))
  return ({ snapshot, head, writers }) => {
    const pr = snapshot.pr
    const author = pr?.user ?? pr?.author
    const login = author?.login?.toLowerCase() ?? ''
    const bot = String(author?.type ?? author?.__typename).toLowerCase() === 'bot'
    if (roles.has(pr?.author_association ?? pr?.authorAssociation ?? '')
      || trusted.has(bot && !login.endsWith('[bot]') ? login + '[bot]' : login)) return true

    const parents = new Map(snapshot.hostHeads?.map(entry => [entry.head, entry.parent]))
    const eligible = new Set<string>()
    for (let sha: string | undefined = head; sha && !eligible.has(sha); sha = parents.get(sha)) eligible.add(sha)

    const reviews = Object.values(snapshot.reviews)
    const latest = new Map<string, typeof reviews[number]>()
    for (const review of reviews) {
      const reviewer = (review.user?.login ?? review.author?.login)?.toLowerCase()
      if (!reviewer || review.deleted || (writers && !writers.has(reviewer))) continue
      if (!roles.has(String(review.author_association ?? review.authorAssociation))) continue
      if (review.state !== 'APPROVED' && review.state !== 'CHANGES_REQUESTED') continue
      const previous = latest.get(reviewer)
      if (String(previous?.submitted_at ?? previous?.submittedAt ?? '') <= String(review.submitted_at ?? review.submittedAt ?? ''))
        latest.set(reviewer, review)
    }

    // The preset shows "Needs maintainer approval" on the pull request only for a reason that starts with its own wording.
    const requirement = `a maintainer's approval of ${head.slice(0, 7)}`
    let approved = false
    for (const [reviewer, review] of latest) {
      if (review.state === 'CHANGES_REQUESTED') return `${requirement}: ${reviewer} requested changes`
      if (!eligible.has(review.commit_id ?? review.commit?.oid ?? '')) continue
      const target = pr?.base?.ref ?? pr?.baseRefName
      if (review.body?.startsWith('Daily triage target: ') && (!target || review.body !== 'Daily triage target: ' + target)) continue
      approved = true
    }
    return approved || requirement
  }
}
