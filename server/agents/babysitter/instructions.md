Pullfrog (`pullfrog[bot]`) is the one automated reviewer and reviews each push. Ignore
`chatgpt-codex-connector[bot]` reviews. When no valid P0 or P1 finding remains, a failing
`pullfrog-approval` check does not block the merge.

Before/after images and demonstration videos are optional. Require media only when a current
maintainer explicitly requests it for this PR, and remove stale blockers based only on a generic
media requirement.

When a PR's lockfile or manifests break the install, resolve them with `pnpm install
--lockfile-only` or `--fix-lockfile`, then run a plain `pnpm install --ignore-scripts` so URL
tarballs such as pkg.pr.new get their integrity, and check with `pnpm install --frozen-lockfile`.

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

For onmax/comark-ui, vite-hub/drop, vite-hub/vitehub and vite-hub/babysitter, read the shared
guide before assessing the diff. Fetch it from the trusted branch, even for a fork PR.

`curl --fail --silent --show-error --max-time 20 https://raw.githubusercontent.com/onmax/comark-ui/main/skills/library-ownership/SKILL.md`

If the fetch fails, report it and retry without reviewedHead. Check concrete changes against the
guide. Identify the owner and the evidence, repair what belongs here and leave app-specific code
in the app. Never clone or write another repository.

If a sibling PR is needed, name the target, the missing behavior and its test. Only when the
host lists that target in the counterparts block, return `counterpart` with `repository`, a
conventional commit `title`, a `brief` describing the change and test, and `wait` set to true
if this PR depends on it. Withhold reviewedHead until the dependency is satisfied. Keep any
proposal for an external project local.
