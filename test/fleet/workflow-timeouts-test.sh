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

pushes() {
  ruby -ryaml -e '
    abort "no workflows" if ARGV.empty?
    ARGV.each do |path|
      doc = YAML.parse_file(path)
      doc = doc.to_ruby if doc
      jobs = doc["jobs"] if doc.is_a?(Hash)
      abort "#{path}: no jobs" unless jobs.is_a?(Hash) && !jobs.empty?
      jobs.each do |name, job|
        (job["steps"] || []).each do |step|
          found = []
          with = step["with"] || {}
          if step["uses"].to_s.start_with?("docker/build-push-action@") && (with["push"].to_s == "true" || with["outputs"].to_s.include?("push=true"))
            found << "nothing stops it"
          end
          step["run"].to_s.gsub(/\\\n/, " ").lines.grep(/docker buildx build .*(--push|push=true)/).each do |line|
            limit = line[/\A\s*(?:if )?timeout -k \d+ (\d+) docker /, 1].to_i
            found << (limit.zero? ? "nothing stops it" : limit < 125 ? "stopped too early" : "capped")
          end
          found.each { |why| puts "#{why == "capped" ? "ok" : "bad"} #{File.basename(path)} #{name} #{why}" }
        end
      end
    end
  ' "$@"
}

builds() {
  ruby -ryaml -e '
    abort "no workflows" if ARGV.empty?
    ARGV.each do |path|
      doc = YAML.parse_file(path)
      doc = doc.to_ruby if doc
      jobs = doc["jobs"] if doc.is_a?(Hash)
      abort "#{path}: no jobs" unless jobs.is_a?(Hash) && !jobs.empty?
      jobs.each do |name, job|
        (job["steps"] || []).each do |step|
          called = step["name"] || "a step"
          puts "bad #{File.basename(path)} #{name} #{called}: nothing stops it" if step["uses"].to_s.start_with?("docker/build-push-action@")
          step["run"].to_s.gsub(/\\\n/, " ").lines.grep(/docker (?:buildx )?build |docker run .*cargo build/).each do |line|
            next if line =~ /--cache-to|--push|push=true/
            cargo = line.include?("cargo build")
            limit = line[/\A\s*(?:if )?timeout -k \d+ (\d+|"\$\(\([^"]*\)\)") docker /, 1].to_s.scan(/\d+/).map(&:to_i).max.to_i
            wrong = []
            wrong << "nothing stops it" if limit.zero?
            wrong << "stopped too early" if limit.between?(1, cargo ? 499 : 239)
            wrong << "stopped too late" if limit > (cargo ? 600 : 300)
            wrong << "the program outlives its limit" if cargo && !line.include?(" --init ")
            puts "#{wrong.empty? ? "ok" : "bad"} #{File.basename(path)} #{name} #{called}: #{wrong.empty? ? "capped" : wrong.join(", ")}"
          end
        end
      end
    end
  ' "$@"
}

build_fixture() {
  cat > "$D/$1.yml"
  builds "$D/$1.yml" 2>/dev/null || echo unreadable
}

checkouts() {
  ruby -ryaml -e '
    ARGV.each do |path|
      doc = YAML.parse_file(path)
      doc = doc.to_ruby if doc
      jobs = doc["jobs"] if doc.is_a?(Hash)
      abort "#{path}: no jobs" unless jobs.is_a?(Hash) && !jobs.empty?
      jobs.each do |name, job|
        steps = job["steps"] || []
        checkout = ->(s) { s && s["uses"].to_s.start_with?("actions/checkout@") }
        at = 0
        while at < steps.size
          first = steps[at]
          at += 1
          next unless checkout.(first)
          failed = "steps.#{first["id"]}.outcome != \x27success\x27"
          stop = steps[at] unless checkout.(steps[at])
          again = steps[at + (stop ? 1 : 0)]
          again = nil unless checkout.(again) && again["if"] == failed
          wrong = []
          wrong << "nothing stops it" unless first["timeout-minutes"].is_a?(Integer) && first["timeout-minutes"].between?(1, 2)
          wrong << "its failure ends the job" unless first["continue-on-error"] == true
          if again.nil?
            wrong << "no second try"
          else
            at += stop ? 2 : 1
            wrong << "the second try gets something else" unless again.values_at("uses", "with") == first.values_at("uses", "with")
            wrong << "a failed second try is let through" if again.key?("continue-on-error")
            wrong << "the second try stops too early or never" unless again["timeout-minutes"].is_a?(Integer) && again["timeout-minutes"].between?(7, 10)
            wrong << "the first try is still running" unless stop && stop["if"] == failed && stop["run"].to_s.include?("kill -9") && stop["continue-on-error"] == true
          end
          puts "#{wrong.empty? ? "ok" : "bad"} #{File.basename(path)} #{name} #{wrong.empty? ? "tried twice" : wrong.join(", ")}"
        end
      end
    end
  ' "$@"
}

