#!/usr/bin/env bash
set -euo pipefail

op="${1:-}"
slot="${2:-}"
version="${3:-}"
shift 3 || { echo "bad plan" >&2; exit 2; }

case "$op" in
  slot|main|promote) ;;
  *) echo "bad plan" >&2; exit 2 ;;
esac
case "$slot" in
  main|alpha|beta|charlie) ;;
  *) echo "bad slot" >&2; exit 2 ;;
esac
if ! printf '%s' "$version" | grep -Eq '^(v[1-9][0-9]{0,6}|v0|[0-9a-f]{7,40})$'; then
  echo "bad version" >&2
  exit 2
fi
if [ "$#" -lt 1 ]; then
  echo "pick a service" >&2
  exit 2
fi

services=()
for s in "$@"; do
  case "$s" in
    frontend|backend|api|chat|events|cache|fleet|agent|voice|admin-web|admin-api|blog|stats) services+=("$s") ;;
    *) echo "bad service" >&2; exit 2 ;;
  esac
done

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

from="${SLOT_FROM:-}"
if [ -n "$from" ] && ! printf '%s' "$from" | grep -Eq '^v[1-9][0-9]{0,6}$'; then
  echo "bad from version" >&2
  exit 2
fi
rollback="${SLOT_ROLLBACK:-}"
if [ "$rollback" = 1 ] && ! printf '%s' "$version" | grep -Eq '^v[1-9][0-9]{0,6}$'; then
  echo "a rollback needs a v tag" >&2
  exit 2
fi

if [ "$op" != slot ] && [ -z "${DEPLOY_LOCK_HELD:-}" ] && command -v flock >/dev/null 2>&1; then
  exec 9>"$root/.deploy.lock"
  if ! flock -n 9; then
    echo "another deploy is running" >&2
    exit 75
  fi
  export DEPLOY_LOCK_HELD=1
fi

read_env() {
  local key="$1"
  [ -f .env ] || return 0
  sed -n "s/^[[:space:]]*${key}=//p" .env | tail -n 1 | tr -d "\"' \t\r"
}

node_target() {
  to="$(read_env SLOTS_NODE_SSH)"
  [ -n "$to" ] || to="$(read_env NODE_PAGES_SSH)"
  dir="$(read_env SLOTS_NODE_DIR)"
  [ -n "$dir" ] || dir="$(read_env NODE_PAGES_DIR)"
  [ -n "$dir" ] || dir="STREAM/slop-stream-architecture"
}

to_the_end() {
  local run="$1" lock="${2:-}" secs="${3:-0}" turn="" with=""
  if [ -n "$lock" ]; then
    turn="! command -v flock >/dev/null 2>&1 || flock -w $secs 9 || { echo 'an earlier run is still going on the node ($lock) after ${secs}s, this one changed nothing there' >&2; exit 1; }; "
    with=" 9>>$lock"
  fi
  printf 'o=$(mktemp) && { ( %s{ %s; } >"$o" 2>"$o.err" 9>&- )%s; rc=$?; cat "$o"; cat "$o.err" >&2 2>/dev/null; rm -f "$o" "$o.err"; exit $rc; }' "$turn" "$run" "$with"
}

prefetch() {
  local images name
  images="$(read_env IMAGES)"
  [ -n "$images" ] || return 0
  images="${images%/}/"
  printf '%s' "$images" | grep -Eq '^[A-Za-z0-9._:/-]+$' || return 0
  for name in "$@"; do
    docker image inspect "${images}nodentity-${name}:${version}" >/dev/null 2>&1 || docker pull -q "${images}nodentity-${name}:${version}" >/dev/null 2>&1 &
  done
  wait
}

if [ "$op" = slot ]; then
  [ "$slot" != main ] || { echo "bad slot" >&2; exit 2; }
  node_target
  if [ -z "${to:-}" ]; then
    exec "$root/scripts/slot-up.sh" "$slot" "$version"
  fi
  if ! printf '%s' "$to" | grep -Eq '^[A-Za-z0-9._-]+(@[A-Za-z0-9._-]+)?$'; then
    echo "bad ssh target" >&2
    exit 2
  fi
  if ! printf '%s' "$dir" | grep -Eq '^[A-Za-z0-9._/-]+$' || printf '%s' "$dir" | grep -q '\.\.'; then
    echo "bad node dir" >&2
    exit 2
  fi
  prefetch pages api </dev/null >/dev/null 2>&1 &
  exec ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$to" "cd $(printf '%q' "$dir") && $(to_the_end "sudo ./scripts/slot-up.sh $(printf '%q' "$slot") $(printf '%q' "$version")" ".slot-$slot.lock" 180)"
fi

edge=()
node=()
admin=0
blog=0
cache=0
seen=" "
add() {
  case "$seen" in
    *" $1 "*) ;;
    *) seen="$seen$1 "; edge+=("$1") ;;
  esac
}

for s in "${services[@]}"; do
  case "$s" in
    frontend|voice|stats) add "$s" ;;
    api|chat|events|agent|fleet) add api; node+=("$s") ;;
    cache) cache=1 ;;
    admin-web|admin-api) admin=1 ;;
    blog) blog=1 ;;
    backend) ;;
  esac
done

roll=()
rseen=" "
for s in ${node[@]+"${node[@]}"}; do
  case "$s" in
    api|chat|events)
      case "$rseen" in
        *" $s "*) ;;
        *) rseen="$rseen$s "; roll+=("$s") ;;
      esac
      ;;
  esac
