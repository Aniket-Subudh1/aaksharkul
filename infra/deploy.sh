#!/usr/bin/env bash
# M19b (EDG-08): installed as /usr/local/bin/aaksharkul-deploy and run every minute by aaksharkul-deploy.timer. Deploys
# the newest commit on GitHub main: builds it in a release of its own while the running one serves, syncs the database
# indexes, switches `current` to it, then restarts the worker and the two web processes one at a time, each waited for,
# so Caddy always has one to send pages to. If a web process is not healthy within a minute the previous release comes
# back. Last, the edge is cleared of what keeps its name from build to build. Two releases are kept. The live server has
# the worker alone, for videos (M22): there nothing is built, and the database and the edge are the main server's.
set -euo pipefail
exec 9>/run/aaksharkul-deploy.lock
flock -n 9 || exit 0
base=/opt/aaksharkul
repo=$base/repo
cache=/var/cache/aaksharkul
settings=/etc/aaksharkul/app.env
webs=(3100 3101)
[ -f /etc/systemd/system/aaksharkul-worker.service.d/video.conf ] && webs=()
as_lms() { runuser -u lms -- env npm_config_cache="$cache/npm" XDG_CACHE_HOME="$cache" "$@"; }
with_settings() { as_lms bash -c "set -a; . $settings; exec $*"; }
[ -d "$repo" ] || as_lms git clone -q --bare https://github.com/Aniket-Subudh1/aaksharkul.git "$repo"
as_lms git -C "$repo" fetch -q origin +refs/heads/main:refs/heads/main
sha=$(as_lms git -C "$repo" rev-parse main | cut -c1-7)
running=$(basename "$(readlink -f "$base/current" 2>/dev/null || echo none)")
[ "$sha" = "$running" ] && exit 0
[ "$sha" = "$(cat "$base/failed" 2>/dev/null)" ] && exit 0
healthy() {
  for _ in $(seq 30); do
    curl -fs -m 2 -o /dev/null "http://127.0.0.1:$1/api/health" && return 0
    sleep 2
  done
  return 1
}
restart() {
  systemctl restart aaksharkul-worker
  for port in "${webs[@]}"; do
    systemctl restart "aaksharkul-web@$port"
    healthy "$port" || return 1
  done
  sleep 5
  systemctl -q is-active aaksharkul-worker
}
fail() {
  echo "$sha" >"$base/failed"
  echo "deploy of $sha failed: $1; still running $running" >&2
  exit 1
}
echo "deploying $sha (running $running)"
release=$base/releases/$sha
rm -rf "$release"
as_lms mkdir -p "$release"
as_lms git -C "$repo" archive "$sha" | as_lms tar -x -C "$release"
cd "$release"
as_lms env MONGOMS_DISABLE_POSTINSTALL=1 npm ci --no-audit --no-fund --loglevel=error || fail "npm ci"
if [ ${#webs[@]} -gt 0 ]; then
  # The one host of static files is written into the pages when they are built; nothing else of the settings is read.
  asset_url=$(sed -n 's/^NEXT_PUBLIC_ASSET_URL=//p' "$settings")
  as_lms env NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=3072 ${asset_url:+NEXT_PUBLIC_ASSET_URL="$asset_url"} \
    npm run build || fail "build"
  as_lms cp -r .next/static .next/standalone/.next/
  as_lms cp -r public .next/standalone/
  with_settings node_modules/.bin/tsx --conditions=react-server scripts/sync-indexes.ts >/dev/null || fail "index sync"
fi
ln -sfn "$release" "$base/current"
if ! restart; then
  { [ -d "$base/releases/$running" ] && ln -sfn "$base/releases/$running" "$base/current" && restart; } ||
    echo "the previous release did not come back either" >&2
  fail "health check"
fi
rm -f "$base/failed"
if [ ${#webs[@]} -gt 0 ]; then
  with_settings node_modules/.bin/tsx --conditions=react-server scripts/clear-edge.ts || echo "deployed $sha, but the edge was not cleared" >&2
fi
echo "deployed $sha"
ls -1dt "$base"/releases/* | tail -n +3 | xargs -r rm -rf
