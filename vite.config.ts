import { nitro } from 'nitro/vite'
import { defineConfig } from 'vite'
import { vitehub } from 'vite-hub'
import { env } from 'vite-hub/env'

export default defineConfig({
  plugins: [
    vitehub({
      host: 'node',
      env: {
        // A Docker build has no .git, so the image passes the revision in GIT_SHA, which gitCommit() reads first.
        public: { releaseRevision: env({ source: env.gitCommit() }) },
        // Each value reads BABYSITTER_<NAME>, such as BABYSITTER_REPOS. A list takes commas or line breaks.
        server: {
          babysitter: {
            repos: env.list({ default: [] }),
            repositoryPriorityMinutes: env.json({ default: { 'vite-hub/vitehub': 10 } }),
            maintainers: env.list({ default: [] }),
            contributors: env.list({ default: [] }),
            trustedContributors: env.list({ default: [] }),
            // The preset matches a bot in either spelling, `renovate` or `renovate[bot]`.
            botAuthors: env.list({ default: ['renovate', 'dependabot'] }),
            codeReviewRepos: env.list({ default: [] }),
            reviewChecks: env.list({ default: [] }),
            mainRepairRepos: env.list({ default: [] }),
            mainRepairWorkflows: env.list({ default: ['ci'] }),
            // JSON, such as {"acme/app":["ci"]}: required checks the host may merge past when they fail
            // the same way on the base branch.
            bypassInheritedChecks: env.json({ default: {} }),
            // JSON: the checks that let a stack child land in its parent when its head ran the shorter
            // suite of a stacked pull request and not the default branch's required checks.
            foldChecks: env.json({ default: { 'vite-hub/vitehub': ['stacked / ci'] } }),
            // JSON, such as {"acme/app":"preview/pr-{number}"}: the branch that gets an approved fork head
            // when a required check, like pkg.pr.new, runs only on pushes to the repository.
            forkHeadBranches: env.json({ default: {} }),
            // JSON, such as {"onmax/comark-ui":["vite-hub/drop"]}: where a pass may ask the host for a counterpart PR.
            // Off by default. Only repositories of the three owners in config.ts are accepted.
            counterparts: env.json({ default: {} }),
          },
        },
      },
      // An empty value (compose passes one when .env leaves it unset) means no public URL.
      publicUrl: process.env.BABYSITTER_PUBLIC_URL || undefined,
      agent: {
        // Agent State lives under the working directory. The Console journal defaults to the build
        // checkout, so a deployment sets VITEHUB_AGENT_INVOCATIONS_DATABASE_URL to a path beside it.
        providers: { state: { driver: 'sqlite', url: 'file:.vitehub/agent-state.db' } },
        invocations: { retention: { maxSize: '2GB', maxRecords: 2000, maxAge: '14d' } },
        routes: {
          // The GitHub App still posts to the path ViteHub served before vitehub#4923 moved it to /_vitehub.
          aliases: {
            '/api/webhooks/github': { agent: 'babysitter', webhook: 'github' },
            '/api/_vitehub/agents/babysitter/webhooks/github': { agent: 'babysitter', webhook: 'github' },
          },
        },
      },
      observability: {
        service: 'babysitter',
        posthog: {
          apiKey: env({ optional: true, secret: true, source: env.source('POSTHOG_API_KEY') }),
          host: 'https://us.i.posthog.com',
        },
      },
      blob: false,
      // The ViteHub Console signs its calls; each linked caller's public key is a VITEHUB_CONSOLE_KEY_<NAME> variable.
      console: true,
      database: false,
      kv: { driver: 'fs-lite' },
      schedule: false,
      workflow: false,
      workspace: false,
    }),
    nitro({ serverDir: true }),
  ],
})
