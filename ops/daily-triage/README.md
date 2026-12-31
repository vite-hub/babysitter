# Daily triage of issues and outside PRs

Every day at 08:00, [`daily-triage.mjs`](daily-triage.mjs) looks at the repositories the Babysitter watches and starts
one T3 thread on Slimbook for each new issue and each PR from someone without write access. The thread asks the
council what to do:

- **An outside PR it accepts:** the thread pushes a fix to the contributor's branch or resolves its conflicts when
  needed, then approves that exact commit as `onmax`. The Babysitter squash-merges it once its checks pass.
- **An issue it accepts:** the thread opens a PR. The Babysitter reviews and merges it like any other PR by Maxi.
- **Anything else:** the thread posts nothing on GitHub and leaves Maxi one decision in his Inbox.

The Babysitter reacts to the approval, not to the push. To land an outside PR by hand, push your fix and then approve
the PR on GitHub. Merging it yourself is not needed.

## Limits

- A run starts at most three threads, PRs before issues and the oldest first. The rest wait for the next day.
  An issue that waits past the age limit below gets no thread.
- Issues opened more than 14 days ago, PRs without activity for 14 days, drafts, bots, and anything labelled
  `babysitter:skip` start nothing. Neither does an issue that already has a PR.
- When a PR has new commits or changes target branch, the same thread reviews it again.
  Daily approvals record the target branch. The merge gate ignores them after a change of target.
- `approve` refuses a PR that moved past the reviewed commit, that a maintainer requested changes on, or that changes
  CI, a manifest, a lockfile, a dependency patch, install configuration or agent instructions. Maxi decides those.
- Threads run with Maxi's own access, so these limits guide the agent and do not contain it. The thread reviews
  outside changes statically from the default branch and leaves execution to hosted CI.

State lives in `~/.local/state/daily-triage/state.json`: per item its thread, and for a PR the last head and target branch sent there.

## Install

```sh
mkdir -p ~/.config/systemd/user
ln -sf ~/vitehub/babysitter/ops/daily-triage/daily-triage.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now daily-triage.timer
journalctl --user -u daily-triage.service -f
```

The service runs the script from the `~/vitehub/babysitter` checkout, so pull `main` there after a change.

`node ops/daily-triage/daily-triage.mjs --dry-run` prints the threads it would start and their prompts. The approval command rejects `--dry-run`.