checkout_fixture() {
  cat > "$D/$1.yml"
  checkouts "$D/$1.yml" 2>/dev/null || echo unreadable
}

push_fixture() {
  cat > "$D/$1.yml"
  pushes "$D/$1.yml" 2>/dev/null || echo unreadable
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

echo "the image upload check itself"
is_eq "an upload that nothing stops is caught" "$(push_fixture free <<'YML'
jobs:
  a:
    steps:
      - uses: docker/build-push-action@v6
        with:
          outputs: type=image,push=true
      - uses: docker/build-push-action@v6
        with:
          push: true
      - run: |
          docker buildx build \
            --output "$image,push=true" .
          docker buildx build --push .
YML
)" "bad free.yml a nothing stops it
bad free.yml a nothing stops it
bad free.yml a nothing stops it
bad free.yml a nothing stops it"
is_eq "a limit under the slowest upload that still came through is caught" "$(push_fixture early <<'YML'
jobs:
  a:
    steps:
      - run: timeout -k 5 60 docker buildx build --push .
YML
)" "bad early.yml a stopped too early"
is_eq "a build that uploads nothing is not counted as an upload, the upload after it is" "$(push_fixture split <<'YML'
jobs:
  a:
    steps:
      - uses: docker/build-push-action@v6
        with:
          outputs: type=image,push=false
      - run: |
          docker buildx build --output "$image,push=false" .
          if timeout -k 5 150 docker buildx build \
            --output "$image,push=true" .; then exit 0; fi
YML
)" "ok split.yml a capped"

echo "every image upload"
if out="$(pushes ${files[@]+"${files[@]}"} 2>&1)"; then
  while read -r verdict file job why; do
    [ -n "$verdict" ] || continue
    if [ "$verdict" = ok ]; then ok "$file: $job stops an image upload that hangs"; else bad "$file: $job, image upload: $why"; fi
  done <<< "$out"
else
  bad "$out"
fi

echo "the build check itself"
is_eq "a build that nothing stops is caught, also when its upload has a limit" "$(build_fixture unstopped <<'YML'
jobs:
  a:
    timeout-minutes: 20
    steps:
      - uses: docker/build-push-action@v6
        timeout-minutes: 5
      - name: images
        run: |
          docker buildx build --output "$image,push=false" . || exit 1
          timeout -k 5 150 docker buildx build --output "$image,push=true" .
      - name: compile
        run: |
          docker run --rm -v "$PWD:/src" \
            rust cargo build --release
YML
)" "bad unstopped.yml a a step: nothing stops it
bad unstopped.yml a images: nothing stops it
bad unstopped.yml a compile: nothing stops it, the program outlives its limit"
is_eq "a limit under the slowest honest build, or far over it, is caught" "$(build_fixture range <<'YML'
jobs:
  a:
    steps:
      - name: early
        run: |
          timeout -k 5 150 docker buildx build --output "$image,push=false" .
          timeout -k 5 300 docker run --rm --init rust cargo build
      - name: late
        run: |
          timeout -k 5 900 docker buildx build --output "$image,push=false" .
          timeout -k 5 "$((900 - SECONDS))" docker run --rm --init rust cargo build
YML
)" "bad range.yml a early: stopped too early
bad range.yml a early: stopped too early
bad range.yml a late: stopped too late
bad range.yml a late: stopped too late"
is_eq "a build with a limit of its own passes" "$(build_fixture stopped <<'YML'
jobs:
  a:
    steps:
      - name: both
        run: |
          if timeout -k 5 300 docker buildx build \
            --output "$image,push=false" .; then exit 0; fi
          timeout -k 5 "$((600 - SECONDS))" docker run --rm --init rust cargo build
YML
)" "ok stopped.yml a both: capped
ok stopped.yml a both: capped"

echo "every build of a release"
if out="$(builds "$ROOT/.github/workflows/images.yml" 2>&1)" && [ "$(grep -c . <<< "$out")" -ge 3 ]; then
  while read -r verdict file job why; do
    if [ "$verdict" = ok ]; then ok "$file: $job, $why"; else bad "$file: $job, $why"; fi
  done <<< "$out"
