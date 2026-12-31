# Babysitter

A ViteHub Agent that repairs pull requests, waits for checks and merges the ready ones. It extends
ViteHub's [Babysitter preset](https://vitehub.dev/docs/agents/babysitter), which owns webhook intake,
the durable PR queue, checkouts, CI evidence, repair tools, budgets and merge checks. This repository
only configures it:

| File | What it sets |
| --- | --- |
| [`server/agents/babysitter/agent.ts`](server/agents/babysitter/agent.ts) | Repositories, authors, merge policy, budgets and model |
| [`server/agents/babysitter/instructions.md`](server/agents/babysitter/instructions.md) | Our house rules, added to the preset's repair prompt |
| [`server/agents/babysitter/config.ts`](server/agents/babysitter/config.ts) | The environment variables that `agent.ts` reads |
| [`vite.config.ts`](vite.config.ts) | Node host, Agent State, observability |

Who and what to trust comes from the environment:

- `BABYSITTER_MAINTAINERS`: logins whose PRs get repaired and squash-merged. Without it, the worker
  takes PRs from the repositories' owners, members and collaborators, and ignores the two lists below.
- `BABYSITTER_CONTRIBUTORS`: outside contributors. Their PRs get the same repairs, but merge only
  after someone with write access approves the current head.
- `BABYSITTER_TRUSTED_CONTRIBUTORS`: outside contributors whose PRs merge as soon as they are ready,
  with no approval and without write access to the repository. Their drafts stay drafts.
- `BABYSITTER_BOT_AUTHORS` (default `renovate,dependabot`): bots whose PRs get worked. Add your
  GitHub App's name if it opens PRs.
- `BABYSITTER_REPOSITORY_PRIORITY_MINUTES` gives watched repositories a head start among otherwise equal PRs.
  It defaults to `{"vite-hub/vitehub":10}`. Set `{}` to turn it off. All daily limits still apply.
- `BABYSITTER_REVIEW_CHECKS` (default none): the check names an automated reviewer posts.

Set only `BABYSITTER_CODE_REVIEW_REPOS=your-org/your-repo` to review commits before push.
List watched repositories separated by commas. An empty list disables private review.
In a listed repository, a green PR merges only after a review of its current change that left no
P0 or P1 finding open. External review workflows and checks stay in place.

The default limit is three rounds. Leave `BABYSITTER_CODE_REVIEW_ROUNDS` unset if you
might roll back to a version that applies this setting to every repository. On hosts
that support repository selection, zero disables review.

On a Linux host with Bubblewrap and the Codex binary at `/usr/local/bin/codex`, the
worker calls `reviewCommit` and fixes confirmed P0 and P1 findings. Each round runs
in a separate process with a read-only checkout, private network and a temporary
connection to the model gateway. It has no GitHub credentials. Look for
`babysitter.code_review.reported` in the journal to verify the commit and verdict.

By default, the first repair uses `gpt-6.2-sol` with `medium` reasoning. If CI fails on a repair
the bot pushed, it uses `gpt-6.3-astra` for that head. Both models use `BABYSITTER_REASONING_EFFORT`.
Set `BABYSITTER_FAILED_REPAIR_MODEL` to choose another model or leave its value empty to disable the
switch. If you change `BABYSITTER_MODEL` from Sol, the switch is off unless you set both variables.

[`.env.example`](.env.example) lists the rest.

## Hold a pull request

Add the `babysitter:skip` label. A labelled PR gets no passes, is never marked ready and never
merges. Remove the label to resume.

Converting a PR back to draft does not hold it. For a maintainer or a listed bot, on a branch in
the repository, the worker marks the draft ready again once it is green and merges it.

## Land an outside pull request

A PR from someone without write access merges only after a maintainer approves its current head. If
you push a fix to it, approve the PR afterwards: the push alone does not count. A
[daily triage](ops/daily-triage/README.md) does this for new PRs, and opens PRs for new issues.

## Run your own

Fork this repository and edit `instructions.md` for your reviewer. Then:

1. Create a GitHub App under Settings → Developer settings → GitHub Apps.
   - Webhook URL: `https://<your-host>/api/webhooks/github`, with a random webhook secret.
   - Repository permissions: Contents, Pull requests, Issues and Checks read and write; Actions,
     Commit statuses and Metadata read. Add Workflows write if repairs may touch `.github/workflows`.
   - Events: Pull request, Pull request review, Pull request review comment, Pull request review
     thread, Issue comment, Check run, Check suite, Status, Push and Workflow run.
   - Generate a private key and install the App on the repositories to watch.
2. `cp .env.example .env` and fill in the required values.
3. Start it and log Codex in once. The login lands in the `/data` volume.

   ```sh
   docker compose up -d --build
   docker compose exec babysitter codex login --device-auth
   curl -fsS localhost:3000/_vitehub/host/health
   ```

