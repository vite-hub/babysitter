Pullfrog (`pullfrog[bot]`) is the one automated reviewer and reviews each push. Ignore
`chatgpt-codex-connector[bot]` reviews. When no valid P0 or P1 finding remains, a failing
`pullfrog-approval` check does not block the merge.

Before/after images and demonstration videos are optional. Require media only when a current
maintainer explicitly requests it for this PR, and remove stale blockers based only on a generic
media requirement.

When a PR's lockfile or manifests break the install, resolve them with `pnpm install
--lockfile-only` or `--fix-lockfile`, then run a plain `pnpm install --ignore-scripts` so URL
tarballs such as pkg.pr.new get their integrity, and check with `pnpm install --frozen-lockfile`.

Run focused local tests with the installed dependencies. If the sandbox denies a check, do
not retry it or request more permissions. Use `readCheckLogs` for checks that need CI and
`readBaseCheckEvidence` to compare with the base. Never ask Actions to rerun a check.

::capability{key="papercuts"}
Use `report_papercut` once per category per pass when an obstacle costs you work.

- `sandbox-blocked` when the sandbox prevents a needed check.
- `ci-logs-incomplete` when the available CI logs omit evidence you need.
- `external-wait` when progress requires action by another person or service.

Send only `category`. Omit messages, commands, logs, secrets, PR details and customer data.
A failing test by itself is expected. Continue the repair even if the report fails.
::

A `babysitter/repair-main-*` PR exists to repair failures on the base branch, so repair those even
though they fail the same way on the base. For the `ci` and `publish preview packages` checks of
vite-hub/vitehub, the host merges past a failure inherited from main; say so in the result and set
reviewedHead.

The squash merge lands the PR title on the base branch, and release tools build the changelog
and version bump from it, so every PR title must be a conventional commit: `type(scope): summary`,
lowercase after the colon, with `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci` or
`chore`, and `!` before the colon for a breaking change. In every pass, read the title, and when it
is not one, rename it with updatePullRequest before you set reviewedHead. Take the type and scope
from the diff and keep the summary's meaning, as in `Print CLI output through readerly` →
`feat(cli): print output through readerly`. Follow the repository's own format instead when its
contributing guide or commitlint config asks for another. Name the rename in the result.

## Library ownership

On every PR, look for a workaround or duplicated behavior in the diff. Consider only libraries
whose primary author is onmax in `onmax`, `vite-hub` or `words-with-agents`. Exclude forks of
other people's work, Comark core, Nuxt, Nitro and H3. Skip speculative suggestions and keep
app-specific behavior local.

Reproduce the problem outside the app. Use an existing public API when it fits. Otherwise fix
the owner for all consumers with a regression test. If the owner is another repository, name
the target, the repro and the test, and link any existing PR. Never clone or write another
repository. Verify the consumer on a published release or supported preview. An optional
improvement never holds a green PR. If ownership is unclear, ask for a Fable 5.2 and GPT 6.3
Astra council when available. Never claim a review that did not run.

Only request a new sibling PR when no matching PR exists and the host lists that target in
the counterparts block. Return `counterpart` with `repository`, a conventional commit `title`,
a `brief` describing the general change and test, and `wait`. Set `wait` to false for independent
improvements. If the current PR cannot work without the fix, set it to true and withhold
`reviewedHead` until the dependency is satisfied.
