#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASS=0
FAIL=0
D="$(mktemp -d)"
trap 'rm -rf "${D:?}"' EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }
has() { if printf '%s' "$2" | grep -qF -- "$3"; then ok "$1"; else bad "$1 (no '$3')"; fi; }
lacks() { if printf '%s' "$2" | grep -qF -- "$3"; then bad "$1 (found '$3')"; else ok "$1"; fi; }

mkdir -p "$D/bin" "$D/repo/frontend/edge-cache" "$D/state"
sed '$d' "$ROOT/scripts/deploy.sh" > "$D/fns.sh"
grep -q '^main() {' "$D/fns.sh" || { echo "deploy.sh has no main()"; exit 1; }
cp "$ROOT/frontend/edge-cache/default.conf" "$D/repo/frontend/edge-cache/default.conf"
printf 'COMPOSE_FILE=docker-compose.yml:fleet/hub.yml:fleet/edge.yml\n' > "$D/repo/.env"

cat > "$D/bin/docker" <<'SH'
#!/usr/bin/env bash
S="${FAKE_STATE:?}"
printf '%s\n' "$*" >> "$FAKE_LOG"
case " $* " in
  " info "*) exit 0 ;;
  " inspect "*) cat "$S/status" 2>/dev/null || echo "running healthy 0 0"; exit 0 ;;
  *" compose exec -T cache cat "*) cat "$S/mounted"; exit 0 ;;
  *" nginx -t "*) [ ! -e "$S/broken" ] || { echo "nginx: [emerg] unknown directive" >&2; exit 1; }; exit 0 ;;
esac
exit 0
SH
chmod +x "$D/bin/docker"

run() {
  (
    cd "$D/repo"
    export PATH="$D/bin:$PATH" FAKE_STATE="$D/state" FAKE_LOG="$D/log"
    set +eu
    . "$D/fns.sh"
    set -euo pipefail
    ENV_FILE=.env DOCKER=(docker)
    "$@"
  )
}

reset() {
  find "${D:?}/state" -type f -delete
  : > "$D/log"
}

echo "== a change to the edge cache config is its own target"
(
  cd "$D/repo"
  git init -q
  git -c user.name=t -c user.email=t@t commit -q --allow-empty -m one
  printf 'x\n' >> frontend/edge-cache/default.conf
  git add -A
  git -c user.name=t -c user.email=t@t commit -q -m two
)
is_eq "frontend/edge-cache/default.conf maps to cache" "$(run changed_services HEAD~1 HEAD)" cache
cp "$ROOT/frontend/edge-cache/default.conf" "$D/repo/frontend/edge-cache/default.conf"
is_eq "the edge waits on the cache container after it" "$(run eval 'TARGETS=(cache); swapped_containers' | xargs)" cache

echo "== the same config mounted: test, then reload in place"
reset
cp "$D/repo/frontend/edge-cache/default.conf" "$D/state/mounted"
out="$(run sync_cache 2>&1)" || bad "sync_cache ended well ($out)"
log="$(cat "$D/log")"
has "nginx -t runs in the running container" "$log" "compose exec -T cache nginx -t"
has "then nginx -s reload" "$log" "compose exec -T cache nginx -s reload"
lacks "no recreate" "$log" "force-recreate"

echo "== a config nginx rejects is not loaded"
reset
cp "$D/repo/frontend/edge-cache/default.conf" "$D/state/mounted"
touch "$D/state/broken"
out="$(run sync_cache 2>&1)" && bad "sync_cache refused a broken config" || ok "sync_cache refused a broken config"
has "and says nginx rejected it" "$out" "nginx rejected"
lacks "no reload" "$(cat "$D/log")" "nginx -s reload"
lacks "no recreate" "$(cat "$D/log")" "force-recreate"

echo "== an older mount (the first move to the directory mount): test, then recreate"
reset
printf 'old\n' > "$D/state/mounted"
out="$(run sync_cache 2>&1)" || bad "sync_cache ended well ($out)"
log="$(cat "$D/log")"
has "nginx -t in a one-off container with the new mount" "$log" "compose run --rm --no-deps -T cache nginx -t"
has "then the cache is recreated" "$log" "compose up -d --no-deps --force-recreate cache"
lacks "no reload of the old config" "$log" "nginx -s reload"

echo "== redeploy on the edge syncs the cache, not caddy's recreate"
reset
cp "$D/repo/frontend/edge-cache/default.conf" "$D/state/mounted"
out="$(run eval 'TARGETS=(cache); up_voice() { :; }; redeploy_targets' 2>&1)" || bad "redeploy ended well ($out)"
log="$(cat "$D/log")"
has "the cache reloads" "$log" "nginx -s reload"
lacks "caddy is left alone" "$log" "caddy reload"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
