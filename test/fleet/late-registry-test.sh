#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FLOW="${FLOW:-$ROOT/.github/workflows/images.yml}"
STEP_BASH="${STEP_BASH:-$(command -v bash)}"
PASS=0
FAIL=0
D="$(mktemp -d)"
trap 'rm -rf "${D:?}"' EXIT

if [ "$("$STEP_BASH" -c 'echo "${BASH_VERSINFO[0]}"')" -lt 4 ]; then
  echo "the release step needs bash 4 or newer: set STEP_BASH to one"
  exit 1
fi

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }
has() { if grep -qF -- "$2" "$D/out"; then ok "$1"; else bad "$1 (got '$(tail -1 "$D/out")')"; fi; }

mkdir -p "$D/bin" "$D/store" "$D/count"
ruby -ryaml -e '
  jobs = YAML.parse_file(ARGV[0]).to_ruby["jobs"]
  dir = ARGV[1]
  write = ->(name, step) { File.write("#{dir}/#{name}.sh", (step || {})["run"] || "exit 99") }
  write.("publish", jobs["release"]["steps"].find { |s| s["id"] == "publish" })
  write.("warm", jobs["rust"]["steps"].find { |s| s["name"] == "warm" })
  write.("builder", jobs["pages"]["steps"].find { |s| s["name"] == "fetch the builder" })
  %w[rust pages].each { |j| write.("login-#{j}", jobs[j]["steps"].find { |s| s["run"].to_s.include?("docker login") }) }
  env = jobs["release"]["steps"].find { |s| s["id"] == "publish" }["env"]
  from = lambda do |key|
    job, name = env[key].to_s.match(/\A\$\{\{ needs\.(\w+)\.outputs\.(\w+) \}\}\z/)&.captures
    job ? "#{job} #{jobs[job]["outputs"].fetch(name, "nothing")[/[\w.]+\w/]}" : "nothing"
  end
  File.write("#{dir}/wires", %w[TAG BASE BUILT_API BUILT_VOICE DIGEST_API DIGEST_RUNNER DIGEST_VOICE BASE_PAGES BUILT_PAGES DIGEST_PAGES].map { |k| "#{k} #{from.(k)}\n" }.join)
' "$FLOW" "$D"

cat > "$D/bin/crane" <<'SH2'
#!/bin/bash
set -euo pipefail
echo "$*" >> "$CALLS"
trips() {
  local n
  [ -n "${TROUBLE:-}" ] || return 1
  [[ "$1" =~ $TROUBLE ]] || return 1
  n="$(cat "$COUNT/trouble" 2>/dev/null || echo 0)"
  [ "$n" -lt "${TIMES:-1}" ] || return 1
  echo $((n + 1)) > "$COUNT/trouble"
}
unknown() { echo "Error: MANIFEST_UNKNOWN: manifest unknown" >&2; exit 1; }
digest() {
  case "$1" in
    *@*) echo "${1##*@}" ;;
    *) cat "$STORE/$(basename "$1")" 2>/dev/null || unknown ;;
  esac
}
if [ "${HOW:-}" != lost ] && trips "$*"; then
  case "${HOW:-unknown}" in
    unknown) unknown ;;
    hang) exec "$REAL_SLEEP" 60 ;;
    old) echo "sha256:old"; exit 0 ;;
    half) echo "sha256:half"; unknown ;;
  esac
fi
all="$*"
cmd="$1"; shift
case "$cmd" in
  auth) cat > /dev/null ;;
  digest) [ "$1" != --platform ] || shift 2; digest "$1" ;;
  mutate)
    from="$1"
    while [ "$1" != -t ]; do shift; done
    new="$(digest "$from")"
    echo "$new" > "$STORE/$(basename "$2")"
    if [ "${HOW:-}" = lost ] && trips "$all"; then exit 1; fi
    echo "${from%@*}@$new"
    ;;
  tag)
    new="$(digest "$1")"
    name="${1##*/}"; name="${name%%@*}"; name="${name%%:*}"
    echo "$new" > "$STORE/$name:$2"
    if [ "${HOW:-}" = lost ] && trips "$all"; then exit 1; fi
    ;;
  *) exit 1 ;;
