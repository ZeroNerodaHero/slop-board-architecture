#!/usr/bin/env bash
set -euo pipefail

owner="$(ls -nd . | awk '{print $3 ":" $4}')"

as_root_for_owner() {
  [ "$(id -u)" = 0 ] || return 1
  case "$owner" in 0:*|:*) return 1 ;; esac
  return 0
}

give_back() {
  as_root_for_owner || return 0
  [ -e .git ] || return 0
  find .git -uid 0 -exec chown -h "$owner" {} + 2>/dev/null || true
  { git ls-tree -r -d -z --name-only HEAD 2>/dev/null || true; git ls-files -z 2>/dev/null || true; } \
    | xargs -0 sh -c '[ "$#" -gt 0 ] || exit 0; find "$@" -maxdepth 0 -uid 0 -exec chown -h "$0" {} + 2>/dev/null; true' "$owner" || true
}

if [ "${1:-}" = --give-back ]; then
  give_back
  exit 0
fi

version="${1:-}"
if ! printf '%s' "$version" | grep -Eq '^(v[1-9][0-9]{0,6}|v0|[0-9a-f]{7,40})$'; then
  echo "bad version" >&2
  exit 2
fi

if [ ! -e .git ]; then
  echo "not a git checkout, the scripts stay as they are" >&2
  exit 0
fi

export GIT_TERMINAL_PROMPT=0
trap give_back EXIT
give_back
wait_for=()
if command -v timeout >/dev/null 2>&1; then
  wait_for=(timeout 120)
fi

ref="$version"
case "$version" in v*) ref="refs/tags/$version" ;; esac

if ! ${wait_for[@]+"${wait_for[@]}"} git fetch -q --tags --force origin; then
  echo "could not fetch $version, the checkout stays as it is" >&2
  exit 3
fi
want="$(git rev-parse -q --verify "$ref^{commit}" 2>/dev/null || true)"
if [ -z "$want" ]; then
  echo "$version is not in origin, the checkout stays as it is" >&2
  exit 4
fi

changed_paths() {
  { git diff --name-only -z HEAD; git diff --cached --name-only -z; } 2>/dev/null
}

written_by_git() {
  local p="$1" have c
  if [ ! -e "$p" ] && [ ! -L "$p" ]; then
    [ -z "$(git rev-parse -q --verify "$want:$p" 2>/dev/null || true)" ] && return 0
    return 1
  fi
  have="$(git hash-object -- "$p" 2>/dev/null)" || return 1
  for c in "$want" $(git for-each-ref --sort=-creatordate --count=30 --format='%(objectname)' refs/tags); do
    [ "$(git rev-parse -q --verify "$c:$p" 2>/dev/null || true)" = "$have" ] && return 0
  done
  return 1
}

put_back_half_written() {
  local p paths=() in_head=()
  while IFS= read -r -d '' p; do
    case " ${paths[*]-} " in *" $p "*) continue ;; esac
    written_by_git "$p" || return 1
    paths+=("$p")
  done < <(changed_paths)
  [ "${#paths[@]}" -gt 0 ] || return 0
  git reset -q -- "${paths[@]}" >/dev/null 2>&1 || true
  for p in "${paths[@]}"; do
    git cat-file -e "HEAD:$p" 2>/dev/null && in_head+=("$p")
  done
  [ "${#in_head[@]}" -eq 0 ] || git checkout -q -- "${in_head[@]}"
  echo "put back ${#paths[@]} files an interrupted checkout left half written" >&2
}

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  put_back_half_written || true
fi
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "the checkout has local changes, so it stays on $(git rev-parse --short HEAD): see git status" >&2
  exit 5
fi

was="$(git rev-parse -q --verify HEAD 2>/dev/null || true)"
if [ "$was" = "$want" ]; then
  exit 0
fi
if ! git checkout -q --detach "$want"; then
  echo "could not check out $version, the checkout stays as it is" >&2
  exit 6
fi
echo "checked out $version ($(git rev-parse --short HEAD))" >&2
