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

mkdir -p "$D/bin" "$D/steps" "$D/store"
ruby -ryaml -e '
  job = YAML.parse_file(ARGV[0]).to_ruby.dig("jobs", "release")
  dir = ARGV[1]
  steps = job["steps"]
  last = steps.index { |s| s["id"] == "publish" } or abort "no publish step"
  steps[0..last].each_with_index { |s, i| File.write("#{dir}/#{format("%02d", i)}.sh", s["run"]) if s["run"] && !s["if"] }
  checkout = steps.find { |s| s["uses"].to_s.start_with?("actions/checkout@") } or abort "no checkout"
  File.write("#{dir}/depth", checkout.dig("with", "fetch-depth") || 1)
  File.write("#{dir}/filter", checkout.dig("with", "filter") || "")
  File.write("#{dir}/if", job["if"])
' "$FLOW" "$D/steps"
DEPTH="$(cat "$D/steps/depth")"
FILTER="$(cat "$D/steps/filter")"

cat > "$D/bin/crane" <<'SH2'
#!/bin/bash
set -euo pipefail
echo "$*" >> "$CALLS"
digest() {
  case "$1" in
    *@*) echo "${1##*@}" ;;
    *) cat "$STORE/$(basename "$1")" ;;
  esac
}
cmd="$1"; shift
case "$cmd" in
  auth) cat > /dev/null ;;
  digest) [ "$1" != --platform ] || shift 2; digest "$1" ;;
  mutate)
    from="$1"
    while [ "$1" != -t ]; do shift; done
    digest "$from" > "$STORE/$(basename "$2")"
    echo "${from%@*}@$(digest "$from")"
    ;;
  tag)
    [ -z "${BREAK_TAG:-}" ] || exit 1
    name="${1##*/}"; name="${name%%@*}"; name="${name%%:*}"
    digest "$1" > "$STORE/$name:$2"
    ;;
  *) exit 1 ;;
