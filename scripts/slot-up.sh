#!/usr/bin/env bash
set -euo pipefail

slot="${1:-}"
version="${2:-}"
case "$slot" in
  alpha|beta|charlie) ;;
  *) echo "bad slot" >&2; exit 2 ;;
esac
if ! printf '%s' "$version" | grep -Eq '^(v[1-9][0-9]{0,6}|v0|[0-9a-f]{7,40})$'; then
  echo "bad version" >&2
  exit 2
fi

if [ -z "${SLOT_UP_LIMITED:-}" ] && [ ! -t 0 ] && [ ! -t 1 ] && command -v timeout >/dev/null 2>&1; then
  export SLOT_UP_LIMITED=1
  exec timeout -s KILL "${NODE_STEP_SECS:-1200}" bash "${BASH_SOURCE[0]}" "$@"
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

case "$slot" in
  alpha) port=14011; dbn=1 ;;
  beta) port=14012; dbn=2 ;;
  charlie) port=14013; dbn=3 ;;
esac
prefix="slot:${slot}:"

envdir="${SLOT_ENV_DIR:-/run/slots}"
mkdir -p "$envdir"
turnfile="${envdir}/${slot}.turn"
turn="$version $$ $(date +%s) $RANDOM"
printf '%s\n' "$turn" > "$turnfile" 2>/dev/null || true
still_our_turn() {
  local now
  now="$(cat "$turnfile" 2>/dev/null || true)"
  [ -z "$now" ] || [ "$now" = "$turn" ] || { echo "a newer run took over $slot, $version stops here" >&2; exit 1; }
}

src="$(docker ps -aq -f name='^api$' | head -n 1)"
[ -n "$src" ] || src="$(docker ps -aq -f label=com.docker.compose.service=api | head -n 1)"
if [ -z "$src" ]; then
  echo "the api container is not here" >&2
  exit 1
fi

image="$(docker inspect -f '{{.Config.Image}}' "$src")"
case "$image" in
  *nodentity-api:*) images="${image%%nodentity-api:*}" ;;
  *) echo "the api image name is not nodentity-api" >&2; exit 1 ;;
esac
if [ -n "$images" ] && ! printf '%s' "$images" | grep -Eq '^[A-Za-z0-9._:/-]+$'; then
  echo "bad image prefix" >&2
  exit 1
fi

pulls=()
for name in pages api; do
  ref="${images}nodentity-${name}:${version}"
  docker image inspect "$ref" >/dev/null 2>&1 && continue
  if [ -z "$images" ]; then
    echo "could not pull $ref, nothing changed" >&2
    exit 1
  fi
  docker pull -q "$ref" >/dev/null &
  pulls+=("$!=$ref")
done
for p in ${pulls[@]+"${pulls[@]}"}; do
  if ! wait "${p%%=*}"; then
    echo "could not pull ${p#*=}, nothing changed" >&2
    exit 1
  fi
done

net="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{println $k}}{{end}}' "$src" | head -n 1)"
if ! printf '%s' "$net" | grep -Eq '^[A-Za-z0-9_.-]+$'; then
  echo "bad docker network" >&2
  exit 1
fi

wg_addr() {
  local out
  out="$(ip -4 addr show 2>/dev/null || true)"
  grep -q 'inet 10\.66\.7\.2/' <<<"$out"
}
wg_meant() {
  local links
  links="$(ip -o link show type wireguard 2>/dev/null || true)"
  [ -n "$links" ] && return 0
  grep -qs '10\.66\.7\.2/' /etc/wireguard/*.conf
}

bind="${SLOT_BIND:-}"
if [ -z "$bind" ]; then
  for _ in 1 2 3 4 5; do
    if wg_addr; then
      bind=10.66.7.2
      break
    fi
    sleep 1
  done
  if [ -z "$bind" ]; then
    if wg_meant; then
      echo "wireguard is set up but 10.66.7.2 is not on this machine; set SLOT_BIND to bind elsewhere" >&2
      exit 1
    fi
    bind=127.0.0.1
  fi
fi
if ! printf '%s' "$bind" | grep -Eq '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'; then
  echo "bad bind address" >&2
  exit 1
fi

still_our_turn
envfile="${envdir}/${slot}.env"
umask 077
: > "$envfile"
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$src" | while IFS= read -r line; do
  name="${line%%=*}"
  case "$name" in
    ''|*[!A-Za-z0-9_]*|SLOTS_*|ADMIN_GITHUB_*|STATS_*|CF_*|NODE_*|SLOT|SLOT_*|DATABASE_URL|DEBUG_DATABASE_URL|REDIS_URL|PORT|BUILD|BUILD_VERSION) continue ;;
  esac
  printf '%s\n' "$line" >> "$envfile"
done
if printf '%s' "$version" | grep -Eq '^v[1-9][0-9]{0,6}$'; then
  printf 'BUILD_VERSION=%s\n' "$version" >> "$envfile"
fi
for k in BOARD_ANON_KEY BOARD_POSTER_KEY; do
  grep -q "^$k=." "$envfile" || { echo "api has no $k" >&2; exit 1; }
done

dburl="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$src" | sed -n 's/^DATABASE_URL=//p' | head -n 1)"
redisurl="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$src" | sed -n 's/^REDIS_URL=//p' | head -n 1)"
if [ -z "$dburl" ] || [ -z "$redisurl" ]; then
  echo "api has no database or redis url" >&2
  exit 1
fi

live_db="${dburl%%\?*}"
live_db="${live_db##*/}"
if [ "$live_db" != nodentity ]; then
  echo "the api's database is not nodentity; slots share the live database only" >&2
  exit 1
fi

api_ref="${images}nodentity-api:${version}"
if [ "$(docker image inspect -f '{{index .Config.Labels "xyz.nodentity.migrate-additive"}}' "$api_ref" 2>/dev/null)" = 1 ]; then
  migrator="slot-${slot}-migrate"
  docker rm -f "$migrator" >/dev/null 2>&1 || true
  if ! DATABASE_URL="$dburl" timeout 300 docker run --rm --name "$migrator" --network "$net" -e DATABASE_URL "$api_ref" migrate-additive; then
    docker rm -f "$migrator" >/dev/null 2>&1 || true
    echo "live migrations for $version not applied, nothing changed" >&2
    exit 1
  fi
fi

case "$redisurl" in
  */0) redisurl="${redisurl%/0}/${dbn}" ;;
  */) redisurl="${redisurl}${dbn}" ;;
  *) redisurl="${redisurl}/${dbn}" ;;
esac

export IMAGES="$images" TAG="$version" SLOT="$slot" SLOT_PORT="$port" SLOT_BIND="$bind"
export SLOT_REDIS_PREFIX="$prefix" SLOT_DATABASE_URL="$dburl"
export SLOT_REDIS_URL="$redisurl" SLOT_NETWORK="$net" SLOT_ENV_FILE="$envfile"
SLOT_CADDYFILE_SUM="$(cksum < slots/Caddyfile 2>/dev/null | tr -cd '0-9 ' || true)"
export SLOT_CADDYFILE_SUM

still_our_turn
docker compose -p "slot-${slot}" -f fleet/slots.yml up -d --remove-orphans
