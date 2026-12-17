#!/usr/bin/env bash
# Builds the committed HEAD, stages it as a release, drains the running service and restarts onto it.
# Usage: scripts/deploy.sh   (run from a clean, committed checkout of origin/main; needs sudo)
set -euo pipefail
unit=babysitter-vitehub.service
dropin=/etc/systemd/system/$unit.d/release.conf
port=$(systemctl show "$unit" -p Environment | grep -oP 'PORT=\K\d+')
# ViteHub serves the host routes under /_vitehub since vitehub#4923; a release built before it answers under /api/_vitehub.
host() { curl -fs -m 5 "localhost:$port/_vitehub/host/$1" || curl -fs -m 5 "localhost:$port/api/_vitehub/host/$1"; }
cd "$(dirname "$0")/.."
[ -z "$(git status --porcelain -- pnpm-lock.yaml server package.json vite.config.ts)" ] || { echo "commit first: the build bakes in the git SHA" >&2; exit 1; }
sha=$(git rev-parse HEAD)
# Build here: fj does not copy .output/server/node_modules back from another machine, and the release needs libsql from it.
FLEETJOBS_LOCAL=1 fj env CI=1 GIT_SHA="$sha" BABYSITTER_PUBLIC_URL=https://babysitter.vitehub.dev pnpm build
grep -rq "$sha" .output/server || { echo "build does not contain $sha" >&2; exit 1; }
[ -d .output/server/node_modules/libsql ] || { echo "build has no .output/server/node_modules/libsql" >&2; exit 1; }

previous=$(grep -oE '/home/workspace/babysitter-release-[^/]+' "$dropin" | head -1)
release=/home/workspace/babysitter-release-${sha:0:8}-$(date +%Y%m%d%H%M)
owner=$(sudo stat -c %U:%G "$previous")
sudo install -d -o "${owner%:*}" -g "${owner#*:}" "$release"
sudo cp -a .output "$release/"
sudo chown -R "$owner" "$release"
sudo -u "${owner%:*}" /usr/local/bin/node --check "$release/.output/server/index.mjs"
saved=/tmp/release.conf.$(basename "$previous")
sudo cp "$dropin" "$saved"
sed "s#$previous#$release#g" "$dropin" | sudo tee "$dropin.new" >/dev/null
sudo mv "$dropin.new" "$dropin"
sudo systemctl daemon-reload
echo "staged $release (previous: $previous)"

# Drains the running release, restarts onto the one the drop-in names and waits for health.
cutover() {
  local old_pid
  # SIGUSR2 stops new claims and lets running passes finish; SIGTERM would interrupt them.
  sudo systemctl kill --kill-whom=main --signal=SIGUSR2 "$unit"
  echo "draining since $(date -u +%T)Z"
  until host drain | grep -q '"drained"'; do sleep 10; done
  echo "drained at $(date -u +%T)Z"

  old_pid=$(systemctl show "$unit" -p MainPID --value)
  restarted() { local pid; pid=$(systemctl show "$unit" -p MainPID --value); [ "$pid" != 0 ] && [ "$pid" != "$old_pid" ]; }
  sudo systemctl restart --no-block "$unit"
  for _ in $(seq 60); do restarted && break; sleep 1; done
  # TimeoutStopSec=infinity leaves a blocked main thread hanging forever; nothing runs after a drain.
  restarted || { echo "stop hung after drain; sending SIGKILL" >&2; sudo systemctl kill --kill-whom=main --signal=SIGKILL "$unit"; }
  until host health | grep -q '"status":"ok"'; do sleep 3; done
}

cutover
pid=$(systemctl show "$unit" -p MainPID --value)
sudo grep -q "$release" "/proc/$pid/cmdline" || { echo "running process is not $release" >&2; exit 1; }

# Health answers ok while the webhook route cannot load its database driver, and an unsigned request is
# rejected with 401 before the route needs it. The journal shows it: the route warm-up logs the error
# every 5 seconds and each webhook is logged with its status.
sleep 30
errors=$(sudo journalctl -u "$unit" _PID="$pid" -o cat --no-pager | grep -E 'ERR_MODULE_NOT_FOUND|"status_code":5[0-9]{2}' || true)
if [ -n "$errors" ]; then
  echo "$release cannot serve: $(grep -c '' <<<"$errors") error lines in its first 30 seconds, the first:" >&2
  head -1 <<<"$errors" | cut -c1-400 >&2
  echo "rolling back to $previous" >&2
  sudo cp "$saved" "$dropin"
  sudo systemctl daemon-reload
  cutover
  echo "ROLLED BACK: ${sha:0:8} is not live, $previous is running again" >&2
  exit 1
fi
echo "live ${sha:0:8} at $(date -u +%T)Z"
