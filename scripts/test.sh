#!/usr/bin/env bash
set -euo pipefail

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

say()  { printf '\n==> %s\n' "$*"; }
die()  { printf '\nERROR: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

BASE=""
ONLY=""
for a in "$@"; do
  case "$a" in
    -h|--help) printf 'usage: ./scripts/test.sh [url] [suite...]\n'; exit 0 ;;
    http://*|https://*) BASE="${a%/}" ;;
    [a-z]*) [ -f "test/$a.js" ] || die "no suite '$a' (test/$a.js). see ./scripts/test.sh --help"; ONLY="$ONLY $a " ;;
    *) die "don't know what '$a' is. see ./scripts/test.sh --help" ;;
  esac
done

have node || die "node is not installed. https://nodejs.org"

LOCAL=0
if [ -z "$BASE" ]; then
  LOCAL=1
  ip="$(sed -n 's/^[[:space:]]*PUBLIC_IP=//p' .env 2>/dev/null | tail -n 1 | tr -d "\"' \t\r")"
  [ -n "$ip" ] || die "no .env yet. run ./scripts/deploy.sh first"
  BASE="https://$ip"
  OPS_TOKEN="${OPS_TOKEN:-$(sed -n 's/^[[:space:]]*OPS_TOKEN=//p' .env 2>/dev/null | tail -n 1 | sed 's/[[:space:]]#.*$//' | tr -d "\"' \t\r")}"
fi

say "target: $BASE"
code="$(curl -ks -o /dev/null -w '%{http_code}' --max-time 5 "$BASE/api/health" 2>/dev/null || true)"
case "$code" in
  200) ;;
  000|"")
    if [ "$LOCAL" = 1 ]; then
      [ -z "$(docker compose ps -q frontend api 2>/dev/null)" ] || die "$BASE/api/health does not answer but the stack's containers are up: look before deploying.  docker compose ps; docker compose logs api"
      say "stack is down, starting it"
      ./scripts/deploy.sh --build >/dev/null
    else
      die "$BASE/api/health does not answer"
    fi ;;
  *) die "$BASE/api/health answers $code, not 200: the stack is up but sick. locally:  docker compose ps; docker compose logs api redis database" ;;
esac

MONITOR_IMAGE=""
if [ "$LOCAL" = 1 ]; then
  api_id="$(docker compose ps -q api 2>/dev/null | head -n 1 || true)"
  [ -z "$api_id" ] || MONITOR_IMAGE="$(docker inspect -f '{{.Config.Image}}' "$api_id" 2>/dev/null || true)"
fi

if [ ! -d test/node_modules ]; then
  say "installing playwright (once)"
  (cd test && npm install --no-audit --no-fund >/dev/null)
fi
(cd test && PLAYWRIGHT_SKIP_BROWSER_GC=1 npx playwright install chromium >/dev/null) || die "the test browser could not be downloaded"

failed=0
RAN=""
run() {
  case "$ONLY" in ""|*" $1 "*) ;; *) return 0 ;; esac
  RAN="$RAN $1 "
  say "$1"
  if BASE_URL="$BASE" LOCAL="$LOCAL" OPS_TOKEN="${OPS_TOKEN:-}" MONITOR_IMAGE="${MONITOR_IMAGE:-}" node "test/$1.js"; then :; else failed=$((failed + 1)); fi
}

run auth
run groups
run follows
run dms
run notifications
run errors
run presence
run socials
run rt
run voice
if [ "$LOCAL" = 1 ]; then
  run monitor
elif [ -z "$ONLY" ]; then
  say "monitor touches docker here, so it only runs against the local stack"
fi
for s in $ONLY; do
  case "$RAN" in *" $s "*) continue ;; esac
  if [ "$s" = monitor ]; then say "monitor touches docker here, so it only runs against the local stack"; continue; fi
  run "$s"
done

printf '\n'
if [ "$failed" -eq 0 ]; then
  say "ALL GOOD"
else
  say "$failed suite(s) FAILED"
fi
[ "$failed" -eq 0 ]
