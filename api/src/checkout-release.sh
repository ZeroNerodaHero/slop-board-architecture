#!/usr/bin/env bash
set -euo pipefail

owner="$(ls -nd . | awk '{print $3 ":" $4}')"

as_root_for_owner() {
  [ "$(id -u)" = 0 ] || return 1
  case "$owner" in 0:*|:*) return 1 ;; esac
  return 0
}

give_back_git() {
  as_root_for_owner || return 0
  [ -e .git ] || return 0
  find .git -uid 0 -exec chown -h "$owner" {} + 2>/dev/null || true
}

give_back_paths() {
  as_root_for_owner || return 0
  local p
  git diff --name-only -z "$1" "$2" 2>/dev/null | while IFS= read -r -d '' p; do
    while [ -n "$p" ] && [ "$p" != . ]; do
      if [ -n "$(find "$p" -maxdepth 0 -uid 0 2>/dev/null)" ]; then
        chown -h "$owner" "$p" 2>/dev/null || true
      fi
      p="$(dirname "$p")"
    done
  done
}

if [ "${1:-}" = --give-back ]; then
  give_back_git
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
trap give_back_git EXIT
give_back_git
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

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "the checkout has local changes, so it stays on $(git rev-parse --short HEAD): see git status" >&2
  exit 5
fi

was="$(git rev-parse -q --verify HEAD 2>/dev/null || true)"
if [ "$was" = "$want" ]; then
  exit 0
fi
if ! git checkout -q --detach "$want"; then
  give_back_paths "$was" "$want"
  echo "could not check out $version, the checkout stays as it is" >&2
  exit 6
fi
give_back_paths "$was" "$want"
echo "checked out $version ($(git rev-parse --short HEAD))" >&2
