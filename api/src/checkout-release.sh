#!/usr/bin/env bash
set -euo pipefail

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

if [ "$(git rev-parse -q --verify HEAD 2>/dev/null || true)" = "$want" ]; then
  exit 0
fi
if ! git checkout -q --detach "$want"; then
  echo "could not check out $version, the checkout stays as it is" >&2
  exit 6
fi
echo "checked out $version ($(git rev-parse --short HEAD))" >&2
