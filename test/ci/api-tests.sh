#!/usr/bin/env bash
set -euo pipefail

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
crate="${1:?usage: test/ci/api-tests.sh api|admin [plain|services]}"
part="${2:-all}"
list=test/ci/api-skip.txt

case "$crate" in
  api) dir=. ; cargo=(cargo test --locked -p api) ;;
  admin) dir=admin/api ; cargo=(cargo test --locked) ;;
  *) echo "no tests called $crate" >&2; exit 1 ;;
esac

case "$crate $part" in
  "api plain")
    for tool in ffmpeg ffprobe pdfinfo pdftoppm; do command -v "$tool" >/dev/null || { echo "$tool is missing, its tests would pass without running" >&2; exit 1; }; done
    pick=() ;;
  "api services") : "${TEST_DATABASE_URL:?}" "${REDIS_URL:?}" "${VOICE_SECRET:?}" "${VOICE_URL:?}"; pick=(--ignored) ;;
  "admin all") : "${TEST_DATABASE_URL:?}" "${ADMIN_TEST_OWNER_URL:?}" "${ADMIN_TEST_RO_URL:?}" "${ADMIN_TEST_RW_URL:?}" "${ADMIN_TEST_REDIS_URL:?}"; pick=(--include-ignored) ;;
  *) echo "no part called $part in $crate" >&2; exit 1 ;;
esac

known="$(cd "$dir" && "${cargo[@]}" -- --list --format terse | sed -n 's/: test$//p')"
skips=()
while read -r of name why; do
  [ "$of" = "$crate" ] || continue
  [ -n "$why" ] || { echo "$list: $name has no reason" >&2; exit 1; }
  grep -qxF -- "$name" <<<"$known" || { echo "$list: there is no test $name in $crate any more" >&2; exit 1; }
  skips+=(--skip "$name")
done < "$list"

log="$(mktemp)"
status=0
(cd "$dir" && "${cargo[@]}" -- --exact ${pick[@]+"${pick[@]}"} ${skips[@]+"${skips[@]}"} ${TEST_THREADS:+--test-threads="$TEST_THREADS"}) 2>&1 | tee "$log" || status=$?

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### $crate $part"
    grep '^test result' "$log" || echo "the tests did not run"
    sed -n 's/^test \(.*\) \.\.\. FAILED$/- failed: `\1`/p' "$log"
    awk -v of="$crate" '$1 == of { name = $2; sub(/^[^ ]+ +[^ ]+ +/, ""); print "- skipped: `" name "`, " $0 }' "$list"
  } >> "$GITHUB_STEP_SUMMARY"
fi
exit "$status"
