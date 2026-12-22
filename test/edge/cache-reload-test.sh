#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASS=0
FAIL=0
if [ -n "$(docker ps -aq --filter 'name=^/?cache$')" ]; then
  echo "a container named cache is here already, and this test needs that name" >&2
  exit 1
fi
D="$(mktemp -d "${TMPDIR:-/tmp}/cache-reload.XXXXXX")"
R="$D/repo"
export COMPOSE_PROJECT_NAME="edge-reload-$$"
cleanup() {
  (cd "$R" 2>/dev/null && docker compose down -v -t 1 >/dev/null 2>&1) || true
  rm -rf "${D:?}"
}
trap cleanup EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }
isnt() { if [ "$2" != "$3" ]; then ok "$1"; else bad "$1 (got '$2')"; fi; }
has() { if printf '%s' "$2" | grep -qF -- "$3"; then ok "$1"; else bad "$1 (no '$3')"; fi; }

mkdir -p "$R/scripts" "$R/frontend/edge-cache"
cp "$ROOT/scripts/deploy.sh" "$ROOT/scripts/slot-apply.sh" "$R/scripts/"
cp "$ROOT/docker-compose.yml" "$R/"
cp -R "$ROOT/fleet" "$R/fleet"
CONF="$R/frontend/edge-cache/default.conf"
cat > "$R/.env" <<'ENV'
COMPOSE_FILE=docker-compose.yml:fleet/hub.yml:fleet/edge.yml
CORE_IP=127.0.0.1
HUB_WG_IP=127.0.0.1
PUBLIC_IP=127.0.0.1
POSTGRES_PASSWORD=test
OPS_TOKEN=test
ENV
cd "$R"

put() {
  rm -f "$CONF"
  sed "s/return 200 \"ok/return 200 \"$1/" "$ROOT/frontend/edge-cache/default.conf" > "$CONF"
}
says() { docker exec cache wget -q -O - http://127.0.0.1:8080/edge-health 2>/dev/null || echo "no answer"; }
workers() { docker exec cache sh -c 'grep -l "nginx[:] worker process" /proc/[0-9]*/cmdline 2>/dev/null' | sort | xargs; }
id() { docker inspect -f '{{.Id}}' cache 2>/dev/null || true; }
code=0
out=""
apply() {
  code=0
  out="$(DEPLOY_LOCK_HELD=1 ./scripts/slot-apply.sh promote main "$1" cache 2>&1)" || code=$?
}

echo "== the edge as it runs before this"
put one
docker compose up -d --no-deps cache >/dev/null 2>&1
for _ in $(seq 1 40); do [ "$(says)" = one ] && break; sleep 0.25; done
is_eq "nginx answers" "$(says)" one
[ "$FAIL" -eq 0 ] || exit 1
first="$(id)"

echo "== a promote with new settings"
put two
docker exec cache sh -c 'while [ ! -e /run/asked-enough ]; do wget -q -T 2 -O - http://127.0.0.1:8080/edge-health || echo lost; done' > "$D/seen" 2>/dev/null &
asking=$!
sleep 1
apply v900
is_eq "ends well" "$code" 0
is_eq "nginx runs the new settings" "$(says)" two
is_eq "in the same container" "$(id)" "$first"
docker exec cache touch /run/asked-enough
wait "$asking" || true
is_eq "no request was lost meanwhile" "$(sort -u "$D/seen" | xargs)" "one two"

echo "== the next promote, with nothing changed"
before="$(workers)"
apply v901
is_eq "ends well" "$code" 0
is_eq "nginx is left alone" "$(workers)" "$before"

echo "== a rollback to the settings before"
put one
code=0
out="$(SLOT_FROM=v901 SLOT_ROLLBACK=1 DEPLOY_LOCK_HELD=1 ./scripts/slot-apply.sh promote main v900 cache 2>&1)" || code=$?
is_eq "ends well" "$code" 0
is_eq "nginx runs them again" "$(says)" one

echo "== settings nginx rejects"
before="$(workers)"
put bad
printf 'nonsense;\n' >> "$CONF"
apply v902
is_eq "fail the run" "$code" 1
has "and it names the cache" "$out" "the main deploy is done but cache did not deploy"
has "with nginx's own words" "$out" "unknown directive"
is_eq "nginx goes on with the old ones" "$(says) $(workers)" "one $before"
sed -i.bak 's/max-size: 10m/max-size: 11m/' fleet/edge.yml
apply v902
is_eq "also when the container's own settings changed" "$code $(says) $(id)" "1 one $first"

echo "== changed container settings with a good file"
put three
apply v903
is_eq "ends well" "$code" 0
is_eq "nginx runs the new file" "$(says)" three
isnt "in a new container" "$(id)" "$first"

echo "== a file that needs a mount from the same release"
second="$(id)"
mkdir -p frontend/edge-extra
echo '# extra' > frontend/edge-extra/x.conf
awk '{ print } /- edge-cache:\/var\/cache\/edge/ { print "      - ./frontend/edge-extra:/etc/nginx/extra:ro" }' fleet/edge.yml > "$D/edge.yml"
cp "$D/edge.yml" fleet/edge.yml
put extra
printf 'include /etc/nginx/extra/x.conf;\n' >> "$CONF"
apply v903
is_eq "ends well" "$code" 0
is_eq "nginx runs it" "$(says)" extra
isnt "in a container with the mount" "$(id)" "$second"

echo "== a file nginx takes but that stops it answering"
put deaf
sed -i.bak 's/listen 8080;/listen 8081;/' "$CONF"
rm -f "$CONF.bak"
apply v903
is_eq "fails the run" "$code" 1
has "and says why" "$out" "does not answer /edge-health"
apply v903
is_eq "and the next one, although nginx runs that file" "$code" 1
put three
apply v903
is_eq "a good file brings it back" "$code $(says)" "0 three"

echo "== a reload by hand in between"
apply v904
put four
docker exec cache nginx -s reload 2>/dev/null
for _ in $(seq 1 40); do [ "$(says)" = four ] && break; sleep 0.25; done
is_eq "nginx runs the hand's settings" "$(says)" four
put three
apply v904
is_eq "the promote sees it and puts its own back" "$code $(says)" "0 three"

echo "== settings nginx only takes on a start"
put five
sed -i.bak 's/levels=1:2/levels=2:2/' "$CONF"
rm -f "$CONF.bak"
apply v905
is_eq "ends well" "$code" 0
is_eq "nginx runs them" "$(says)" five

echo "== a cache that is down"
docker stop -t 1 cache >/dev/null
apply v905
is_eq "comes back" "$code $(says)" "0 five"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
