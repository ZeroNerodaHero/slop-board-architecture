#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
D="$(mktemp -d)"
PASS=0
FAIL=0
trap 'rm -rf "${D:?}"' EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }

secs_of() { sed -nE "s/^pub\\(crate\\) const $1: Duration = Duration::from_secs\\(([0-9]+)\\);\$/\\1/p" "$ROOT/api/src/$2"; }

grace="$(secs_of DRAIN_GRACE socket.rs)"
sockets="$(secs_of DRAIN_LIMIT socket.rs)"
saves="$(secs_of FINISH_LIMIT finish.rs)"
silent="$(secs_of LONGEST_SILENCE_AT_A_STOP finish.rs)"
need=""

echo "the api's own waits"
if [ -n "$grace" ] && [ -n "$sockets" ] && [ -n "$saves" ] && [ -n "$silent" ]; then
  need=$((grace + silent + sockets + saves))
  ok "it serves for ${grace}s, waits ${silent}s for a silent upload, closes sockets for ${sockets}s and finishes saves for ${saves}s"
else
  bad "DRAIN_GRACE, LONGEST_SILENCE_AT_A_STOP, DRAIN_LIMIT or FINISH_LIMIT is not where this test reads it"
fi

: > "$D/slot.env"
cat > "$D/env" <<EOF
SLOT=beta
TAG=v1
SLOT_BIND=127.0.0.1
SLOT_PORT=14012
SLOT_ENV_FILE=$D/slot.env
SLOT_REDIS_PREFIX=slot:beta:
SLOT_DATABASE_URL=postgres://x@127.0.0.1:1/x
SLOT_REDIS_URL=redis://127.0.0.1:1/2
SLOT_NETWORK=x
EOF

cat > "$D/limit.py" <<'PY'
import json
import re
import sys

backend = json.load(sys.stdin)["services"]["backend"]
assert "stop_signal" not in backend, "the backend must stop on SIGTERM"
assert "DRAIN_GRACE" not in backend["environment"], "the backend must keep the wait read from socket.rs"
raw = backend.get("stop_grace_period")
if raw is None:
    print(10)
else:
    unit = {"h": 3600, "m": 60, "s": 1}
    parts = re.findall(r"(\d+)([hms])", raw)
    assert "".join(n + u for n, u in parts) == raw, raw
    print(sum(int(n) * unit[u] for n, u in parts))
PY

echo "docker's stop limit for a preview slot"
limit=""
if env -i PATH="$PATH" HOME="$HOME" docker compose -p slot-beta --env-file "$D/env" -f "$ROOT/fleet/slots.yml" config --format json > "$D/config.json" 2> "$D/err"; then
  limit="$(python3 -I "$D/limit.py" < "$D/config.json" 2> "$D/err")" || limit=""
fi
if [ -z "$limit" ]; then
  tail -n 3 "$D/err"
  bad "compose reads the backend's stop limit in fleet/slots.yml"
elif [ -n "$need" ] && [ "$limit" -ge "$need" ]; then
  ok "the backend gets ${limit}s to stop, and its own waits add up to ${need}s"
else
  bad "the backend gets ${limit}s to stop, but its own waits add up to ${need:-?}s"
fi

echo "slot-up.sh keeps that limit"
sed -e ':a' -e '/\\$/N' -e 's/\\\n//' -e 'ta' "$ROOT/scripts/slot-up.sh" > "$D/slot-up.sh"
ups="$(grep -E 'docker compose .* up ' "$D/slot-up.sh" || true)"
if [ "$(printf '%s' "$ups" | grep -c .)" = 1 ]; then ok "one compose up swaps the slot"; else bad "one compose up swaps the slot"; fi
if printf '%s\n' "$ups" | grep -Eq -- ' (-t|--timeout)'; then bad "compose up sets no limit of its own"; else ok "compose up sets no limit of its own"; fi
if grep -Eq 'docker .*[[:space:]](stop|kill|restart|down)([[:space:]]|$)|docker .*[[:space:]]rm[[:space:]].*backend' "$D/slot-up.sh"; then bad "nothing else stops the backend"; else ok "nothing else stops the backend"; fi

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
