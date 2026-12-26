#!/usr/bin/env bash
set -euo pipefail

op="${1:-}"
version="${2:-}"
other="${3:-}"

case "$op" in
  swap|rollback) ;;
  *) echo "bad op" >&2; exit 2 ;;
esac
tag_ok() { printf '%s' "$1" | grep -Eq '^(v[1-9][0-9]{0,6}|[0-9a-f]{7,40})$'; }
tag_ok "$version" || { echo "bad version" >&2; exit 2; }
tag_ok "$other" || { echo "bad version" >&2; exit 2; }

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

if [ -z "${DEPLOY_LOCK_HELD:-}" ] && command -v flock >/dev/null 2>&1; then
  exec 9>"$root/.deploy.lock"
  if ! flock -n 9; then
    echo "another deploy is running" >&2
    exit 75
  fi
  export DEPLOY_LOCK_HELD=1
fi

[ -f .env ] || { echo "no .env" >&2; exit 3; }

read_env() {
  sed -n "s/^[[:space:]]*$1=//p" .env | tail -n 1 | tr -d "\"' \t\r"
}

if [ "$op" = swap ]; then
  [ -n "$(read_env STATS_GITHUB_CLIENT_ID)" ] || { echo "held: STATS_GITHUB_CLIENT_ID is empty" >&2; exit 4; }
  [ -n "$(read_env STATS_GITHUB_CLIENT_SECRET)" ] || { echo "held: STATS_GITHUB_CLIENT_SECRET is empty" >&2; exit 5; }
  read_env STATS_GITHUB_ALLOWED_IDS | grep -Eqx '[0-9]+(,[0-9]+)*' || { echo "held: STATS_GITHUB_ALLOWED_IDS is not a comma list of numbers" >&2; exit 6; }
fi

images="$(read_env IMAGES)"
if [ -z "$images" ]; then
  owner="$(git remote get-url origin 2>/dev/null | sed -n 's#^.*github\.com[:/]\([^/]*\)/.*$#\1#p' | tr '[:upper:]' '[:lower:]')"
  [ -n "$owner" ] || { echo "no IMAGES and no github remote" >&2; exit 3; }
  images="ghcr.io/$owner/"
fi
images="${images%/}/"
printf '%s' "$images" | grep -Eq '^[A-Za-z0-9._:/-]+$' || { echo "bad IMAGES" >&2; exit 3; }
repo="${images}nodentity-api"

container=monitor
volume=monitor_monitor-data

compose() {
  local tag="$1" build="$2"
  shift 2
  TAG="$tag" BUILD="$build" docker compose -p monitor --env-file .env \
    -f monitor/docker-compose.yml -f monitor/beside-app.yml "$@"
}

if [ "$op" = rollback ]; then
  tag="rollback-$version"
  docker image inspect "$repo:$tag" >/dev/null 2>&1 || tag="$version"
  half_made="$(docker ps -aq --filter label=com.docker.compose.project=monitor --filter label=com.docker.compose.service=monitor --filter status=created || true)"
  if [ -n "$half_made" ]; then
    compose "$tag" "$version" up -d --no-deps --no-build monitor || true
  fi
  compose "$tag" "$version" up -d --no-deps --no-build --force-recreate monitor
  exit 0
fi

from="$other"
old_id="$(docker inspect --format '{{.Image}}' "$container")" || { echo "no running monitor" >&2; exit 3; }
docker pull -q "$repo:$version" >/dev/null || { echo "could not pull $repo:$version" >&2; exit 3; }

backups="$(dirname "$root")/backups"
stamp="monitor-data-$(date +%Y%m%d-%H%M%S).tgz"
docker run --rm -v "$volume:/data:ro" -v "$backups:/out" alpine \
  sh -c 'tar -czf "/out/$1" -C /data . && chmod 600 "/out/$1"' sh "$stamp" \
  || { echo "backup failed" >&2; exit 3; }
echo "backed up $volume to $backups/$stamp"

docker tag "$old_id" "$repo:rollback-$from" || { echo "could not tag rollback-$from" >&2; exit 3; }

plan="$(compose "$version" "$version" up --dry-run -d --no-deps --no-build monitor 2>&1)" || { echo "dry run failed" >&2; exit 3; }
names="$(printf '%s\n' "$plan" | grep -o 'Container [A-Za-z0-9_.-]*' | sort -u || true)"
if [ "$names" != "Container $container" ] || ! printf '%s\n' "$plan" | grep -q 'Recreate'; then
  echo "dry run is not only $container Recreate:" >&2
  printf '%s\n' "$plan" >&2
  exit 3
fi

if [[ "${SLOT_STOP_AT:-}" =~ ^[1-9][0-9]{0,11}$ ]] && [ $((SLOT_STOP_AT - $(date +%s))) -lt 300 ]; then
  echo "too little time left before the runner stops this swap, nothing changed" >&2
  exit 3
fi

echo "switching $container to $version"
compose "$version" "$version" up -d --no-deps --no-build monitor