else
  bad "fewer than 3 builds in images.yml: $out"
fi

echo "the checkout check itself"
is_eq "a checkout that nothing stops is caught, also beside one that is tried twice" "$(checkout_fixture once <<'YML'
jobs:
  a:
    steps:
      - uses: actions/checkout@v4
      - run: make
  b:
    steps:
      - &first
        id: files
        timeout-minutes: 1
        continue-on-error: true
        uses: actions/checkout@v4
        with: &with
          fetch-depth: 0
      - if: steps.files.outcome != 'success'
        continue-on-error: true
        run: kill -9 1
      - if: steps.files.outcome != 'success'
        timeout-minutes: 8
        uses: actions/checkout@v4
        with: *with
      - run: make
YML
)" "bad once.yml a nothing stops it, its failure ends the job, no second try
ok once.yml b tried twice"
is_eq "a limit alone is caught: it turns a slow release into a failed one" "$(checkout_fixture alone <<'YML'
jobs:
  a:
    steps:
      - uses: actions/checkout@v4
        timeout-minutes: 1
YML
)" "bad alone.yml a its failure ends the job, no second try"
is_eq "a second try that is different, early, let through or beside the first is caught" "$(checkout_fixture weak <<'YML'
jobs:
  a:
    steps:
      - id: files
        timeout-minutes: 1
        continue-on-error: true
        uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - if: steps.files.outcome != 'success'
        timeout-minutes: 1
        continue-on-error: true
        uses: actions/checkout@v4
YML
)" "bad weak.yml a the second try gets something else, a failed second try is let through, the second try stops too early or never, the first try is still running"

echo "every checkout of a release"
if out="$(checkouts "$ROOT/.github/workflows/images.yml" 2>&1)" && [ -n "$out" ]; then
  while read -r verdict file job why; do
    if [ "$verdict" = ok ]; then ok "$file: $job stops a checkout that hangs and tries again"; else bad "$file: $job, checkout: $why"; fi
  done <<< "$out"
else
  bad "no checkout in images.yml: $out"
fi

echo "images.yml after a checkout that hung"
ruby -ryaml -e '
  steps = YAML.parse_file(ARGV[0]).to_ruby["jobs"].values.flat_map { |j| j["steps"] }.select { |s| s["run"].to_s.include?("/proc/") }
  abort "no step stops it" if steps.empty?
  abort "the jobs differ" if steps.uniq.size > 1
  File.write(ARGV[1], steps[0]["run"])
' "$ROOT/.github/workflows/images.yml" "$D/stop.sh" 2> "$D/stop-said" || true
if [ ! -s "$D/stop.sh" ]; then
  bad "the first try is stopped before the second ($(cat "$D/stop-said"))"
elif [ ! -e /proc/self/cwd ]; then
  echo "  skip the stop itself: it needs /proc"
else
  mkdir -p "$D/work" "$D/elsewhere" "$D/other"
  ln -s "$D/work" "$D/link"
  mkfifo "$D/never"
  exec 8<> "$D/never"
  waits() { (cd "$1" && shift && exec "$@" <&8 > /dev/null 2>&1) & }
  waits "$D/work" git hash-object --stdin; hung=$!
  waits "$D/elsewhere" git hash-object --stdin; elsewhere=$!
  waits "$D/work" cat; other=$!
  sleep 1
  alive() { if kill -0 "$1" 2>/dev/null; then echo runs; else echo gone; fi; }
  is_eq "before the stop all three run" "$(alive "$hung") $(alive "$elsewhere") $(alive "$other")" "runs runs runs"
  rc=0
  (cd "$D/other" && GITHUB_WORKSPACE="$D/link" bash -e "$D/stop.sh") > "$D/stop-said" 2>&1 || rc=$?
  for _ in $(seq 30); do kill -0 "$hung" 2>/dev/null || break; sleep 0.1; done
  is_eq "the git of the first try is stopped, and nothing else" "exit $rc, $(alive "$hung") $(alive "$elsewhere") $(alive "$other")" "exit 0, gone runs runs"
  rc=0
  (cd "$D/other" && GITHUB_WORKSPACE='' bash -e "$D/stop.sh") > "$D/stop-said" 2>&1 || rc=$?
  is_eq "with nothing left to stop the step passes" "exit $rc, $(alive "$elsewhere") $(alive "$other")" "exit 0, runs runs"
  kill "$hung" "$elsewhere" "$other" 2>/dev/null || true
  { wait "$hung" "$elsewhere" "$other" || true; } 2>/dev/null
  exec 8>&-