esac
SH2
cat > "$D/bin/git" <<'SH2'
#!/bin/bash
if [ "$1" = "${GIT_TROUBLE:-}" ]; then
  n="$(cat "$COUNT/git" 2>/dev/null || echo 0)"
  echo $((n + 1)) > "$COUNT/git"
  if [ "$n" -lt "${TIMES:-1}" ]; then
    [ "${HOW:-}" != lost ] || "$REAL_GIT" "$@"
    exit 128
  fi
fi
exec "$REAL_GIT" "$@"
SH2
cat > "$D/bin/docker" <<'SH2'
#!/bin/bash
echo "$*" >> "$CALLS"
[ "$1" != login ] || [ "$(cat)" = fake ] || exit 1
case "$*" in
  ${DOCKER_TROUBLE:-nothing}*)
    n="$(cat "$COUNT/docker" 2>/dev/null || echo 0)"
    echo $((n + 1)) > "$COUNT/docker"
    [ "$n" -ge "${TIMES:-1}" ] || exit 1
    ;;
esac
SH2
printf '#!/bin/sh\necho "$1" >> "$WAITS"\n' > "$D/bin/sleep"
printf '#!/bin/sh\necho "$2 $3" >> "$LIMITS"\nshift 3\nexec "%s" -k 1 "${LIMIT:-20}" "$@"\n' "$(command -v timeout)" > "$D/bin/timeout"
chmod +x "$D/bin"/*

export REAL_GIT REAL_SLEEP
REAL_GIT="$(command -v git)"
REAL_SLEEP="$(command -v sleep)"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com

fresh() {
  rm -rf "${D:?}/origin.git" "$D/dev" "$D/store" "$D/count"
  mkdir "$D/store" "$D/count"
  git init -q --bare "$D/origin.git"
  git init -q "$D/dev"
  git -C "$D/dev" remote add origin "file://$D/origin.git"
  git -C "$D/dev" commit -q --allow-empty -m old
  git -C "$D/dev" tag v1
  git -C "$D/dev" commit -q --allow-empty -m new
  git -C "$D/dev" push -q origin HEAD:refs/heads/main v1
  SHA="$(git -C "$D/dev" rev-parse HEAD)"
  local image
  for image in api slots-runner voice pages; do
    echo sha256:base > "$D/store/nodentity-$image:v1"
    echo sha256:base > "$D/store/nodentity-$image:latest"
  done
}

run() {
  : > "$D/calls"
  : > "$D/waits"
  : > "$D/limits"
  : > "$D/output"
  rm -f "$D/count"/*
  RC=0
  (
    cd "$D/dev"
    { echo "SECONDS=${SPENT:-0}"; cat "$D/$1.sh"; } > "$D/step.sh"
    env PATH="$D/bin:$PATH" CALLS="$D/calls" WAITS="$D/waits" LIMITS="$D/limits" COUNT="$D/count" STORE="$D/store" \
      TROUBLE="${TROUBLE:-}" GIT_TROUBLE="${GIT_TROUBLE:-}" DOCKER_TROUBLE="${DOCKER_TROUBLE:-nothing}" \
      HOW="${HOW:-}" TIMES="${TIMES:-1}" LIMIT="${LIMIT:-20}" RUNNER_TEMP="$D" \
      GITHUB_SHA="$SHA" GITHUB_OUTPUT="$D/output" ACTOR=nobody TOKEN=fake REG=registry.invalid/nobody TAG="${SHA:0:7}" BASE=v1 BASE_PAGES="${BASE_PAGES:-v1}" \
      BUILT_API=true BUILT_VOICE="${BUILT_VOICE:-true}" BUILT_PAGES="${BUILT_PAGES:-true}" \
      DIGEST_API=sha256:new DIGEST_RUNNER=sha256:new DIGEST_VOICE=sha256:new DIGEST_PAGES=sha256:new \
      "$STEP_BASH" -e "$D/step.sh"
  ) > "$D/out" 2>&1 || RC=$?
}
holds() {
  local image all=""
  for image in api slots-runner voice pages; do
    all="$all $(sed 's/^sha256://' "$D/store/nodentity-$image:$1" 2>/dev/null || echo none)"
  done
  echo "${all# }"
}
tags() { git -C "$D/origin.git" tag --list 'v*' | tr '\n' ' ' | sed 's/ $//'; }
asked() { grep -cE -- "$1" "$D/calls" || true; }
total() { awk '{ n += $1 } END { print n + 0 }' "$D/waits"; }
released() {
  is_eq "$1: the run succeeds" "$RC" 0
  is_eq "$1: v2, its commit and latest are the new code on all four" "$(holds v2), $(holds "${SHA:0:7}"), $(holds latest)" "new new new new, new new new new, new new new new"
  is_eq "$1: v2 is tagged on the commit" "$(git -C "$D/origin.git" rev-parse -q --verify 'v2^{commit}' || echo none)" "$SHA"
}
stopped() {
  is_eq "$1: the run fails" "$([ "$RC" != 0 ] && echo failed || echo passed)" failed
  is_eq "$1: no version is tagged" "$(tags)" v1
  has "$1: it says what it gave up on" "::error::gave up after"
  has "$1: it names it" "$2"
}

echo "one late answer"
fresh; run publish
released "a registry that is on time"
is_eq "a registry that is on time: nothing is waited for" "$(total)" 0
late() { fresh; TROUBLE="$2" run publish; released "$1"; }
late "the tag just pushed is unknown once" '(tag|digest) registry[^ ]*/nodentity-voice:v2( |$)'
late "the commit tag is refused once" "^tag [^ ]*/nodentity-voice[:@][^ ]* [0-9a-f]{7}\$"
late "latest is refused once" "^tag [^ ]*/nodentity-voice[:@][^ ]* latest\$"
late "the built image is unknown once" "^digest --platform [^ ]* [^ ]*/nodentity-voice@"
late "the push fails once" "^mutate [^ ]*/nodentity-voice@"
for call in ls-remote push; do
  fresh; GIT_TROUBLE="$call" run publish; released "git $call fails once"
