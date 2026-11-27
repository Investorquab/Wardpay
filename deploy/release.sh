#!/usr/bin/env bash
# Build and switch to a new release from a `git archive` tarball, rolling back automatically if
# the new release does not answer. Run as root:
#   bash deploy/release.sh /root/wardpay.tar.gz
# Make the tarball on your own computer from a commit (only committed code travels):
#   git archive --format=tar.gz -o wardpay.tar.gz main
set -euo pipefail

TARBALL="${1:-}"
[[ -f "$TARBALL" ]] || { echo "usage: bash deploy/release.sh <wardpay.tar.gz>" >&2; exit 1; }
[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }

APP_USER=wardpay
BASE=/opt/wardpay
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NEW="$BASE/releases/$STAMP"
PREV="$(readlink -f "$BASE/current" 2>/dev/null || true)"

echo "== backup before release"
/usr/local/sbin/wardpay-backup || echo "(no database yet, nothing to back up)"

echo "== unpack to $NEW"
install -d -m 0755 -o "$APP_USER" -g "$APP_USER" "$NEW"
tar -xzf "$TARBALL" -C "$NEW"
if find "$NEW" -name '.env' -o -name '*.pem' -o -name '*.sqlite' | grep -q .; then
  echo "refusing: the tarball contains a .env, key or database file" >&2
  rm -rf -- "$NEW"
  exit 1
fi
chown -R "$APP_USER:$APP_USER" "$NEW"

echo "== build (as $APP_USER)"
runuser -u "$APP_USER" -- bash -c "
  set -euo pipefail
  cd '$NEW'
  export COREPACK_HOME='$BASE/.corepack' HOME='$BASE' CI=1 NEXT_TELEMETRY_DISABLED=1
  corepack pnpm install --frozen-lockfile
  corepack pnpm -F @wardpay/core -F @wardpay/hsp build
  corepack pnpm -F @wardpay/web build
  cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static
"

switch_to() {
  ln -sfn "$1" "$BASE/current.new"
  mv -T "$BASE/current.new" "$BASE/current"
  systemctl restart wardpay
}

healthy() {
  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null http://127.0.0.1:3000/api/config; then return 0; fi
    sleep 1
  done
  return 1
}

echo "== switch and check"
systemctl enable wardpay >/dev/null 2>&1 || true
switch_to "$NEW"
if healthy; then
  echo "release $STAMP is live"
else
  echo "release $STAMP did not answer; rolling back" >&2
  journalctl -u wardpay -n 30 --no-pager >&2 || true
  if [[ -n "$PREV" && -d "$PREV" ]]; then
    switch_to "$PREV"
    healthy && echo "rolled back to $(basename "$PREV")" >&2
  fi
  exit 1
fi

echo "== keep the last 4 releases"
ls -1dt "$BASE"/releases/*/ | tail -n +5 | xargs -r rm -rf --
