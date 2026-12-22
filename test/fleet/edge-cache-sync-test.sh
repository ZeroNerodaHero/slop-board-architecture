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
  " inspect "*config-hash*) echo h1; exit 0 ;;
  *" compose config --hash cache "*) echo "cache h1"; exit 0 ;;
  " inspect "*) cat "$S/status" 2>/dev/null || echo "running healthy 0 0"; exit 0 ;;
  *" compose exec -T cache cat /run/"*) cat "$S/loaded" 2>/dev/null; exit $? ;;
  *" compose exec -T cache sh -c cat > "*) cat > "$S/loaded"; exit 0 ;;
  *" compose exec -T cache sh -c "*) cat "$S/state" 2>/dev/null; exit 0 ;;
  *" nginx -s reload "*) [ ! -e "$S/dies" ] || rm -f "$S/state"; [ -e "$S/stuck" ] || [ ! -e "$S/state" ] || { sed 's/^nginx .*/nginx 40 9000/' "$S/state" > "$S/next"; mv "$S/next" "$S/state"; }; exit 0 ;;
  *" compose exec -T cache cat "*) cat "$S/mounted"; exit 0 ;;
  *" compose exec -T frontend cat "*) cat "$S/caddyfile" 2>/dev/null; exit 0 ;;
  *" nginx -t "*) [ ! -e "$S/broken" ] || { echo "nginx: [emerg] unknown directive" >&2; exit 1; }; exit 0 ;;
esac
exit 0
SH
chmod +x "$D/bin/docker"

cat > "$D/bin/curl" <<'SH'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >> "$FAKE_LOG"
printf '200'
SH
chmod +x "$D/bin/curl"
printf 'caddy\n' > "$D/repo/frontend/Caddyfile.edge"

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
  printf 'aaa  /etc/nginx/conf.d/default.conf\nnginx 20 5000\n' > "$D/state/state"
}

echo "== a change to the edge cache config is its own target"
(
  cd "$D/repo"
  git init -q
  git -c user.name=t -c user.email=t@t commit -q --allow-empty -m one
  printf 'x\n' >> frontend/edge-cache/default.conf
  git add frontend/edge-cache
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

echo "== nginx is reloaded only when it runs other settings"
reset
cp "$D/repo/frontend/edge-cache/default.conf" "$D/state/mounted"
run sync_cache >/dev/null 2>&1 || bad "the first sync_cache ended well"
is_eq "the first run reloads once" "$(grep -c 'nginx -s reload' "$D/log")" 1
: > "$D/log"
out="$(run sync_cache 2>&1)" || bad "the second sync_cache ended well ($out)"
lacks "the same file and the same processes: no reload" "$(cat "$D/log")" "nginx -s reload"
has "and it says so" "$out" "already runs"
sed 's/^aaa/bbb/' "$D/state/state" > "$D/state/next"; mv "$D/state/next" "$D/state/state"
run sync_cache >/dev/null 2>&1 || bad "sync_cache with another file ended well"
is_eq "another file: a reload" "$(grep -c 'nginx -s reload' "$D/log")" 1
: > "$D/log"
sed 's/^nginx .*/nginx 60 9900/' "$D/state/state" > "$D/state/next"; mv "$D/state/next" "$D/state/state"
run sync_cache >/dev/null 2>&1 || bad "sync_cache after a reload by hand ended well"
is_eq "other processes than it left: a reload" "$(grep -c 'nginx -s reload' "$D/log")" 1

echo "== a reload nginx does not take ends in a recreate"
reset
cp "$D/repo/frontend/edge-cache/default.conf" "$D/state/mounted"
touch "$D/state/stuck"
out="$(run eval 'sleep() { :; }; sync_cache' 2>&1)" || bad "sync_cache ended well ($out)"
is_eq "tested in a one-off container first, then recreated" "$(grep -oE 'compose run .* nginx -t|force-recreate cache' "$D/log" | tail -n 2 | paste -sd '|' -)" "compose run --rm --no-deps -T cache nginx -t|force-recreate cache"
[ ! -e "$D/state/loaded" ] && ok "and nothing is noted as loaded" || bad "and nothing is noted as loaded"

echo "== a cache that dies on the reload, or shows no nginx at all, is not called deployed"
for how in dies blind; do
  reset
  cp "$D/repo/frontend/edge-cache/default.conf" "$D/state/mounted"
  if [ "$how" = dies ]; then touch "$D/state/dies"; else rm "$D/state/state"; fi
  out="$(run eval 'sleep() { :; }; sync_cache' 2>&1)" || bad "$how: sync_cache ended well ($out)"
  has "$how: it is recreated" "$(cat "$D/log")" "force-recreate cache"
  lacks "$how: and not called reloaded" "$out" "the edge cache reloaded"
done

echo "== deploy.sh cache"
reset
cp "$D/repo/frontend/edge-cache/default.conf" "$D/state/mounted"
run cache_only >/dev/null 2>&1 || bad "deploy.sh cache ended well"
has "syncs the cache" "$(cat "$D/log")" "nginx -s reload"
: > "$D/log"
out="$(COMPOSE_FILE=docker-compose.yml run cache_only 2>&1)" || bad "off the edge it ended well ($out)"
lacks "does nothing off the edge" "$(cat "$D/log")" "compose"
: > "$D/log"
out="$(SLOT_STOP_AT=$(($(date +%s) + 60)) run cache_only 2>&1)" && bad "a run about to be stopped is refused" || ok "a run about to be stopped is refused"
lacks "and changed nothing" "$(cat "$D/log")" "compose"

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

echo "== a caddy reload on the edge makes fleet push the nodes back at once"
reset
cp "$D/repo/frontend/Caddyfile.edge" "$D/state/caddyfile"
out="$(run sync_caddy 2>&1)" || bad "sync_caddy ended well ($out)"
log="$(cat "$D/log")"
has "caddy reloads from stdin" "$log" "compose exec -T frontend caddy reload --config - --adapter caddyfile"
has "then fleet is kicked" "$log" "/hub/kick"
is_eq "reload comes before the kick" "$(grep -n -e 'caddy reload' -e '/hub/kick' "$D/log" | cut -d: -f1 | xargs)" "$(grep -n 'caddy reload' "$D/log" | cut -d: -f1) $(grep -n '/hub/kick' "$D/log" | cut -d: -f1)"
lacks "no recreate" "$log" "force-recreate"

echo "== an api deploy on the edge reloads caddy while the old fleet still runs"
reset
cp "$D/repo/frontend/Caddyfile.edge" "$D/state/caddyfile"
out="$(run eval 'build_one() { :; }; redeploy_api' 2>&1)" || bad "redeploy_api ended well ($out)"
reload_at="$(grep -n 'caddy reload' "$D/log" | head -n 1 | cut -d: -f1)"
kick_at="$(grep -n '/hub/kick' "$D/log" | head -n 1 | cut -d: -f1)"
fleet_at="$(grep -n 'fleet agent' "$D/log" | head -n 1 | cut -d: -f1)"
if [ -n "$reload_at" ] && [ -n "$kick_at" ] && [ -n "$fleet_at" ] && [ "$reload_at" -lt "$kick_at" ] && [ "$kick_at" -lt "$fleet_at" ]; then
  ok "reload, kick, then fleet and the agent are recreated"
else
  bad "reload, kick, then fleet and the agent are recreated (reload $reload_at, kick $kick_at, fleet $fleet_at)"
fi

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
