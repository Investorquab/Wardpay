#!/usr/bin/env bash
# One-time server setup for Wardpay on Ubuntu 22.04 / 24.04. Run as root:
#   bash deploy/install.sh <hostname>
# <hostname> is the public name Caddy gets an HTTPS certificate for. Without a domain, use
# <ip-with-dashes>.sslip.io (for 203.0.113.7: 203-0-113-7.sslip.io), which resolves to the IP.
# Safe to run again: every step checks before it changes anything.
set -euo pipefail

HOSTNAME_PUBLIC="${1:-}"
if [[ -z "$HOSTNAME_PUBLIC" ]]; then
  echo "usage: bash deploy/install.sh <public-hostname>" >&2
  exit 1
fi
if [[ $EUID -ne 0 ]]; then
  echo "run as root" >&2
  exit 1
fi
. /etc/os-release
if [[ "${ID:-}" != "ubuntu" ]]; then
  echo "warning: tested for Ubuntu; this is ${PRETTY_NAME:-unknown}" >&2
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
APP_USER=wardpay
BASE=/opt/wardpay
DATA=/var/lib/wardpay
ETC=/etc/wardpay

echo "== packages"
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg git sqlite3 debian-keyring debian-archive-keyring apt-transport-https >/dev/null

if ! command -v node >/dev/null || [[ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]]; then
  echo "== Node.js 22"
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" >/etc/apt/sources.list.d/nodesource.list
  apt-get update -qq && apt-get install -y -qq nodejs >/dev/null
fi
corepack enable >/dev/null 2>&1 || npm install -g corepack >/dev/null

if ! command -v caddy >/dev/null; then
  echo "== Caddy"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' >/etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi

echo "== user and folders"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --home "$BASE" --shell /usr/sbin/nologin "$APP_USER"
install -d -m 0755 -o "$APP_USER" -g "$APP_USER" "$BASE" "$BASE/releases"
install -d -m 0750 -o "$APP_USER" -g "$APP_USER" "$DATA" "$DATA/backups"
install -d -m 0750 -o root -g "$APP_USER" "$ETC"

if [[ ! -f "$ETC/wardpay.env" ]]; then
  echo "== environment file (fill it in: $ETC/wardpay.env)"
  install -m 0640 -o root -g "$APP_USER" "$HERE/wardpay.env.example" "$ETC/wardpay.env"
  sed -i "s|^PUBLIC_URL=.*|PUBLIC_URL=https://$HOSTNAME_PUBLIC|" "$ETC/wardpay.env"
  token="$(openssl rand -hex 32)"
  sed -i "s|^ADMIN_TOKEN=.*|ADMIN_TOKEN=$token|" "$ETC/wardpay.env"
  unset token
fi

echo "== systemd"
install -m 0644 "$HERE/wardpay.service" /etc/systemd/system/wardpay.service
install -m 0644 "$HERE/wardpay-backup.service" /etc/systemd/system/wardpay-backup.service
install -m 0644 "$HERE/wardpay-backup.timer" /etc/systemd/system/wardpay-backup.timer
install -m 0755 "$HERE/backup.sh" /usr/local/sbin/wardpay-backup
systemctl daemon-reload
systemctl enable --now wardpay-backup.timer >/dev/null

echo "== Caddy (HTTPS for $HOSTNAME_PUBLIC)"
sed "s|__HOSTNAME__|$HOSTNAME_PUBLIC|" "$HERE/Caddyfile" >/etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile >/dev/null
systemctl enable caddy >/dev/null
systemctl reload caddy 2>/dev/null || systemctl restart caddy

if command -v ufw >/dev/null; then
  ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
  echo "ufw: allowed SSH, 80, 443 (enable it yourself with 'ufw enable' if it is off)"
fi

echo
echo "Done. Next:"
echo "  1. Edit $ETC/wardpay.env (REGISTRY_ADDRESS, HSP_MERCHANT_NAME, demo keys...)."
echo "  2. Release: bash deploy/release.sh <path-to-wardpay.tar.gz>"
echo "  3. Check:   bash deploy/verify.sh $HOSTNAME_PUBLIC"
