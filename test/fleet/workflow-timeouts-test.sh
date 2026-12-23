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

caches() {
  ruby -ryaml -e '
    abort "no workflows" if ARGV.empty?
    ARGV.each do |path|
      doc = YAML.parse_file(path)
      doc = doc.to_ruby if doc
      jobs = doc["jobs"] if doc.is_a?(Hash)
      abort "#{path}: no jobs" unless jobs.is_a?(Hash) && !jobs.empty?
      jobs.each do |name, job|
        (job["steps"] || []).each do |step|
          uploads = []
          (step["with"] || {}).each do |key, value|
            value.to_s.lines.each { |v| uploads << [v, nil] if key == "cache-to" || v.include?("cache-to") }
          end
          step["run"].to_s.gsub(/\\\n/, " ").lines.grep(/cache-to/).each do |line|
            line.split(/cache-to[= ]/).drop(1).each { |v| uploads << [v[/\A\s*\S+/].to_s, line] }
          end
          uploads.each do |value, line|
            value = value.strip.delete(%q("))
            wrong = []
            wrong << "no short timeout" unless value[/(?:\A|,)timeout=(\d+)s(?:,|\z)/, 1].to_i.between?(1, 60)
            wrong << "no ignore-error" unless value.split(",").include?("ignore-error=true")
            if line.nil? || line =~ /--push|--output|push=true/
              wrong << "shares its build with the push"
            elsif !line[/\A\s*timeout -k \d+ (\d+) docker /, 1].to_i.between?(1, 60)
              wrong << "nothing stops it"
            end
            puts "#{wrong.empty? ? "ok" : "bad"} #{File.basename(path)} #{name} #{wrong.empty? ? "capped" : wrong.join(", ")}"
          end
        end
      end
    end
  ' "$@"
}

cache_fixture() {
  cat > "$D/$1.yml"
  caches "$D/$1.yml" 2>/dev/null || echo unreadable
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

echo "the cache upload check itself"
is_eq "an upload with no limits, on the step that pushes" "$(cache_fixture bare <<'YML'
jobs:
  a:
    steps:
      - uses: docker/build-push-action@v6
        with:
          outputs: type=image,push=true
          cache-to: type=gha,scope=a,mode=max
YML
)" "bad bare.yml a no short timeout, no ignore-error, shares its build with the push"
is_eq "buildkit's own limits do not stop a stuck upload, so they are not enough" "$(cache_fixture flags <<'YML'
jobs:
  a:
    steps:
      - run: |
          docker buildx build --push \
            --cache-to type=gha,timeout=30s,ignore-error=true .
      - run: docker buildx build --cache-to type=gha,timeout=30s,ignore-error=true .
YML
)" "bad flags.yml a shares its build with the push
bad flags.yml a nothing stops it"
is_eq "each limit missing on its own is caught" "$(cache_fixture half <<'YML'
jobs:
  a:
    steps:
      - run: |
          timeout -k 5 30 docker buildx build --cache-to type=gha,ignore-error=true .
          timeout -k 5 30 docker buildx build --cache-to "type=gha,timeout=30s" .
          timeout -k 5 30 docker buildx build --cache-to type=gha,timeout=10m,ignore-error=true .
          timeout -k 5 900 docker buildx build --cache-to type=gha,timeout=30s,ignore-error=true .
YML
)" "bad half.yml a no short timeout
bad half.yml a no ignore-error
bad half.yml a no short timeout
bad half.yml a nothing stops it"
is_eq "a capped upload after the push passes" "$(cache_fixture capped <<'YML'
jobs:
  a:
    steps:
      - run: docker buildx build --push .
      - run: timeout -k 5 30 docker buildx build --cache-to=type=gha,timeout=30s,ignore-error=true .
YML
)" "ok capped.yml a capped"

echo "every cache upload"
if out="$(caches ${files[@]+"${files[@]}"} 2>&1)"; then
  while read -r verdict file job why; do
    [ -n "$verdict" ] || continue
    if [ "$verdict" = ok ]; then ok "$file: $job cannot be held up by its cache upload"; else bad "$file: $job, cache-to: $why"; fi
  done <<< "$out"
else
  bad "$out"
fi

echo "images.yml with a cache that does not work"
mkdir -p "$D/bin"
cat > "$D/bin/docker" <<'SH2'
#!/usr/bin/env bash
meta=""; cache=""; push=""; same=""; scope=""
while [ $# -gt 0 ]; do
  case "$1" in
    --metadata-file) meta="$2"; shift ;;
    --cache-to) cache="$2"; shift ;;
    --output) case ",$2," in *,push=true,*) push=1 ;; esac; shift ;;
    --cache-from) scope="${2##*scope=}"; same="$same $1 $2"; shift ;;
    *) same="$same $1" ;;
  esac
  shift
done
[ -z "$push" ] || echo "$same" > "$CALLS-push-$scope"
[ -z "$cache" ] || echo "$same" > "$CALLS-cache-$scope"
case "$cache" in ""|"type=gha,scope=$scope,mode=max,"*) ;; *) echo "$cache" >> "$CALLS-cache-$scope" ;; esac
[ -z "$cache" ] || [ -z "$meta" ] || echo "writes $meta" >> "$CALLS-cache-$scope"
if [ -n "$push" ]; then
  echo push >> "$CALLS"
  [ "$PUSH" = ok ] || exit 1
