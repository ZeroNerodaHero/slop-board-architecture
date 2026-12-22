#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
command -v python3 >/dev/null 2>&1 || { echo "node.sh needs python3" >&2; exit 1; }
if [ "$(id -u)" -ne 0 ] && [ -z "${SLOP_NODE_NO_SUDO:-}" ]; then
  exec sudo SLOP_NODE_USER="$(id -un)" python3 "$ROOT/scripts/fleet/node.py" "$@"
fi
limit=()
case " $* " in
  *" --roll "*) [ -t 0 ] || [ -t 1 ] || ! command -v timeout >/dev/null 2>&1 || limit=(timeout -s KILL "${NODE_STEP_SECS:-1200}") ;;
esac
exec ${limit[@]+"${limit[@]}"} python3 "$ROOT/scripts/fleet/node.py" "$@"
