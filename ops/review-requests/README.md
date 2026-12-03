# Review requests to T3

When someone asks for Maxi's (`onmax`) review on a PR in `quiverdk`, `vite-hub`, `onmax` or `words-with-agents`,
[`review-requests.mjs`](review-requests.mjs) starts one T3 thread on Slimbook. The thread runs Opus 5.5 in a worktree
at the PR head, reviews the PR with the `sol-loop` skill, reports its findings and draft comments in the thread, and
posts nothing until Maxi answers there. Another request on the same PR, such as a re-request after new commits, goes
to the same thread as a new message.

It is the review-request counterpart of the "Quiver PR feedback for Maxi" T3 webhook task, which quiver-bot
(`quiverdk/agents`, `server/channels/github/feedback-to-t3.ts`) starts when a teammate comments on Maxi's PRs. That
path can't carry review requests: ViteHub's GitHub PR triggers take only comment and review deliveries, and
quiver-bot sees only `quiverdk`. So this polls GitHub with Maxi's `gh` every five minutes from a systemd user timer.

- It only reads GitHub: one search for `user-review-requested:onmax` per run. Team requests and bots' requests
  (quiver-bot asking Maxi to review a PR it opened for him) start nothing.
- Threads start with `t3 thread start` in the T3 project whose checkout has the PR's repository as a remote. With no
  such project it logs a warning and tries again on the next run.
- State lives in `~/.local/state/review-requests/state.json`: per PR, its thread, the last request handled and the
  head. A request older than a day when first seen is recorded without a thread, so the first run starts none for
  stale requests.

## Install

```sh
mkdir -p ~/.config/systemd/user
ln -sf ~/vitehub/babysitter/ops/review-requests/review-requests.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now review-requests.timer
journalctl --user -u review-requests.service -f
```

The service runs the script from the `~/vitehub/babysitter` checkout, so pull `main` there after a change.

## Try it without starting anything

```sh
node ops/review-requests/review-requests.mjs --dry-run
node ops/review-requests/review-requests.mjs --dry-run --pr quiverdk/k8s#282 --state /tmp/review-requests.json
```

`--dry-run` prints the git fetch, the `t3 thread start` command and the prompt, and writes no state. `--pr` handles
one PR even when its request is no longer pending.
