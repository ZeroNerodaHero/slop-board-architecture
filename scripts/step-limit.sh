#!/usr/bin/env bash
set -um
secs="$1"
shift
command -v timeout >/dev/null 2>&1 || exec "$@"
timeout -k 10 "$secs" "$@" &
step=$!
wait "$step"
code=$?
case "$code" in 124|137) kill -KILL -- "-$step" 2>/dev/null ;; esac
exit "$code"