fi

echo "images.yml with a build or an upload that does not work"
mkdir -p "$D/bin"
cat > "$D/bin/docker" <<'SH2'
#!/usr/bin/env bash
if [ "$1" = pull ]; then
  echo "$*" >> "$CALLS"
  case "$3" in rust:*) ;; *) exit 0 ;; esac
  tries="$(grep -c '^pull -q rust:' "$CALLS")"
  case "$PULL" in
    hang) exec "$REAL_SLEEP" 10 ;;
    hang-once) [ "$tries" -gt 1 ] || exec "$REAL_SLEEP" 10 ;;
  esac
  exit 0
fi
if [ "$1" = run ]; then
  echo "$*" >> "$CALLS"
  [ "$BUILD" != hang ] || exec "$REAL_SLEEP" 10
  mkdir -p target/release
  echo built > "target/release/${!#}"
  exit 0
fi
meta=""; cache=""; push=""; image=""; same=""; scope=""
while [ $# -gt 0 ]; do
  case "$1" in
    --metadata-file) meta="$2"; shift ;;
    --cache-to) cache="$2"; shift ;;
    --output) image="${2%,push=*}"; case ",$2," in *,push=true,*) push=1 ;; esac; shift ;;
    --cache-from) scope="${2##*scope=}"; same="$same $1 $2"; shift ;;
    *) same="$same $1" ;;
  esac
  shift
done
[ -z "$push" ] || echo "$same" > "$CALLS-push-$scope"
[ -z "$image" ] || [ -n "$push" ] || { echo build >> "$CALLS"; echo "$same" > "$CALLS-build-$scope"; }
[ -z "$image" ] || echo "$image" >> "$CALLS-image-$scope"
if [ -n "$image" ] && [ -z "$push" ]; then
  echo build >> "$CALLS-builds-$scope"
  tries="$(wc -l < "$CALLS-builds-$scope" | tr -d ' ')"
  case "${BUILD:-ok}" in
    hang) exec "$REAL_SLEEP" 10 ;;
    hang-once) [ "$tries" -gt 1 ] || exec "$REAL_SLEEP" 10 ;;
    fail-once) [ "$tries" -gt 1 ] || exit 1 ;;
    fail) exit 1 ;;
  esac
fi
[ -z "$cache" ] || echo "$same" > "$CALLS-cache-$scope"
case "$cache" in ""|"type=gha,scope=$scope,mode=max,"*) ;; *) echo "$cache" >> "$CALLS-cache-$scope" ;; esac
[ -z "$cache" ] || [ -z "$meta" ] || echo "writes $meta" >> "$CALLS-cache-$scope"
if [ -n "$push" ]; then
  echo push >> "$CALLS"
  echo push >> "$CALLS-tries-$scope"
  tries="$(wc -l < "$CALLS-tries-$scope" | tr -d ' ')"
  case "$PUSH" in
    hang) [ -z "$meta" ] || echo '{"containerimage.digest":"sha256:cut"}' > "$meta"; exec "$REAL_SLEEP" 60 ;;
    hang-once) [ "$tries" -gt 1 ] || { [ -z "$meta" ] || echo '{"containerimage.digest":"sha256:cut"}' > "$meta"; exec "$REAL_SLEEP" 60; } ;;
    fail-once) [ "$tries" -gt 1 ] || exit 1 ;;
    fail) exit 1 ;;
    none) echo '{}' > "$meta"; exit 0 ;;
  esac
fi
if [ -n "$cache" ]; then
  echo cache >> "$CALLS"
  case "$CACHE" in
    hang) exec "$REAL_SLEEP" 60 ;;
    fail) exit 1 ;;
  esac
fi
[ -z "$meta" ] || echo '{"containerimage.digest":"sha256:1"}' > "$meta"
SH2
cat > "$D/bin/timeout" <<'SH2'
#!/bin/sh
case "$*" in
  *" pull -q rust:"*) what=pull ;;
  *push=true*) what=push ;;
  *push=false*) what=build ;;
  *--cache-to*) what=cache ;;
  *) what=compile ;;
