#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASS=0
FAIL=0
D="$(mktemp -d)"
trap 'rm -rf "${D:?}"' EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }

limits() {
  ruby -ryaml -e '
    abort "no workflows" if ARGV.empty?
    ARGV.each do |path|
      doc = YAML.parse_file(path)
      doc = doc.to_ruby if doc
      jobs = doc["jobs"] if doc.is_a?(Hash)
      abort "#{path}: no jobs" unless jobs.is_a?(Hash) && !jobs.empty?
      jobs.each do |name, job|
        abort "#{path}: #{name} is not a job" unless job.is_a?(Hash)
        next if job.key?("uses")
        limit = job["timeout-minutes"]
        good = limit.is_a?(Integer) && limit.between?(1, 359)
        puts "#{good ? "ok" : "bad"} #{File.basename(path)} #{name} #{limit.nil? ? "none" : limit}"
      end
    end
  ' "$@"
}

fixture() {
  cat > "$D/$1.yml"
  limits "$D/$1.yml" 2>/dev/null || echo unreadable
}

echo "the check itself"
is_eq "a job with a limit passes" "$(fixture good <<'YML'
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 20
YML
)" "ok good.yml a 20"
is_eq "a job without one is caught beside a job that has one" "$(fixture mixed <<'YML'
jobs:
  a:
    timeout-minutes: 5
  b:
    runs-on: ubuntu-latest
YML
)" "ok mixed.yml a 5
bad mixed.yml b none"
is_eq "a limit on a step does not count for the job" "$(fixture step <<'YML'
jobs:
  a:
    steps:
      - run: sleep 1
        timeout-minutes: 5
YML
)" "bad step.yml a none"
is_eq "github's own 6 hours is no limit" "$(fixture default <<'YML'
jobs:
  a:
    timeout-minutes: 360
YML
)" "bad default.yml a 360"
is_eq "a job that calls another workflow cannot carry one" "$(fixture reusable <<'YML'
jobs:
  a:
    uses: ./.github/workflows/b.yml
YML
)" ""
is_eq "a workflow with no jobs fails" "$(fixture empty </dev/null)" "unreadable"

echo "every workflow"
shopt -s nullglob
files=("$ROOT"/.github/workflows/*.yml "$ROOT"/.github/workflows/*.yaml)
if out="$(limits ${files[@]+"${files[@]}"} 2>&1)"; then
  while read -r verdict file job limit; do
    [ -n "$verdict" ] || continue
    if [ "$verdict" = ok ]; then ok "$file: $job stops after $limit minutes"; else bad "$file: $job has no usable timeout-minutes ($limit)"; fi
  done <<< "$out"
else
  bad "$out"
fi

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