done

node_target
if [ -n "$to" ]; then
  if ! printf '%s' "$to" | grep -Eq '^[A-Za-z0-9._-]+(@[A-Za-z0-9._-]+)?$'; then
    echo "bad ssh target" >&2
    exit 2
  fi
  if ! printf '%s' "$dir" | grep -Eq '^[A-Za-z0-9._/-]+$' || printf '%s' "$dir" | grep -q '\.\.'; then
    echo "bad node dir" >&2
    exit 2
  fi
fi
node_ssh() {
  ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$to" "$1"
}

release_commit() {
  local ref="$version" c
  case "$version" in v*) ref="refs/tags/$version" ;; esac
  c="$(git rev-parse -q --verify "$ref^{commit}" 2>/dev/null || true)"
  if [ -z "$c" ]; then
    case "$version" in
      v*) GIT_TERMINAL_PROMPT=0 git fetch -q origin "+$ref:$ref" >/dev/null 2>&1 || true ;;
      *) GIT_TERMINAL_PROMPT=0 git fetch -q --tags origin >/dev/null 2>&1 || true ;;
    esac
    c="$(git rev-parse -q --verify "$ref^{commit}" 2>/dev/null || true)"
  fi
  printf '%s' "$c"
}

node_checkout() {
  [ -n "${commit:-}" ] || commit="$(release_commit)"
  if [ -z "$commit" ]; then
    echo "$version is not in this checkout, nothing changed" >&2
    return 1
  fi
  node_ssh "cd $(printf '%q' "$dir") && bash -s -- $commit" < "$root/api/src/checkout-release.sh"
}

case "$seen" in *" frontend "*) pages=1 ;; *) pages=0 ;; esac
prefetching=""
if [ "${#edge[@]}" -gt 0 ]; then
  want=()
  case "$seen" in *" frontend "*) want+=(pages) ;; esac
  case "$seen" in *" api "*|*" stats "*) want+=(api) ;; esac
  prefetch ${want[@]+"${want[@]}"} 9>&- &
  prefetching=$!
fi
pulled=0
if [ -n "$to" ] && { [ "${#roll[@]}" -gt 0 ] || [ "$pages" = 1 ]; }; then
  if ! node_checkout || ! node_ssh "cd $(printf '%q' "$dir") && sudo ./scripts/slop-node --pull $(printf '%q' "$version")"; then
    echo "the node could not pull $version, nothing changed" >&2
    exit 1
  fi
  pulled=1
fi
[ -z "$prefetching" ] || wait "$prefetching" || true

prune_edge() {
  [ "${#edge[@]}" -eq 0 ] || ./scripts/deploy.sh prune >/dev/null 2>&1 || true
}

lock_wait() {
  local left=1200
  if [[ "${SLOT_STOP_AT:-}" =~ ^[1-9][0-9]{0,11}$ ]]; then
    left=$((SLOT_STOP_AT - $(date +%s)))
  fi
  left=$(((left - 600) / 2))
  [ "$left" -le 300 ] || left=300
  [ "$left" -ge 0 ] || left=0
  printf '%s' "$left"
}

side_steps() {
  local what="$1" run="$2./scripts/deploy.sh --lock-wait $(lock_wait)"
  if [ "$rollback" = 1 ]; then
    printf '%s./scripts/deploy.sh %s rollback %q' "$2" "$what" "$version"
  elif [ -n "$from" ]; then
    printf '%s %s keep %q && %s %s deploy' "$run" "$what" "$from" "$run" "$what"
  else
    printf '%s %s deploy' "$run" "$what"
  fi
}

side_deploy() {
  local what="$1"
  if [ -n "$to" ]; then
    if [ "$pulled" = 0 ] && [ "$rollback" != 1 ]; then
      node_checkout || return 1
      pulled=1
    fi
    node_ssh "cd $(printf '%q' "$dir") && $(to_the_end "$(side_steps "$what" "sudo ")")"
  else
    bash -c "$(side_steps "$what" "")"
  fi
}

side_failed=()
sides() {
  if [ "$admin" = 1 ]; then
    side_deploy admin || side_failed+=(admin)
  fi
  if [ "$blog" = 1 ]; then
    side_deploy blog || side_failed+=(blog)
  fi
}

finish() {
  if [ "$cache" = 1 ]; then
    ./scripts/deploy.sh cache || side_failed+=(cache)
  fi
  sides
  prune_edge
  if [ "${#side_failed[@]}" -gt 0 ]; then
    echo "the main deploy is done but ${side_failed[*]} did not deploy" >&2
    exit 1
  fi
  exit 0
}

if [ "${#edge[@]}" -gt 0 ]; then
  DEPLOY_PRUNE=later ./scripts/deploy.sh --images "$version" "${edge[@]}"
fi

if [ "${#roll[@]}" -eq 0 ]; then
  finish
fi

if [ -z "$to" ]; then
  echo "no SLOTS_NODE_SSH or NODE_PAGES_SSH, so the node is not rolled from here" >&2
  finish
fi

csv="$(IFS=,; echo "${roll[*]}")"
node_ssh "cd $(printf '%q' "$dir") && $(to_the_end "sudo ./scripts/slop-node --tag $(printf '%q' "$version") --roll $(printf '%q' "$csv")" .roll.lock 300)"
finish
