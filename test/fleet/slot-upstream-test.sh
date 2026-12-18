#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASS=0
FAIL=0

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }

caddy="$ROOT/slots/Caddyfile"
compose="$ROOT/fleet/slots.yml"

upstreams() { grep -Eo 'reverse_proxy [^ ]+' "$caddy" | sed 's/^reverse_proxy //; s/:[0-9]*$//' | sed "s/{\$SLOT}/$1/g" | sort -u; }
names() { grep -Eo 'container_name: [^ ]+' "$compose" | sed 's/^container_name: //' | sed "s/\${SLOT:?}/$1/g" | sort -u; }

seen=""
for slot in alpha beta charlie; do
  echo "$slot"
  ups="$(upstreams "$slot")"
  is "$slot has upstreams" "$([ -n "$ups" ] && echo yes)" yes
  for u in $ups; do
    is "$slot upstream $u names its slot" "$([[ "$u" == *"$slot"* ]] && echo yes)" yes
    is "$slot upstream $u is one of its containers" "$(names "$slot" | grep -cx "$u")" 1
    is "$slot upstream $u is not another slot's" "$(printf '%s\n' "$seen" | grep -cx "$u")" 0
  done
  seen="$(printf '%s\n%s' "$seen" "$ups")"
done

echo "the frontend stays off the shared network"
is "frontend joins only its own network" "$(awk '/^  frontend:/{on=1;next} /^  [a-z]/{on=0} on' "$compose" | grep -c 'slotnet')" 0
is "frontend is told its slot" "$(awk '/^  frontend:/{on=1;next} /^  [a-z]/{on=0} on' "$compose" | grep -c 'SLOT: ${SLOT:?}')" 1

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
