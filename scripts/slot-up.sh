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

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

case "$slot" in
  alpha) port=14011; dbn=1; migrate=0 ;;
  beta) port=14012; dbn=2; migrate=1 ;;
  charlie) port=14013; dbn=3; migrate=0 ;;
esac
prefix="slot:${slot}:"

src="$(docker ps -aq -f name='^api$' | head -n 1)"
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

net="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{println $k}}{{end}}' "$src" | head -n 1)"
if ! printf '%s' "$net" | grep -Eq '^[A-Za-z0-9_.-]+$'; then
  echo "bad docker network" >&2
  exit 1
fi

bind="${SLOT_BIND:-}"
if [ -z "$bind" ]; then
  if ip -4 addr show | grep -q 'inet 10\.66\.7\.2/'; then
    bind=10.66.7.2
  else
    bind=127.0.0.1
  fi
fi
if ! printf '%s' "$bind" | grep -Eq '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'; then
  echo "bad bind address" >&2
  exit 1
fi

mkdir -p /run/slots
envfile="/run/slots/${slot}.env"
umask 077
: > "$envfile"
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$src" | while IFS= read -r line; do
  name="${line%%=*}"
  case "$name" in
    ''|*[!A-Za-z0-9_]*|SLOTS_*|ADMIN_GITHUB_*|STATS_*|CF_*|NODE_*|SLOT|SLOT_*|DATABASE_URL|REDIS_URL|PORT) continue ;;
  esac
  printf '%s\n' "$line" >> "$envfile"
done

dburl="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$src" | sed -n 's/^DATABASE_URL=//p' | head -n 1)"
redisurl="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$src" | sed -n 's/^REDIS_URL=//p' | head -n 1)"
if [ -z "$dburl" ] || [ -z "$redisurl" ]; then
  echo "api has no database or redis url" >&2
  exit 1
fi
anonkey="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$src" | sed -n 's/^BOARD_ANON_KEY=//p' | head -n 1)"
posterkey="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$src" | sed -n 's/^BOARD_POSTER_KEY=//p' | head -n 1)"
if [ -z "$anonkey" ] || [ -z "$posterkey" ]; then
  echo "api has no board keys" >&2
  exit 1
fi

if [ "$slot" = beta ]; then
  base="${dburl%%\?*}"
  query=""
  case "$dburl" in
    *\?*) query="?${dburl#*\?}" ;;
  esac
  case "$base" in
    */nodentity) base="${base%/nodentity}/nodentity_beta" ;;
    *) echo "cannot point beta at its own database" >&2; exit 1 ;;
  esac
  dburl="${base}${query}"
  docker exec -i database psql -U nodentity -d postgres -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'CREATE DATABASE nodentity_beta'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'nodentity_beta')\gexec
SQL
fi

case "$redisurl" in
  */0) redisurl="${redisurl%/0}/${dbn}" ;;
  */) redisurl="${redisurl}${dbn}" ;;
  *) redisurl="${redisurl}/${dbn}" ;;
esac

export IMAGES="$images" TAG="$version" SLOT="$slot" SLOT_PORT="$port" SLOT_BIND="$bind"
export SLOT_REDIS_PREFIX="$prefix" SLOT_MIGRATE="$migrate" SLOT_DATABASE_URL="$dburl"
export SLOT_REDIS_URL="$redisurl" SLOT_NETWORK="$net" SLOT_ENV_FILE="$envfile"
export BOARD_ANON_KEY="$anonkey" BOARD_POSTER_KEY="$posterkey"

docker compose -p "slot-${slot}" -f fleet/slots.yml up -d --force-recreate --remove-orphans
