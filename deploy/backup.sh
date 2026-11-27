#!/usr/bin/env bash
# Consistent SQLite backup with an integrity check; keeps 14 copies. Installed as
# /usr/local/sbin/wardpay-backup and run daily by wardpay-backup.timer (and before each release).
set -euo pipefail
DB=/var/lib/wardpay/wardpay.sqlite
OUT=/var/lib/wardpay/backups
[[ -f "$DB" ]] || { echo "no database at $DB"; exit 0; }
file="$OUT/wardpay-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
sqlite3 "$DB" ".backup '$file'"
if [[ "$(sqlite3 "$file" 'PRAGMA integrity_check;')" != "ok" ]]; then
  echo "backup failed its integrity check: $file" >&2
  exit 1
fi
chown wardpay:wardpay "$file" 2>/dev/null || true
chmod 0600 "$file"
ls -1t "$OUT"/wardpay-*.sqlite | tail -n +15 | xargs -r rm -f --
echo "backup ok: $file"
