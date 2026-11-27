#!/usr/bin/env bash
# Prints PASS or FAIL for each deployment check. Never prints a secret. Run as root:
#   bash deploy/verify.sh <public-hostname>
set -uo pipefail
HOST="${1:-}"
[[ -n "$HOST" ]] || { echo "usage: bash deploy/verify.sh <public-hostname>" >&2; exit 1; }
fails=0
check() { if eval "$2" >/dev/null 2>&1; then echo "PASS  $1"; else echo "FAIL  $1"; fails=$((fails + 1)); fi; }

check "service wardpay is running" "systemctl is-active --quiet wardpay"
check "service runs as user wardpay" "[[ \$(ps -o user= -p \$(systemctl show -p MainPID --value wardpay)) == wardpay ]]"
check "env file is root:wardpay 640" "[[ \$(stat -c '%U:%G %a' /etc/wardpay/wardpay.env) == 'root:wardpay 640' ]]"
check "no .env or keys inside the release" "! find /opt/wardpay/current/ -name '.env' -o -name '*.pem' | grep -q ."
check "app listens on localhost only" "ss -ltn | grep -q '127.0.0.1:3000' && ! ss -ltn | grep -qE '(0.0.0.0|\\*|\\[::\\]):3000'"
check "health answers locally" "curl -fsS http://127.0.0.1:3000/api/config"
check "landing page over HTTPS" "curl -fsS -o /dev/null https://$HOST/"
check "HTTP redirects to HTTPS" "[[ \$(curl -s -o /dev/null -w '%{http_code}' http://$HOST/) =~ ^30[178]$ ]]"
check "HSTS header" "curl -sI https://$HOST/ | grep -qi strict-transport-security"
check "no X-Powered-By header" "! curl -sI https://$HOST/ | grep -qi x-powered-by"
check "database exists" "[[ -f /var/lib/wardpay/wardpay.sqlite ]]"
check "backup timer is active" "systemctl is-active --quiet wardpay-backup.timer"
check "registry address is set" "grep -qE '^REGISTRY_ADDRESS=0x[0-9a-fA-F]{40}' /etc/wardpay/wardpay.env"
mode=$(grep -E '^HSP_MODE=' /etc/wardpay/wardpay.env | cut -d= -f2)
echo "INFO  HSP_MODE=$mode"
if [[ "$mode" == "live" ]]; then
  check "HSP answers this server (allowlisted)" \
    "curl -s -o /dev/null -w '%{http_code}' -X POST https://mcp-qa.hashkeymerchant.com/ -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{},\"clientInfo\":{\"name\":\"verify\",\"version\":\"1\"}}}' | grep -q '^200$'"
fi
echo
[[ $fails -eq 0 ]] && echo "All checks passed." || echo "$fails check(s) failed."
exit $fails