fi
if [ -n "$cache" ]; then
  echo cache >> "$CALLS"
  case "$CACHE" in
    hang) sleep 60 ;;
    fail) exit 1 ;;
  esac
fi
[ -z "$meta" ] || echo '{"containerimage.digest":"sha256:1"}' > "$meta"
SH2
printf '#!/bin/sh\nshift 3\nexec "%s" -k 1 2 "$@"\n' "$(command -v timeout)" > "$D/bin/timeout"
chmod +x "$D/bin"/*
ruby -ryaml -e '
  jobs = YAML.parse_file(ARGV[0]).to_ruby["jobs"]
  run = ->(job, name) { jobs[job]["steps"].find { |s| s["name"] == name }&.fetch("run") || "exit 99" }
  File.write("#{ARGV[1]}/rust.sh", run.("rust", "start images"))
  File.write("#{ARGV[1]}/pages.sh", run.("pages", "keep the pages cache"))
  steps = jobs["pages"]["steps"]
  keep = steps.index { |s| s["name"] == "keep the pages cache" } || steps.size
  token = steps.index { |s| s["uses"].to_s.start_with?("crazy-max/ghaction-github-runtime@") }
  File.write("#{ARGV[1]}/pages-token", (!token.nil? && token < keep).to_s)
  tag = steps[keep].to_h.dig("env", "TAG").to_s
  w = steps.find { |s| s["id"] == "pages" }["with"]
  args = w["build-args"].sub(tag, "t")
  args = "not pushed" unless w["outputs"].split(",").include?("push=true")
  File.write("#{ARGV[1]}/pages-build", " buildx build --platform #{w["platforms"]} --provenance=#{w["provenance"]} --file #{w["file"]} --build-arg #{args} --cache-from #{w["cache-from"]} #{w["context"]}\n")
' "$ROOT/.github/workflows/images.yml" "$D"

images() {
  local t="$D/run-$1-$2"
  mkdir -p "$t"
  echo 0 > "$t/buildx.rc"
  : > "$t/buildx.log"
  (
    cd "$t"
    export PATH="$D/bin:$PATH" RUNNER_TEMP="$t" CALLS="$t/calls" PUSH="$1" CACHE="$2"
    export API=true VOICE=true TAG=t IMAGE=i SOURCE=s GITHUB_SHA=s
    bash "$D/rust.sh"
  )
  for _ in $(seq 200); do [ -e "$t/images.rc" ] && break; sleep 0.1; done
  echo "rc $(cat "$t/images.rc" 2>/dev/null || echo none), $(find "$t" -name '*.json' | wc -l | tr -d ' ') digests, $(grep -c push "$t/calls") pushes, $(grep -c cache "$t/calls") cache uploads"
}
pages() { (cd "$D"; PATH="$D/bin:$PATH" CALLS="$D/calls-pages-$1" PUSH=ok CACHE="$1" TAG=t bash -e "$D/pages.sh" > /dev/null 2>&1; echo "exit $?"); }

for cache in ok hang fail; do
  images ok "$cache" > "$D/images-ok-$cache" &
  pages "$cache" > "$D/pages-$cache" &
done
images fail ok > "$D/images-fail-ok" &
wait
is_eq "the images are pushed, then their caches are kept" "$(cat "$D/images-ok-ok")" "rc 0, 3 digests, 3 pushes, 3 cache uploads"
for scope in api-image runner-image voice-image; do
  is_eq "the $scope upload repeats the build that was pushed" "$(cat "$D/run-ok-ok/calls-cache-$scope" 2>&1)" "$(cat "$D/run-ok-ok/calls-push-$scope" 2>/dev/null || echo "no push")"
done
is_eq "a cache upload that hangs is stopped and the images go out" "$(cat "$D/images-ok-hang")" "rc 0, 3 digests, 3 pushes, 3 cache uploads"
is_eq "a cache upload that fails does not fail the images" "$(cat "$D/images-ok-fail")" "rc 0, 3 digests, 3 pushes, 3 cache uploads"
is_eq "a push that fails still fails the run, and keeps no cache" "$(cat "$D/images-fail-ok")" "rc 1, 0 digests, 3 pushes, 0 cache uploads"
is_eq "the pages upload repeats the build that was pushed" "$(cat "$D/calls-pages-ok-cache-pages" 2>&1)" "$(cat "$D/pages-build")"
is_eq "the pages upload is given its cache token first" "$(cat "$D/pages-token")" "true"
is_eq "the pages cache is kept" "$(cat "$D/pages-ok" "$D/calls-pages-ok" 2>/dev/null)" "exit 0
cache"
is_eq "a pages cache that hangs is stopped and the step passes" "$(cat "$D/pages-hang")" "exit 0"
is_eq "a pages cache that fails does not fail the step" "$(cat "$D/pages-fail")" "exit 0"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