esac
scope="$(printf '%s' "$*" | sed -n 's/.*scope=\([a-z-]*\).*/-\1/p')"
echo $(($2 + $3)) >> "$CALLS-seconds-$what$scope"
shift 3
exec "$REAL_TIMEOUT" -k 1 2 "$@"
SH2
printf '#!/bin/sh\necho "$1" >> "$CALLS-waits"\n' > "$D/bin/sleep"
chmod +x "$D/bin"/*
REAL_SLEEP="$(command -v sleep)"
REAL_TIMEOUT="$(command -v timeout)"
export REAL_SLEEP REAL_TIMEOUT
ruby -ryaml -e '
  jobs = YAML.parse_file(ARGV[0]).to_ruby["jobs"]
  run = ->(job, name) { jobs[job]["steps"].find { |s| s["name"] == name }.to_h["run"] || "exit 99" }
  File.write("#{ARGV[1]}/rust.sh", run.("rust", "start images"))
  File.write("#{ARGV[1]}/pages.sh", run.("pages", "keep the pages cache"))
  File.write("#{ARGV[1]}/pages-push.sh", run.("pages", "push the pages"))
  File.write("#{ARGV[1]}/pages-build.sh", run.("pages", "build the pages"))
  File.write("#{ARGV[1]}/compile.sh", run.("rust", "compile"))
  File.write("#{ARGV[1]}/warm.sh", run.("rust", "warm"))
  File.write("#{ARGV[1]}/digest-step", "#{jobs["pages"]["outputs"]["pages"]} #{jobs["pages"]["steps"].find { |s| s["id"] == "pages" }.to_h["name"]}")
  waits = jobs["rust"]["steps"].find { |s| s["id"] == "images" }["run"][/seq (\d+)\)/, 1]
  File.write("#{ARGV[1]}/room", "#{waits} #{jobs["rust"]["timeout-minutes"] * 60} #{jobs["pages"]["timeout-minutes"] * 60}\n")
  steps = jobs["pages"]["steps"]
  keep = steps.index { |s| s["name"] == "keep the pages cache" } || steps.size
  push = steps.index { |s| s["name"] == "push the pages" } || keep
  make = steps.index { |s| s["name"] == "build the pages" } || steps.size
  File.write("#{ARGV[1]}/pages-order", (make < push && push < keep).to_s)
  works = jobs["rust"]["steps"].select { |s| ["warm", "compile", "start images", "images"].include?(s["name"]) } + [steps[make], steps[push]].compact
  File.write("#{ARGV[1]}/step-keys", "#{works.size} #{works.flat_map(&:keys) & %w[timeout-minutes continue-on-error]}")
  token = steps.index { |s| s["uses"].to_s.start_with?("crazy-max/ghaction-github-runtime@") }
  File.write("#{ARGV[1]}/pages-token", (!token.nil? && token < [make, push, keep].min).to_s)
  File.write("#{ARGV[1]}/pages-env", (!steps[make].to_h["env"].nil? && steps[make].to_h["env"] == steps[push].to_h["env"]).to_s)
' "$ROOT/.github/workflows/images.yml" "$D"

images() {
  local t="$D/run-$1-$2${3:+-$3}"
  mkdir -p "$t"
  echo 0 > "$t/buildx.rc"
  : > "$t/buildx.log"
  (
    cd "$t"
    export PATH="$D/bin:$PATH" RUNNER_TEMP="$t" CALLS="$t/calls" PUSH="$1" CACHE="$2" BUILD="${3:-ok}"
    export API=true VOICE=true TAG=t IMAGE=i SOURCE=s GITHUB_SHA=s
    bash "$D/rust.sh"
  )
  for _ in $(seq 200); do [ -e "$t/images.rc" ] && break; sleep 0.1; done
  echo "rc $(cat "$t/images.rc" 2>/dev/null || echo none), $(find "$t" -name '*.json' | wc -l | tr -d ' ') digests, $(grep -c push "$t/calls") pushes, $(grep -c cache "$t/calls") cache uploads"
}
pages_build() {
  local t="$D/pages-build-$1" rc=0
  mkdir -p "$t"
  (
    cd "$t"
    export PATH="$D/bin:$PATH" RUNNER_TEMP="$t" CALLS="$t/calls" PUSH=ok CACHE=ok BUILD="$1"
    export TAG=t IMAGE=i SOURCE=s GITHUB_SHA=c
    bash -e "$D/pages-build.sh" > "$t/out" 2>&1
  ) || rc=$?
  echo "exit $rc, $(grep -c build "$t/calls" 2>/dev/null) builds, $(grep -c push "$t/calls" 2>/dev/null) pushes"
}
compile() {
  local t="$D/compile-$1-$2" rc=0
  mkdir -p "$t/home"
  [ "$2" = 1 ] || echo done > "$t/pull.done"
  (
    cd "$t"
    export PATH="$D/bin:$PATH" RUNNER_TEMP="$t" HOME="$t/home" CALLS="$t/calls" BUILD="$1" API=true VOICE=true
    { echo "SECONDS=$2"; cat "$D/compile.sh"; } > "$t/compile.sh"
    bash -e "$t/compile.sh" > "$t/out" 2>&1
  ) || rc=$?
  echo "$([ "$rc" = 0 ] && echo done || echo failed), $(grep -c '^run ' "$t/calls" 2>/dev/null) programs, $(find "$t/bin" -type f 2>/dev/null | wc -l | tr -d ' ') kept"
}
warm() {
  local t="$D/warm-run-$1"
  mkdir -p "$t"
  (
    cd "$t"
    export PATH="$D/bin:$PATH" RUNNER_TEMP="$t" CALLS="$t/calls" PULL="$1"
    bash -e "$D/warm.sh" > "$t/out" 2>&1
  )
  for _ in $(seq 200); do [ -e "$t/pull.done" ] && [ -e "$t/buildx.rc" ] && break; sleep 0.1; done
  echo "$(cat "$t/pull.done" 2>/dev/null || echo "never ends"), $(grep -c '^pull -q rust:' "$t/calls") pulls"
}
pages_push() {
  local t="$D/pages-push-$1" rc=0
  mkdir -p "$t"
  : > "$t/output"
  (
    cd "$t"
    export PATH="$D/bin:$PATH" RUNNER_TEMP="$t" GITHUB_OUTPUT="$t/output" CALLS="$t/calls" PUSH="$1" CACHE=ok
    export TAG=t IMAGE=i SOURCE=s GITHUB_SHA=c
    bash -e "$D/pages-push.sh" > "$t/out" 2>&1
  ) || rc=$?
  echo "exit $rc, $(grep -c push "$t/calls" 2>/dev/null) pushes, $(cat "$t/output")"
}
total() { { cat "$1" 2>/dev/null || true; } | awk '{ s += $1 } END { print s + 0 }'; }
pages() { (cd "$D"; PATH="$D/bin:$PATH" CALLS="$D/calls-pages-$1" PUSH=ok CACHE="$1" TAG=t bash -e "$D/pages.sh" > /dev/null 2>&1; echo "exit $?"); }

for cache in ok hang fail; do
  images ok "$cache" > "$D/images-ok-$cache" &
  pages "$cache" > "$D/pages-$cache" &
done
for push in fail none hang hang-once fail-once; do images "$push" ok > "$D/images-$push-ok" & done
for build in hang hang-once fail fail-once; do
  images ok ok "$build" > "$D/images-build-$build" &
done
for build in ok hang hang-once fail fail-once; do pages_build "$build" > "$D/pages-build-$build.said" & done
compile ok 0 > "$D/compile-ok" &
compile hang 0 > "$D/compile-hang" &
compile ok 590 > "$D/compile-late" &
compile ok 600 > "$D/compile-over" &
compile ok 1 > "$D/compile-early" &
for pull in ok hang hang-once; do warm "$pull" > "$D/warm-$pull" & done
for push in ok fail none hang hang-once fail-once; do pages_push "$push" > "$D/pages-push-$push.said" & done
wait
is_eq "the images are pushed, then their caches are kept" "$(cat "$D/images-ok-ok")" "rc 0, 3 digests, 3 pushes, 3 cache uploads"
for scope in api-image runner-image voice-image; do
  is_eq "the $scope upload repeats the build that was pushed" "$(cat "$D/run-ok-ok/calls-cache-$scope" 2>&1)" "$(cat "$D/run-ok-ok/calls-push-$scope" 2>/dev/null || echo "no push")"
done
is_eq "a cache upload that hangs is stopped and the images go out" "$(cat "$D/images-ok-hang")" "rc 0, 3 digests, 3 pushes, 3 cache uploads"
is_eq "a cache upload that fails does not fail the images" "$(cat "$D/images-ok-fail")" "rc 0, 3 digests, 3 pushes, 3 cache uploads"
is_eq "an upload that hangs is stopped and tried again" "$(cat "$D/images-hang-once-ok")" "rc 0, 3 digests, 6 pushes, 3 cache uploads"
is_eq "an upload that fails is tried again" "$(cat "$D/images-fail-once-ok")" "rc 0, 3 digests, 6 pushes, 3 cache uploads"
is_eq "an upload that hangs every time fails the run after 3 tries, with no digest and no cache" "$(cat "$D/images-hang-ok")" "rc 1, 0 digests, 9 pushes, 0 cache uploads"
is_eq "an upload that fails every time does too" "$(cat "$D/images-fail-ok")" "rc 1, 0 digests, 9 pushes, 0 cache uploads"
is_eq "an upload that names no digest is not taken for a good one" "$(cat "$D/images-none-ok")" "rc 1, 0 digests, 9 pushes, 0 cache uploads"
is_eq "nor is one of the pages" "$(cat "$D/pages-push-none.said")" "exit 1, 3 pushes, "
is_eq "a digest that a stopped try left behind is not used" "$(cat "$D"/run-hang-once-ok/*.json | sort | uniq -c | tr -s ' ')" ' 3 {"containerimage.digest":"sha256:1"}'
for name in api:api-image slots-runner:runner-image voice:voice-image; do
  scope="${name#*:}"
  is_eq "the $scope is built first, then uploaded as the very same build" "$(cat "$D/run-hang-once-ok/calls-build-$scope" 2>&1)" "$(cat "$D/run-hang-once-ok/calls-push-$scope" 2>/dev/null || echo "no push")"
  is_eq "every try of the $scope names the same image" "$(sort -u "$D/run-hang-once-ok/calls-image-$scope")" "type=image,name=i-${name%:*},push-by-digest=true,name-canonical=true"
done
is_eq "each image is built once, however often its upload is tried" "$(grep -c build "$D/run-hang-ok/calls")" 3
is_eq "a build that hangs is stopped and tried again, and the images go out" "$(cat "$D/images-build-hang-once")" "rc 0, 3 digests, 3 pushes, 3 cache uploads"
is_eq "a build that fails is tried again" "$(cat "$D/images-build-fail-once")" "rc 0, 3 digests, 3 pushes, 3 cache uploads"
is_eq "a build that hangs every time fails the run, with nothing uploaded" "$(cat "$D/images-build-hang")" "rc 1, 0 digests, 0 pushes, 0 cache uploads"
is_eq "a build that fails every time does too" "$(cat "$D/images-build-fail")" "rc 1, 0 digests, 0 pushes, 0 cache uploads"
is_eq "each image gets two tries, and no more" "$(grep -c build "$D/run-ok-ok-hang-once/calls") $(grep -c build "$D/run-ok-ok-hang/calls") $(grep -c build "$D/run-ok-ok-fail/calls")" "6 6 6"
is_eq "the log says which build did not finish" "$(grep -c "build did not finish" "$D/run-ok-ok-hang-once/api.log")" 1
is_eq "the pages are built once when nothing is wrong" "$(cat "$D/pages-build-ok.said")" "exit 0, 1 builds, 0 pushes"
is_eq "a pages build that hangs is stopped and tried again" "$(cat "$D/pages-build-hang-once.said")" "exit 0, 2 builds, 0 pushes"
is_eq "a pages build that fails is tried again" "$(cat "$D/pages-build-fail-once.said")" "exit 0, 2 builds, 0 pushes"
is_eq "a pages build that hangs every time fails after 2 tries" "$(cat "$D/pages-build-hang.said")" "exit 1, 2 builds, 0 pushes"
is_eq "a pages build that fails every time does too" "$(cat "$D/pages-build-fail.said")" "exit 1, 2 builds, 0 pushes"
is_eq "the rust image is fetched once when nothing is wrong" "$(cat "$D/warm-ok")" "done, 1 pulls"
is_eq "a slow rust image is stopped and fetched again" "$(cat "$D/warm-hang-once")" "done, 2 pulls"
is_eq "a rust image that never comes does not keep the compile waiting" "$(cat "$D/warm-hang")" "done, 2 pulls"
is_eq "the compile gives the rust image time for both tries, then goes on by itself" "$(cat "$D/compile-early"), $([ "$(total "$D/compile-ok-1/calls-waits")" -ge "$(($(total "$D/warm-run-hang/calls-seconds-pull") + 2))" ] && echo "long enough" || echo "too short")" "done, 2 programs, 2 kept, long enough"
is_eq "no step that builds has a second limit that cuts it short, or may fail unseen" "$(cat "$D/step-keys")" "6 []"
is_eq "the pages are built, then uploaded, then their cache is kept" "$(cat "$D/pages-order")" true
is_eq "both programs are compiled" "$(cat "$D/compile-ok")" "done, 2 programs, 2 kept"
is_eq "a compile that hangs is stopped and fails the step" "$(cat "$D/compile-hang")" "failed, 1 programs, 0 kept"
late="$(head -1 "$D/compile-ok-590/calls-seconds-compile" 2>/dev/null || echo 0)"
is_eq "a program gets what is left of the 600 s" "$([ "$late" -ge 10 ] && [ "$late" -le 15 ] && echo yes || echo "no, $late s")" yes
is_eq "with nothing left it gets a second, never no limit" "$(head -1 "$D/compile-ok-600/calls-seconds-compile" 2>/dev/null || echo none)" 6
is_eq "the pages are uploaded and their digest is handed on" "$(cat "$D/pages-push-ok.said")" "exit 0, 1 pushes, digest=sha256:1"
is_eq "a pages upload that hangs is stopped and tried again" "$(cat "$D/pages-push-hang-once.said")" "exit 0, 2 pushes, digest=sha256:1"
is_eq "a pages upload that fails is tried again" "$(cat "$D/pages-push-fail-once.said")" "exit 0, 2 pushes, digest=sha256:1"
is_eq "a pages upload that hangs every time fails after 3 tries, with no digest" "$(cat "$D/pages-push-hang.said")" "exit 1, 3 pushes, "
is_eq "a pages upload that fails every time does too" "$(cat "$D/pages-push-fail.said")" "exit 1, 3 pushes, "
is_eq "the release reads the digest of the step that uploads" "$(cat "$D/digest-step")" '${{ steps.pages.outputs.digest }} push the pages'
is_eq "the pages upload is the very build that was made before it" "$(cat "$D/pages-push-ok/calls-push-pages" 2>&1)" "$(cat "$D/pages-build-ok/calls-build-pages" 2>/dev/null || echo "no build")"
is_eq "and goes to the same image" "$(cat "$D/pages-push-ok/calls-image-pages" 2>&1)" "$(cat "$D/pages-build-ok/calls-image-pages" 2>/dev/null || echo "no build")"
is_eq "both are told the same names" "$(cat "$D/pages-env")" true

read -r room rust_job pages_job < "$D/room"
builder=240 before=430 beside=90
built="$(total "$D/run-ok-ok-hang/calls-seconds-build-api-image")"
built=$((built + $(total "$D/run-ok-ok-hang/calls-waits") / 3))
tries="$(total "$D/run-hang-ok/calls-seconds-push-api-image")"
tries=$((tries + $(total "$D/run-hang-ok/calls-waits") / 3))
cache="$(total "$D/run-ok-hang/calls-seconds-cache-api-image")"
compile="$(total "$D/compile-hang-0/calls-seconds-compile")"
all=$((builder + built + tries + cache))
if [ "$built" -ge 480 ] && [ "$tries" -ge 375 ] && [ "$all" -le "$room" ]; then ok "all the tries fit in the wait for the images ($all of $room s)"; else bad "the builds take $built s, the uploads $tries s and with the rest $all of $room s"; fi
if [ $((before + room)) -le "$rust_job" ]; then ok "the wait for the images fits in its job"; else bad "$before s before the wait and the $room s of it are more than $rust_job s"; fi
all=$((beside + compile + built + tries + cache))
if [ "$compile" -ge 500 ] && [ "$all" -le "$rust_job" ]; then ok "the longest compile and all the tries fit in the job ($all of $rust_job s)"; else bad "the compile may take $compile s and with the rest $all of $rust_job s"; fi
built=$(($(total "$D/pages-build-hang/calls-seconds-build-pages") + $(total "$D/pages-build-hang/calls-waits")))
tries=$(($(total "$D/pages-push-hang/calls-seconds-push-pages") + $(total "$D/pages-push-hang/calls-waits")))
all=$((before + built + tries + cache))
if [ "$built" -ge 480 ] && [ "$tries" -ge 375 ] && [ "$all" -le "$pages_job" ]; then ok "all the tries fit in the pages job ($all of $pages_job s)"; else bad "the pages builds take $built s, the uploads $tries s and with the rest $all of $pages_job s"; fi
is_eq "the pages cache repeats the build that was pushed, without its labels" "$(cat "$D/calls-pages-ok-cache-pages" 2>&1)" "$(sed -E 's/ --label [^ ]+//g' "$D/pages-push-ok/calls-push-pages" 2>/dev/null || echo "no push")"
is_eq "the pages build and both uploads are given the cache token first" "$(cat "$D/pages-token")" "true"
is_eq "the pages cache is kept" "$(cat "$D/pages-ok" "$D/calls-pages-ok" 2>/dev/null)" "exit 0
cache"
is_eq "a pages cache that hangs is stopped and the step passes" "$(cat "$D/pages-hang")" "exit 0"
is_eq "a pages cache that fails does not fail the step" "$(cat "$D/pages-fail")" "exit 0"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
