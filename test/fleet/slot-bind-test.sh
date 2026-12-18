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

mkdir -p "$D/bin"
cat > "$D/bin/docker" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  ps) echo abc123 ;;
  inspect)
    case "$3" in
      '{{.Config.Image}}') echo ghcr.io/owner/nodentity-api:v12 ;;
      *Networks*) echo nodentity_default ;;
      *Config.Env*) printf 'DATABASE_URL=postgres://nodentity:pw@database:5432/nodentity\nREDIS_URL=redis://redis:6379/0\nBOARD_ANON_KEY=x\nBOARD_POSTER_KEY=y\n' ;;
    esac ;;
  compose) printf '%s\n' "$SLOT_BIND" > "$FAKE_OUT" ;;
esac
SH
cat > "$D/bin/ip" <<'SH'
#!/usr/bin/env bash
n="$(cat "$FAKE_IP_STATE" 2>/dev/null || echo 0)"
n=$((n + 1))
echo "$n" > "$FAKE_IP_STATE"
case "$*" in
  *"link show type wireguard"*)
    [ "$FAKE_WG_LINK" = 1 ] && echo "7: wg0: <POINTOPOINT,NOARP,UP,LOWER_UP> mtu 1420"
    exit 0 ;;
esac
if [ "$n" -le "$FAKE_IP_MISSES" ]; then
  echo "    inet 127.0.0.1/8 scope host lo"
  exit 0
fi
echo "    inet 127.0.0.1/8 scope host lo"
[ "$FAKE_HAS_ADDR" = 1 ] && echo "    inet 10.66.7.2/32 scope global wg0"
for i in $(seq 1 3000); do echo "    inet 192.168.$((i % 250)).1/24 scope global br$i"; done
exit 0
SH
printf '#!/bin/sh\nexit 0\n' > "$D/bin/sleep"
chmod +x "$D/bin/docker" "$D/bin/ip" "$D/bin/sleep"

up() {
  rm -f "$D/out" "$D/ipstate"
  (cd "$ROOT" && env -u SLOT_BIND PATH="$D/bin:$PATH" FAKE_OUT="$D/out" FAKE_IP_STATE="$D/ipstate" \
    FAKE_HAS_ADDR="$1" FAKE_IP_MISSES="$2" FAKE_WG_LINK="$3" SLOT_ENV_DIR="$D/env" \
    ./scripts/slot-up.sh alpha v12) >/dev/null 2>"$D/err"
}
bound() { cat "$D/out" 2>/dev/null || { cat "$D/err" >&2; echo none; }; }

echo "the wireguard address is there"
up 1 0 1 && st=0 || st=$?
is "binds the wireguard address" "$st $(bound)" "0 10.66.7.2"
for i in 1 2 3 4 5 6 7 8 9 10; do
  up 1 0 1 || true
  [ "$(bound)" = 10.66.7.2 ] || { bad "a long ip listing still binds the wireguard address (try $i got $(bound))"; break; }
  [ "$i" -lt 10 ] || ok "a long ip listing still binds the wireguard address"
done

echo "the check misses a few times"
up 1 3 1 && st=0 || st=$?
is "retries and binds the wireguard address" "$st $(bound)" "0 10.66.7.2"

echo "wireguard is set up but the address never shows"
up 0 0 1 && st=0 || st=$?
is "fails instead of binding localhost" "$([ "$st" -ne 0 ] && echo failed) $(bound)" "failed none"

echo "no wireguard on this machine"
up 0 0 0 && st=0 || st=$?
is "binds localhost" "$st $(bound)" "0 127.0.0.1"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