Expose only `/api/webhooks/github` to the internet, through a reverse proxy or tunnel. To read the
queue and sessions in the [ViteHub Console](https://vitehub.dev/docs/development/console), link the
app there and set the `VITEHUB_CONSOLE_KEY_CONSOLE_<ID>` line it shows.

To restart without interrupting running passes, drain first:

```sh
docker compose kill -s SIGUSR2 babysitter
until curl -s localhost:3000/_vitehub/host/drain | grep -q drained; do sleep 10; done
docker compose up -d --build --force-recreate
```

## Run on a host

vite-hub's own Babysitter runs as the `babysitter-vitehub` systemd service on Slimbook. Its settings
live in drop-ins under `/etc/systemd/system/babysitter-vitehub.service.d/`. Deploy a merged commit with
`scripts/deploy.sh` from a clean `origin/main` checkout: it builds, stages a release directory, drains
the service and restarts it. Before you run it, check that no other deploy is draining
(`pgrep -af '^bash scripts/deploy.sh'`).

The worker starts libuv's thread pool at 32 threads instead of 4, so a GitHub connection's DNS lookup does not wait behind
slow disk operations. Set `UV_THREADPOOL_SIZE` in the unit to use another size.

On any host, Agent State goes to `.vitehub/agent-state.db` under the working directory. Set
`VITEHUB_AGENT_INVOCATIONS_DATABASE_URL` too, such as `file:/srv/babysitter/.vitehub/invocations.sqlite`:
without it, the Console journal lands in the build checkout. Run one process per data directory.

## Read the weekly paper cuts

The worker can report a blocked sandbox check (`sandbox-blocked`), missing CI evidence
(`ci-logs-incomplete`) or a dependency on someone else (`external-wait`). Each report updates
the host's private `.vitehub/papercuts/YYYY-MM-DD.json` for the Monday that starts the week
in UTC. A week without reports has no file. For example, to see the counts for a week, run

```sh
jq .counts .vitehub/papercuts/2026-12-14.json
```

Each category counts once per invocation per week, even after a restart. The `reports` list
keeps only the category, the host release and an opaque invocation reference for the Console
journal. Only the host account can read the directory and files (0700 and 0600). Reports stay
on the host and never go to PostHog. If a write fails, the pass continues.

## Run passes on another machine

Set `BABYSITTER_REMOTE_HOSTS` to `user@host:slots` entries, such as `svc-fleet@servarica:2`, and a
pass runs on that host, because installs, builds and tests write gigabytes to this host's disk. When no
remote host can take the pass, it runs here. Without the variable, every pass runs here.
The worker reaches the host over SSH (Tailscale SSH needs no key) and keeps the queue, the checkout and
the GitHub credentials. The host gets git objects through a mirror under `~/.vitehub-fleet`, installs
from its own pnpm store into a separate copy per pass, and runs Codex there. Codex reaches the worker's tool endpoint and a model relay
on this host through SSH reverse tunnels bound to the host's loopback. The relay accepts a random token
per pass, swaps it for the key of the provider that the worker's Codex config selects, and refuses it once
the pass ends, so the real key never leaves this host. The remote Codex config holds only that
provider's allowlisted settings, and commands Codex runs see the token empty.

With `zstd` installed, a fresh Box can restore a copy of the previous pnpm install for the same
repository, Node runtime and dependency inputs. It verifies the copy offline before use. A failed
verification starts a clean install. The host keeps up to four compressed trees of at most 1 GiB
each. Only initial installs with pinned pnpm can populate the cache. Check `installCache` on
`placement.box.opened` for hits, misses and bypasses.

The host needs `git`, `node`, `codex` and `pnpm` (in `~/.local/bin` or on `PATH`), `setsid`, `flock` and `tar`.
Before each remote pass the worker checks its free disk (4 GiB), memory pressure (10%) and memory,
admitting `(available - 2 GiB) / 2.5 GiB` passes, where available is the smaller of `MemAvailable`
and the user's cgroup `memory.high` headroom. The same check removes Boxes, and kills their processes,
that no running pass owns. `BABYSITTER_REMOTE_MIN_FREE_BYTES`, `BABYSITTER_REMOTE_MAX_MEMORY_PRESSURE`,
`BABYSITTER_REMOTE_RESERVE_BYTES` and `BABYSITTER_REMOTE_PASS_BYTES` change those limits.
`BABYSITTER_LOCAL_SLOTS` caps the passes this host runs, such as `2`. Keep at least one, so passes still run
while the remote hosts are down.

The worker samples Linux I/O pressure after a webhook takes at least five seconds. If tasks waited
for I/O at least 25% of the last ten seconds (`some avg10`), it pauses new local passes for up to
30 seconds. Healthy remote slots, direct merges and running passes stay available. Without remote
capacity the next local pass waits. The worker samples at most once every five seconds, and a
low or unavailable sample clears the pause. Inspect `agents.babysitter.webhooks` at
`/_vitehub/host/health` for the latest sample, pause state and p99 timings across up to 1,000
accepted deliveries. Timings start at the JavaScript route for local requests and at intake for
forwarded deliveries. They exclude the network and any wait before the route runs.

## Keep passes out of the worker's cgroup

Passes are children of the worker process, so by default they share its cgroup: their page cache
evicts the state database's pages and their dirty pages throttle the worker's own writes. With
`Delegate=yes` and `DelegateSubgroup=main` in the systemd unit, set `BABYSITTER_PASS_CGROUP=passes`
and the worker moves every other process from its `main` leaf into a sibling `passes` cgroup once a
second, enabling the memory, CPU and IO controllers on the unit. `BABYSITTER_MAIN_MEMORY_LOW`, such as
`6G`, writes the worker's `memory.low`, so the unit's `MemoryHigh` reclaims pass pages first.

The worker also writes `memory.swap.max=0` on its `main` leaf, so its own memory stays in RAM when the
host runs short; passes can still swap. `memory.low` does not do this: it is best effort, and under it
the kernel moved most of the worker's heap to swap, which the main thread then read back from disk a
page at a time. No change to the unit or the host is needed, since the service owns that file. The
worker's memory now counts in full against the unit's `MemoryMax`: when the unit runs out, the kernel
kills its largest process, a pass or the worker itself, where before it could swap the worker out
first. To let the worker swap again until its next restart, write `max` to `main/memory.swap.max` in
the unit's cgroup as the service user.

## Repair a red main

PR checks run the fast suites and main runs the full ones, so PRs that each pass can break main
together. Set `BABYSITTER_MAIN_REPAIR_REPOS` and, when a workflow in `BABYSITTER_MAIN_REPAIR_WORKFLOWS`
(default `ci`) fails on one of those repositories' default branch, the worker opens a
`babysitter/repair-main-*` PR and repairs it first. This is the preset's
[`mainRepair`](https://vitehub.dev/docs/agents/babysitter#repair-a-red-default-branch); the App needs
the Workflow run event and Actions write access.

## Counterpart PRs

Off by default. Set `BABYSITTER_COUNTERPARTS` to a JSON map from source to target repositories and a
pass may ask the host for one draft PR in the other library's repository. Each route must be listed
explicitly, both ends must be valid `owner/name` repositories of `onmax`, `vite-hub` or
`words-with-agents`, and both must be in `BABYSITTER_REPOS`. Anything else, such as a malformed name,
another owner or a spoofed one, `nuxt/*`, `nitrojs/*`, `h3js/*` or `comarkdown/*` even when served,
stops the host at startup. No owner is allowed as a whole. Only
`BABYSITTER_MAINTAINERS` may request one without a write-access approval of the source head. The
host allows one open counterpart per destination and one new one per rolling 24 hours. Forks
still receive review but cannot trigger writes to another repository.

Install the App in both repositories and include its login in `BABYSITTER_BOT_AUTHORS` so the
destination gets a pass. Review the draft, mark it ready and have a reviewer with write access
approve its latest commit. A push requires a new approval. If a required counterpart closes
without merging or its route is disabled, resolve the dependency and merge the source by hand.
A failed write can consume the daily slot because the host reserves it before writing to GitHub.

### Evaluate counterpart decisions offline

Print a practice prompt with the pinned preset and this checkout’s house rules. Give only its
output to a fresh model session without tools. Save the raw JSON reply as `.data/practice.json`.

```sh
mkdir -p .data
node scripts/eval-counterparts.ts practice > .data/practice.md
node scripts/eval-counterparts.ts practice --score < .data/practice.json
```

The scorer checks requests, waits and the exact reviewed head. It exits nonzero and names
each miss. It cannot verify the model’s explanation or exercise GitHub. Repeat the baseline,
change one instruction and compare the same cases with the same model. Keep a reproducible
gain only if fresh runs of both versions on `holdout` (replace `practice` above) show no
regressions. Retire exposed holdout cases before tuning again.

## ViteHub version

`package.json` pins a `pkg.pr.new` build of ViteHub main for `vite-hub` and every `@vite-hub/*`
package that the app imports. To upgrade, pick a ViteHub commit whose `ci` and `Continuous Releases`
checks passed. `Continuous Releases` is the check that publishes the build to `pkg.pr.new`. Both
lines must print `success`:

```sh
for check in ci "Continuous Releases"; do
  gh api -X GET repos/vite-hub/vitehub/commits/<sha>/check-runs -f check_name="$check" --jq '.check_runs[].conclusion'
done
```

Prefer a commit on main. Each merge cancels the `ci` run of the main commit before it, so the commit
with your fix often has no finished run. Then pin the head of the pull request that carries the fix,
after merging main into it. That build includes code that hasn't merged, so name the pull request in
yours and move to a main commit once one passes both checks.

Replace the SHA in `package.json` and run `pnpm update vite-hub "@vite-hub/*"`. The build stops when
two ViteHub packages come from different commits.

Fix ViteHub bugs in ViteHub and upgrade to the commit that has the fix. Don't patch the installed
packages here.

## Add a repository to a systemd deployment

Adding a repository allows the App to push and merge. Check the App installation, the CI workflow
and all open PRs first. A trusted author's draft can become ready automatically.

Run `node scripts/add-repositories.ts org/project < repositories.conf` to print the proposed
`BABYSITTER_REPOS` line. The command leaves the file and service untouched. Under the deployment
lock, read the current file again and replace only that assignment. Keep the other settings.
Drain before restarting and verify a pass on the new repository. Cross-repository writes still
require separate authorization.