done

echo "answers that mislead"
fresh; TROUBLE='^mutate [^ ]*/nodentity-voice@' HOW=lost run publish
released "a push that arrived, its answer lost"
fresh; GIT_TROUBLE=push HOW=lost run publish
released "a version tag that arrived, its answer lost"
fresh; TROUBLE='^digest --platform [^ ]* [^ ]*/nodentity-voice@' HOW=half run publish
released "half an answer and then an error"
fresh; for i in api slots-runner voice pages; do echo sha256:old > "$D/store/nodentity-$i:v2"; done
TROUBLE='^(tag|digest) [^ ]*/nodentity-voice:v2( |$)' HOW=old run publish
released "v2 still answers with a stopped run's older code once"
fresh; TROUBLE='^digest [^ ]*/nodentity-voice:v2$' HOW=old TIMES=99 run publish
stopped "v2 keeps answering with older code" "nodentity-voice:v2"
is_eq "v2 keeps answering with older code: latest stays on all four" "$(holds latest)" "base base base base"
fresh; TROUBLE='^mutate [^ ]*/nodentity-voice@' HOW=hang LIMIT=1 run publish
released "a call that hangs once"

echo "never a right answer"
fresh; TROUBLE='^(tag|digest) [^ ]*/nodentity-voice:v2( |$)' TIMES=99 run publish
stopped "the tag stays unknown" "nodentity-voice:v2"
is_eq "the tag stays unknown: latest stays on all four" "$(holds latest)" "base base base base"
is_eq "the tag stays unknown: it is asked 5 times" "$(asked '^(tag|digest) [^ ]*/nodentity-voice:v2( |$)')" 5
is_eq "the tag stays unknown: it waits under a minute" "$([ "$(total)" -gt 0 ] && [ "$(total)" -lt 60 ] && echo yes || echo "no, $(total) s")" yes
fresh; rm "$D/store/nodentity-voice:v1"; BUILT_VOICE=false run publish
stopped "an earlier image that is missing" "nodentity-voice:v1"
is_eq "an earlier image that is missing: latest stays on all four" "$(holds latest)" "base base base base"
fresh; GIT_TROUBLE=ls-remote TIMES=99 run publish
stopped "the list of versions never comes" "ls-remote"
is_eq "the list of versions never comes: nothing is published" "$(holds v2)" "none none none none"
fresh; GIT_TROUBLE=push TIMES=99 run publish
stopped "the version tag never goes out" "refs/tags/v2"
fresh; git -C "$D/dev" push -q origin "$SHA:refs/heads/x"
git -C "$D/origin.git" tag v2 v1
TROUBLE=nothing run publish
is_eq "v2 is taken: this commit becomes v3" "$(git -C "$D/origin.git" rev-parse 'v3^{commit}') $(holds v3)" "$SHA new new new new"
fresh
cat > "$D/origin.git/hooks/pre-receive" <<SH2
#!/bin/sh
unset GIT_QUARANTINE_PATH
[ -e "$D/origin.git/refs/tags/v2" ] || cp "$D/origin.git/refs/tags/v1" "$D/origin.git/refs/tags/v2"
exit 1
SH2
chmod +x "$D/origin.git/hooks/pre-receive"
GIT_TROUBLE=none run publish
is_eq "v2 is taken while this run tries: the run fails" "$([ "$RC" != 0 ] && echo failed || echo passed)" failed
is_eq "v2 is taken while this run tries: v2 is not moved" "$(git -C "$D/origin.git" rev-parse v2)" "$(git -C "$D/origin.git" rev-parse v1)"

