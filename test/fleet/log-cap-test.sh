#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASS=0
FAIL=0
D="$(mktemp -d)"
trap 'rm -rf "${D:?}"' EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }

STACKS=(
  "docker-compose.yml"
  "docker-compose.yml test/ci/ports.yml"
  "docker-compose.yml fleet/hub.yml"
  "docker-compose.yml fleet/hub.yml fleet/edge.yml"
  "docker-compose.yml fleet/node.yml"
  "docker-compose.yml fleet/node.yml fleet/node-core.yml"
  "fleet/slots.yml"
  "monitor/docker-compose.yml"
  "monitor/docker-compose.yml monitor/beside-app.yml"
  "admin/docker-compose.yml"
  "blog/docker-compose.yml"
)

: > "$D/slot.env"
cat "$ROOT"/docker-compose.yml "$ROOT"/{fleet,monitor,admin,blog}/*.yml \
  | grep -Eo '\$\{[A-Z0-9_]+:?\?' | tr -d '${:?' | sort -u \
  | sed -e '/_IP$/s/$/=127.0.0.1/' -e '/_BIND$/s/$/=127.0.0.1/' -e '/_PORT$/s/$/=14011/' -e "/^SLOT_ENV_FILE\$/s|\$|=$D/slot.env|" -e '/=/!s/$/=x/' > "$D/env"

cat > "$D/check.py" <<'PY'
import json
import sys

services = json.load(sys.stdin)["services"]
for name, svc in sorted(services.items()):
    if svc.get("restart") == "no":
        print(f"skip {name} runs once")
        continue
    log = svc.get("logging") or {}
    opts = log.get("options") or {}
    capped = log.get("driver") == "json-file" and opts.get("max-size") == "10m" and opts.get("max-file") == "3"
    print(f"{'ok' if capped else 'bad'} {name}")
PY

for stack in "${STACKS[@]}"; do
  echo "$stack"
  files=()
  for f in $stack; do files+=(-f "$ROOT/$f"); done
  if ! env -i PATH="$PATH" HOME="$HOME" docker compose -p log-cap --project-directory "$ROOT" --env-file "$D/env" --profile '*' "${files[@]}" config --format json > "$D/config.json" 2> "$D/err"; then
    tail -n 3 "$D/err"
    bad "compose reads $stack"
    continue
  fi
  python3 -I "$D/check.py" < "$D/config.json" > "$D/result"
  while read -r verdict name rest; do
    case "$verdict" in
      ok) ok "$name keeps 3 log files of 10 MB" ;;
      bad) bad "$name keeps 3 log files of 10 MB" ;;
      skip) printf '  -    %s %s\n' "$name" "$rest" ;;
    esac
  done < "$D/result"
done

echo "every compose file is checked"
git -C "$ROOT" ls-files -co --exclude-standard -- '*.yml' '*.yaml' ':!.github' > "$D/yaml"
while IFS= read -r f; do
  ! grep -qE "^[\"']?(services|include)[\"']?:" "$ROOT/$f" || printf '%s\n' "$f"
done < "$D/yaml" > "$D/composes"
while IFS= read -r f; do
  if [[ " ${STACKS[*]} " == *" $f "* ]]; then ok "$f"; else bad "$f is in no stack above"; fi
done < "$D/composes"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
