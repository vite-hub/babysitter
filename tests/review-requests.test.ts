import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { againPrompt, decide, githubRepo, latestRequest, MAX_AGE_MS, startPrompt } from '../ops/review-requests/review-requests.mjs'

const NOW = Date.parse('2026-12-03T09:00:00Z')

function request(login: string, createdAt: string, reviewer = 'onmax', typename = 'User') {
  return { createdAt, actor: { __typename: typename, login }, requestedReviewer: { login: reviewer } }
}

function pullRequest(nodes: unknown[], owner = 'quiverdk') {
  return {
    number: 282,
    url: `https://github.com/${owner}/k8s/pull/282`,
    headRefOid: 'b'.repeat(40),
    baseRefName: 'main',
    author: { login: '63r6o' },
    repository: { nameWithOwner: `${owner}/k8s`, owner: { login: owner } },
    timelineItems: { nodes },
  }
}

describe('decide', () => {
  it('starts a thread for a new request from a person', () => {
    const action = decide(pullRequest([request('63r6o', '2026-12-03T08:00:00Z')]), undefined, NOW)
    assert.equal(action.type, 'start')
    assert.equal(action.request.actor, '63r6o')
  })

  it('sends a repeated request to the PR thread', () => {
    const pr = pullRequest([request('63r6o', '2026-12-02T08:00:00Z'), request('63r6o', '2026-12-03T08:30:00Z')])
    const entry = { threadId: 't1', requestedAt: '2026-12-02T08:00:00Z', head: 'a'.repeat(40), remote: 'origin' }
    assert.equal(decide(pr, entry, NOW).type, 'send')
  })

  it('does nothing for a request already handled', () => {
    const pr = pullRequest([request('63r6o', '2026-12-03T08:00:00Z')])
    assert.equal(decide(pr, { threadId: 't1', requestedAt: '2026-12-03T08:00:00Z', head: 'b'.repeat(40), remote: 'origin' }, NOW).type, 'skip')
  })

  it('records an old request without a thread, so the first run starts none', () => {
    const pr = pullRequest([request('63r6o', new Date(NOW - MAX_AGE_MS - 1).toISOString())])
    assert.equal(decide(pr, undefined, NOW).type, 'record')
  })

  it('ignores bots, other reviewers and owners outside the four', () => {
    assert.equal(decide(pullRequest([request('quiver-bot', '2026-12-03T08:00:00Z', 'onmax', 'Bot')]), undefined, NOW).type, 'skip')
    assert.equal(decide(pullRequest([request('renovate[bot]', '2026-12-03T08:00:00Z')]), undefined, NOW).type, 'skip')
    assert.equal(decide(pullRequest([request('63r6o', '2026-12-03T08:00:00Z', 'Christoffersn')]), undefined, NOW).type, 'skip')
    assert.equal(decide(pullRequest([request('63r6o', '2026-12-03T08:00:00Z')], 'nuxt'), undefined, NOW).type, 'skip')
  })
})

describe('latestRequest', () => {
  it('takes the newest request for Maxi', () => {
    const pr = pullRequest([request('a', '2026-12-01T00:00:00Z'), request('b', '2026-12-02T00:00:00Z'), request('c', '2026-12-03T00:00:00Z', 'someone')])
    assert.deepEqual(latestRequest(pr), { at: '2026-12-02T00:00:00Z', actor: 'b', bot: false })
  })
})

describe('prompts', () => {
  it('run sol-loop as the reviewer and publish nothing until Maxi answers', () => {
    const pr = pullRequest([])
    const text = startPrompt(pr, { at: '2026-12-03T08:00:00Z', actor: '63r6o', bot: false }, 'origin')
    assert.match(text, /`sol-loop` skill on this PR as the reviewer/)
    assert.match(text, /Publish nothing until Maxi answers/)
    assert.match(text, /no review, approval, comment/)
    assert.match(text, /push to the author's branch/)
    const again = againPrompt(pr, { at: '2026-12-03T08:30:00Z', actor: '63r6o', bot: false }, { threadId: 't1', requestedAt: '2026-12-03T08:00:00Z', head: 'a'.repeat(40), remote: 'origin' })
    assert.match(again, /Publish nothing until Maxi answers/)
    assert.match(again, /does not cover this one/)
    assert.match(again, /git checkout --detach refs\/review-requests\/pr-282/)
  })
})

describe('githubRepo', () => {
  it('reads HTTPS and SSH remotes', () => {
    assert.equal(githubRepo('https://github.com/quiverdk/k8s.git'), 'quiverdk/k8s')
    assert.equal(githubRepo('git@github.com:onmax/Glosa.git'), 'onmax/glosa')
    assert.equal(githubRepo('https://github.com/nuxt/nuxt'), 'nuxt/nuxt')
    assert.equal(githubRepo('https://gitlab.com/a/b.git'), undefined)
  })
})
