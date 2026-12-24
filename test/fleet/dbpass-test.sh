#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
D="$(mktemp -d)"
PASS=0
FAIL=0

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }

trap 'rm -rf "$D"' EXIT

for f in say note die env_file_value set_env_key ensure_db_password; do
  awk -v f="$f" '$0 ~ "^" f "\\(\\) *\\{" { on = 1; print; if ($0 ~ /}$/) exit; next } on { print } on && /^}/ { exit }' "$ROOT/scripts/deploy.sh"
done > "$D/fns.sh"

# shellcheck disable=SC2034,SC1091
run() { (cd "$D" && ENV_FILE=.env && . "$D/fns.sh" && ensure_db_password) >/dev/null 2>&1; }
pw() { sed -n 's/^POSTGRES_PASSWORD=//p' "$D/.env"; }

echo "a fresh machine"
printf 'PUBLIC_IP=127.0.0.1\nPOSTGRES_PASSWORD=\n' > "$D/.env"
run
is "a database password is made on first boot" "$([[ $(pw) =~ ^[0-9a-f]{48}$ ]] && echo yes)" yes
before="$(pw)"
run
is "an existing password is kept" "$(pw)" "$before"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