echo "it ends well inside the job's 20 minutes"
fresh; TROUBLE='^(tag|digest) [^ ]*/nodentity-voice:v2( |$)' TIMES=99 SPENT=301 run publish
stopped "late in the step" "nodentity-voice:v2"
is_eq "late in the step: nothing is tried twice" "$(asked '^(tag|digest) [^ ]*/nodentity-voice:v2( |$)') $(total)" "1 0"
fresh; SPENT=301 run publish
released "late in the step with a registry that is on time"
is_eq "every call has a limit of a minute or less" "$(awk '$2 > 60' "$D/limits" | wc -l | tr -d ' ') of $([ -s "$D/limits" ] && echo some || echo none)" "0 of some"

echo "the image jobs"
for job in rust pages; do
  fresh; DOCKER_TROUBLE=login run "login-$job"
  is_eq "$job: a login that fails once is tried again" "$RC $(asked '^login ghcr.io')" "0 2"
  fresh; DOCKER_TROUBLE=login TIMES=99 run "login-$job"
  is_eq "$job: a login that never works fails the job" "$RC $(asked '^login ghcr.io')" "1 5"
  is_eq "$job: the token is not in the command or the log" "$(grep -c fake "$D/calls" "$D/out" | tr '\n' ' ' | sed "s#$D/##g")" "calls:0 out:0 "
done
fresh; DOCKER_TROUBLE='pull -q moby/buildkit' run builder
is_eq "pages: the builder image is asked for again" "$RC $(asked '^pull -q moby/buildkit')" "0 2"
fresh; DOCKER_TROUBLE='pull -q moby/buildkit' TIMES=99 run builder
is_eq "pages: the builder's own pull still gets its try" "$RC" 0
rm -f "$D/buildx.rc"
fresh; DOCKER_TROUBLE='pull -q moby/buildkit' run warm
for _ in $(seq 100); do [ -s "$D/buildx.rc" ] && break; "$REAL_SLEEP" 0.1; done
is_eq "rust: the builder image is asked for again, then the builder starts" "$(cat "$D/buildx.rc" 2>/dev/null || echo none) $(asked '^pull -q moby/buildkit') $(asked '^buildx create')" "0 2 1"

echo "what the release is told"
is_eq "each job says itself what it built and what it compared with" "$(cat "$D/wires")" "TAG rust steps.meta.outputs.tag
BASE rust steps.meta.outputs.base
BUILT_API rust steps.meta.outputs.api
BUILT_VOICE rust steps.meta.outputs.voice
DIGEST_API rust steps.images.outputs.api
DIGEST_RUNNER rust steps.images.outputs.runner
DIGEST_VOICE rust steps.images.outputs.voice
BASE_PAGES pages steps.meta.outputs.base
BUILT_PAGES pages steps.meta.outputs.pages
DIGEST_PAGES pages steps.pages.outputs.digest"
fresh; echo sha256:newer > "$D/store/nodentity-pages:v0"
BUILT_VOICE=false BUILT_PAGES=false BASE_PAGES=v0 run publish
is_eq "only the pages job ran again after another release: the pages come from the version it compared with" "$RC $(holds v2)" "0 new new base newer"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