esac
SH2
printf '#!/bin/sh\necho "curl $*" >> "$CALLS"\nexit 1\n' > "$D/bin/curl"
printf '#!/bin/sh\n' > "$D/bin/sleep"
cp "$D/bin/curl" "$D/bin/docker"
cp "$D/bin/curl" "$D/bin/gh"
printf '#!/bin/sh\n[ -z "$BREAK_GIT" ] || [ "$1" != "$BREAK_GIT" ] || { [ -n "$BREAK_ONCE" ] && [ -e "$CALLS.broke" ]; } || { : > "$CALLS.broke"; exit 128; }\nexec "%s" "$@"\n' "$(command -v git)" > "$D/bin/git"
chmod +x "$D/bin"/*

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
git init -q --bare "$D/origin.git"
git -C "$D/origin.git" config uploadpack.allowAnySHA1InWant true
git -C "$D/origin.git" config uploadpack.allowFilter true
git init -q "$D/dev"
git -C "$D/dev" symbolic-ref HEAD refs/heads/main
git -C "$D/dev" remote add origin "file://$D/origin.git"

merge() {
  echo "$1" > "$D/dev/code"
  git -C "$D/dev" add code
  git -C "$D/dev" commit -qm "$1"
  git -C "$D/dev" push -q origin HEAD
  git -C "$D/dev" rev-parse HEAD
}

checkout() {
  local sha="$1" branch="$2"
  rm -rf "$D/run"
  git init -q "$D/run"
  git -C "$D/run" remote add origin "file://$D/origin.git"
  if [ "$DEPTH" = 0 ]; then
    git -C "$D/run" fetch -q ${FILTER:+"--filter=$FILTER"} origin '+refs/heads/*:refs/remotes/origin/*' '+refs/tags/*:refs/tags/*'
    git -C "$D/run" fetch -q --no-tags ${FILTER:+"--filter=$FILTER"} origin "+$sha:refs/remotes/origin/$branch"
  else
    git -C "$D/run" fetch -q --no-tags --depth="$DEPTH" origin "+$sha:refs/remotes/origin/$branch"
  fi
  git -C "$D/run" checkout -q -B "$branch" "refs/remotes/origin/$branch"
}

release() {
  local sha="$1" branch="${2:-main}" step
  checkout "$sha" "$branch"
  [ -z "${CUT_OFF:-}" ] || git -C "$D/run" remote set-url origin "file://$D/nowhere.git"
  [ -z "${LATE_TAG:-}" ] || git -C "$D/origin.git" tag -f "$LATE_TAG" main > /dev/null
  : > "$D/calls"
  rm -f "$D/calls.broke"
  : > "$D/output"
  : > "$D/out"
  RC=0
  for step in "$D/steps"/*.sh; do
    (
      cd "$D/run"
      env PATH="$D/bin:$PATH" CALLS="$D/calls" STORE="$D/store" BREAK_TAG="${BREAK_TAG:-}" BREAK_GIT="${BREAK_GIT:-}" BREAK_ONCE="${BREAK_ONCE:-}" \
        GITHUB_SHA="$sha" GITHUB_REF="refs/heads/$branch" GITHUB_OUTPUT="$D/output" \
        ACTOR=nobody TOKEN=fake REG=registry.invalid/nobody TAG="${sha:0:7}" BASE= BASE_PAGES= \
        BUILT_API=true BUILT_VOICE=true BUILT_PAGES=true \
        DIGEST_API="sha256:$sha" DIGEST_RUNNER="sha256:$sha" DIGEST_VOICE="sha256:$sha" DIGEST_PAGES="sha256:$sha" \
        "$STEP_BASH" -e "$step"
    ) >> "$D/out" 2>&1 || { RC=$?; break; }
  done
}

tags() { git -C "$D/origin.git" tag --list 'v*' --sort=v:refname | tr '\n' ' ' | sed 's/ $//'; }
commit_of() { git -C "$D/origin.git" rev-parse "$1^{commit}" 2>/dev/null || echo none; }
code_in() { local f="$D/store/nodentity-$1"; if [ -e "$f" ]; then sed 's/^sha256://' "$f"; else echo none; fi; }
released() {
  is_eq "$1: the run succeeds" "$RC" 0
  is_eq "$1: it is $2" "$(sed -n 's/^version=//p' "$D/output")" "$2"
  is_eq "$1: $2 is tagged on its commit" "$(commit_of "$2")" "$3"
  is_eq "$1: $2 holds its code" "$(code_in "api:$2") $(code_in "pages:$2")" "$3 $3"
  is_eq "$1: latest holds its code" "$(code_in api:latest)" "$3"
}
refused() {
  is_eq "$1: the run fails" "$([ "$RC" != 0 ] && echo failed || echo passed)" failed
  is_eq "$1: no version is added" "$(tags)" "$2"
  is_eq "$1: latest stays" "$(code_in api:latest)" "$3"
  is_eq "$1: the registry is never asked" "$(grep -c . "$D/calls" || true) calls" "0 calls"
}

echo "runs that release as before"
one="$(merge one)"
release "$one"
released "the first merge" v1 "$one"
two="$(merge two)"
three="$(merge three)"
release "$two"
released "two quick merges, the first" v2 "$two"
release "$three"
released "two quick merges, the second" v3 "$three"
cancelled="$(merge cancelled)"
four="$(merge four)"
release "$four"
released "the merge after a cancelled run" v4 "$four"
release "$four"
released "a re-run of the newest release" v4 "$four"
is_eq "a re-run of the newest release: no version is added" "$(tags)" "v1 v2 v3 v4"

echo "a re-run of an old run"
release "$cancelled"
refused "one that never released" "v1 v2 v3 v4" "$four"
has "one that never released: it says why" "::error::not released, nothing was published: v4 already includes ${cancelled:0:7}"
release "$two"
refused "one that released" "v1 v2 v3 v4" "$four"

echo "runs that stopped halfway"
five="$(merge five)"
BREAK_TAG=1 release "$five"
is_eq "a release that stopped before its tag: the run fails" "$([ "$RC" != 0 ] && echo failed || echo passed)" failed
is_eq "a release that stopped before its tag: no version is added" "$(tags)" "v1 v2 v3 v4"
release "$five"
released "its re-run while nothing newer is out" v5 "$five"
six="$(merge six)"
seven="$(merge seven)"
release "$six"
released "a re-run with a newer merge still waiting" v6 "$six"
release "$seven"
released "that newer merge" v7 "$seven"

echo "commits off main"
git -C "$D/dev" checkout -q -b side
side="$(merge side)"
release "$side" side
refused "a run from a branch" "v1 v2 v3 v4 v5 v6 v7" "$seven"
has "a run from a branch: it says why" "::error::not released, nothing was published: ${side:0:7} is not on main"
git -C "$D/dev" tag -f v8 "$side" > /dev/null
git -C "$D/dev" tag v9-test "$side"
git -C "$D/dev" push -qf origin v8 v9-test
git -C "$D/dev" checkout -q main
release "$seven"
released "the newest on main under a higher number from a branch" v7 "$seven"
git -C "$D/origin.git" tag -d v9-test > /dev/null
nine="$(merge nine)"
release "$nine"
released "main after a number taken on a branch" v9 "$nine"

echo "github does not answer"
ten="$(merge ten)"
CUT_OFF=1 release "$ten"
refused "a check that cannot be made" "v1 v2 v3 v4 v5 v6 v7 v8 v9" "$nine"
has "a check that cannot be made: it says to run again" "::error::not released, nothing was published: could not read main and the versions in 4 tries, run this again"
BREAK_GIT=fetch BREAK_ONCE=1 release "$nine"
released "a fetch that fails once" v9 "$nine"
BREAK_GIT=merge-base release "$ten"
refused "a compare that fails" "v1 v2 v3 v4 v5 v6 v7 v8 v9" "$nine"
has "a compare that fails: it says to run again" "::error::not released, nothing was published: could not compare ${ten:0:7} with main, run this again"
BREAK_GIT=tag release "$ten"
refused "a tag list that fails" "v1 v2 v3 v4 v5 v6 v7 v8 v9" "$nine"
release "$ten"
released "the same run again" v10 "$ten"
release "$cancelled"
refused "an old run once v9 and v10 are out" "v1 v2 v3 v4 v5 v6 v7 v8 v9 v10" "$ten"
has "an old run once v9 and v10 are out: it names the newest" "v10 already includes ${cancelled:0:7}"

echo "a branch merged with a merge commit"
git -C "$D/dev" checkout -q -b feature
echo feature > "$D/dev/feature"
git -C "$D/dev" add feature
git -C "$D/dev" commit -qm feature
git -C "$D/dev" push -q origin feature
feature="$(git -C "$D/dev" rev-parse HEAD)"
git -C "$D/dev" checkout -q main
eleven="$(merge eleven)"
release "$eleven"
released "main while the branch is open" v11 "$eleven"
git -C "$D/dev" merge -q --no-ff -m merged feature
git -C "$D/dev" push -q origin main
merged="$(git -C "$D/dev" rev-parse HEAD)"
release "$feature" feature
refused "the branch commit before its merge is out" "v1 v2 v3 v4 v5 v6 v7 v8 v9 v10 v11" "$eleven"
has "the branch commit before its merge is out: it says why" "v11 is out and ${feature:0:7} does not include it"
git -C "$D/dev" checkout -q -b ahead
ahead="$(merge ahead)"
git -C "$D/dev" tag -f v12 "$ahead" > /dev/null
git -C "$D/dev" push -qf origin v12
git -C "$D/dev" checkout -q main
release "$merged"
released "the merge while a branch on top of it holds v12" v13 "$merged"

echo "things that change during a run"
fourteen="$(merge fourteen)"
fifteen="$(merge fifteen)"
LATE_TAG=v14 release "$fourteen"
refused "a newer release after the checkout" "v1 v2 v3 v4 v5 v6 v7 v8 v9 v10 v11 v12 v13 v14" "$merged"
git -C "$D/dev" push -q origin "$fifteen:refs/heads/kept"
dropped="$(merge dropped)"
git -C "$D/dev" push -q origin "$dropped:refs/heads/dropped"
git -C "$D/dev" reset -q --hard "$fifteen"
git -C "$D/dev" push -qf origin main
release "$dropped"
refused "a commit taken off main" "v1 v2 v3 v4 v5 v6 v7 v8 v9 v10 v11 v12 v13 v14" "$merged"
git -C "$D/origin.git" tag -f v16 "$cancelled" > /dev/null
release "$fifteen"
refused "the newest release after old code took a higher number" "v1 v2 v3 v4 v5 v6 v7 v8 v9 v10 v11 v12 v13 v14 v16" "$merged"
has "the newest release after old code took a higher number: it says why" "${fifteen:0:7} is v14 and v16 is already out"
last="$(merge last)"
release "$last"
released "the next merge after that" v17 "$last"

echo "when the release job starts"
starts() {
  ruby -e '
    text, rust, pages, stopped = ARGV
    text = text.strip.sub(/\A\$\{\{(.*)\}\}\z/m, "\\1")
    text = text.gsub("needs.rust.result", rust.inspect).gsub("needs.pages.result", pages.inspect)
    text = text.gsub("cancelled()", stopped).gsub("failure()", [rust, pages].include?("failure").to_s)
    abort "cannot read: #{text}" unless text.gsub(/"[a-z]+"|\x27[a-z]+\x27/, "").match?(/\A(true|false|==|!=|&&|\|\||!|[()\s])*\z/)
    puts eval(text) ? "starts" : "waits"
  ' "$(cat "$D/steps/if")" "$1" "$2" "$3"
}
is_eq "both image jobs passed" "$(starts success success false)" starts
is_eq "rust failed" "$(starts failure success false)" waits
is_eq "pages failed" "$(starts success failure false)" waits
is_eq "rust timed out" "$(starts cancelled success false)" waits
is_eq "pages timed out" "$(starts success cancelled false)" waits
is_eq "the run was cancelled" "$(starts success success true)" waits

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
