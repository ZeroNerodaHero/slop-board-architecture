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
has() { if printf '%s' "$2" | grep -qF -- "$3"; then ok "$1"; else bad "$1 (no '$3')"; fi; }

SCRIPT="$ROOT/api/src/checkout-release.sh"
g() { local dir="$1"; shift; git -C "$dir" -c user.email=t@example.com -c user.name=t -c init.defaultBranch=main "$@"; }

mkdir -p "$D/work/scripts"
git init -q --bare "$D/origin.git"
g "$D/work" init -q
g "$D/work" remote add origin "$D/origin.git"
release() {
  printf 'echo %s\n' "$1" > "$D/work/scripts/slot-apply.sh"
  echo same > "$D/work/scripts/other.sh"
  g "$D/work" add -A
  g "$D/work" commit -q -m "$1"
  g "$D/work" tag "$1"
  g "$D/work" push -q origin main "$1"
}
release v900
git clone -q "$D/origin.git" "$D/edge"
release v901
echo later > "$D/work/scripts/slot-apply.sh"
g "$D/work" commit -q -am "after v901"
g "$D/work" push -q origin main

sync() { (cd "$D/edge" && bash "$SCRIPT" "$@"); }
head_of() { g "$D/edge" rev-parse HEAD; }
commit_of() { g "$D/work" rev-parse "$1^{commit}"; }

echo "== the edge moves to the tag's commit, not to main"
out="$(sync v901 2>&1)" || bad "v901 ($out)"
is_eq "HEAD is v901" "$(head_of)" "$(commit_of v901)"
is_eq "the scripts are v901's" "$(cat "$D/edge/scripts/slot-apply.sh")" "echo v901"
has "it says what it checked out" "$out" "checked out v901"
is_eq "the same tag again is quiet" "$(sync v901 2>&1)" ""

echo "== a rollback checks out the older tag's scripts"
sync v900 >/dev/null 2>&1 || bad "v900"
is_eq "HEAD is v900" "$(head_of)" "$(commit_of v900)"
is_eq "the scripts are v900's" "$(cat "$D/edge/scripts/slot-apply.sh")" "echo v900"

echo "== a commit version works too"
sync "$(commit_of v901 | cut -c1-12)" >/dev/null 2>&1 || bad "a short sha"
is_eq "HEAD is that commit" "$(head_of)" "$(commit_of v901)"

echo "== untracked files do not count as local changes"
touch "$D/edge/.deploy.lock" "$D/edge/.env"
sync v900 >/dev/null 2>&1 || bad "untracked files in the way"
is_eq "HEAD is v900" "$(head_of)" "$(commit_of v900)"

echo "== a dirty checkout is refused and stays put"
echo edited > "$D/edge/scripts/slot-apply.sh"
code=0; out="$(sync v901 2>&1)" || code=$?
is_eq "exit 5" "$code" 5
has "says why" "$out" "the checkout has local changes"
is_eq "HEAD did not move" "$(head_of)" "$(commit_of v900)"
is_eq "the edit is kept" "$(cat "$D/edge/scripts/slot-apply.sh")" "edited"
g "$D/edge" checkout -q -- .
echo staged > "$D/edge/scripts/slot-apply.sh"
g "$D/edge" add scripts/slot-apply.sh
code=0; sync v901 >/dev/null 2>&1 || code=$?
is_eq "a staged change is refused too" "$code" 5
g "$D/edge" reset -q --hard

echo "== a checkout cut off halfway is put back, not called local changes"
printf 'echo v901\n' > "$D/edge/scripts/slot-apply.sh"
out="$(sync v901 2>&1)" || bad "half written toward v901 ($out)"
has "says it put them back" "$out" "put back 1 files an interrupted checkout left half written"
is_eq "HEAD is v901" "$(head_of)" "$(commit_of v901)"
sync v900 >/dev/null 2>&1 || bad "back to v900"
printf 'echo v901\n' > "$D/edge/scripts/slot-apply.sh"
g "$D/edge" add scripts/slot-apply.sh
out="$(sync v900 2>&1)" || bad "half written and staged, same tag ($out)"
is_eq "HEAD stays v900" "$(head_of)" "$(commit_of v900)"
is_eq "the file is v900's again" "$(cat "$D/edge/scripts/slot-apply.sh")" "echo v900"
is_eq "nothing left staged or changed" "$(g "$D/edge" status --porcelain --untracked-files=no)" ""
printf 'echo v901\n' > "$D/edge/scripts/slot-apply.sh"
echo edited > "$D/edge/scripts/other.sh"
code=0; out="$(sync v901 2>&1)" || code=$?
is_eq "a real edit next to it is still refused" "$code" 5
has "says why" "$out" "the checkout has local changes"
is_eq "the edit is kept" "$(cat "$D/edge/scripts/other.sh")" "edited"
is_eq "and the half written file too" "$(cat "$D/edge/scripts/slot-apply.sh")" "echo v901"
g "$D/edge" checkout -q -- .
rm "$D/edge/scripts/other.sh"
code=0; sync v901 >/dev/null 2>&1 || code=$?
is_eq "a deleted file no tag lacks is refused" "$code" 5
g "$D/edge" checkout -q -- .
echo added > "$D/work/scripts/added.sh"
g "$D/work" add scripts/added.sh
g "$D/work" commit -q -m "add scripts/added.sh"
g "$D/work" tag v902
g "$D/work" push -q origin main v902
sync v902 >/dev/null 2>&1 || bad "v902"
rm "$D/edge/scripts/added.sh"
code=0; out="$(sync v902 2>&1)" || code=$?
is_eq "a deleted file an older tag lacks is refused" "$code" 5
is_eq "the deletion is kept" "$( [ -e "$D/edge/scripts/added.sh" ] && echo present || echo missing )" "missing"
is_eq "HEAD did not move on deleted file" "$(head_of)" "$(commit_of v902)"
out="$(sync v900 2>&1)" || bad "missing file target also lacks ($out)"
has "missing file target also lacks is put back" "$out" "put back 1 files an interrupted checkout left half written"
is_eq "HEAD moved to target lacking the file" "$(head_of)" "$(commit_of v900)"

echo "== a tag origin does not have is refused"
code=0; out="$(sync v999 2>&1)" || code=$?
is_eq "exit 4" "$code" 4
has "says so" "$out" "v999 is not in origin"
is_eq "HEAD did not move" "$(head_of)" "$(commit_of v900)"

echo "== a tag moved in origin is followed"
g "$D/work" tag -f v901 HEAD >/dev/null
g "$D/work" push -q -f origin v901
sync v901 >/dev/null 2>&1 || bad "a moved tag"
is_eq "HEAD is the new v901" "$(head_of)" "$(g "$D/work" rev-parse HEAD)"

echo "== an origin that does not answer is refused"
g "$D/edge" remote set-url origin "$D/missing.git"
code=0; out="$(sync v900 2>&1)" || code=$?
is_eq "exit 3" "$code" 3
has "says so" "$out" "could not fetch v900"

echo "== bad words and a folder that is not a checkout"
code=0; sync 'v1;rm' >/dev/null 2>&1 || code=$?
is_eq "a bad version is refused" "$code" 2
mkdir -p "$D/plain"
code=0; out="$(cd "$D/plain" && bash "$SCRIPT" v900 2>&1)" || code=$?
is_eq "not a checkout leaves it alone" "$code" 0
has "and says so" "$out" "not a git checkout"

echo "== run as root, .git and the checked-out files stay the owner's"
if [ "$(id -u)" != 0 ] && sudo -n true 2>/dev/null; then
  git clone -q "$D/origin.git" "$D/owned"
  g "$D/owned" checkout -q --detach v900
  me="$(id -u)"
  sudo -n git -C "$D/owned" -c safe.directory='*' fetch -q --tags --force origin
  sudo -n git -C "$D/owned" -c safe.directory='*' update-ref refs/heads/root-made HEAD
  before="$(sudo -n find "$D/owned/.git" -uid 0 | wc -l | tr -d ' ')"
  [ "$before" -gt 0 ] && ok "a root fetch left $before root files" || bad "the setup left no root files"
  rootsync() { (cd "$D/owned" && sudo -n env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$D/owned" bash "$SCRIPT" "$@"); }
  rootsync "$(commit_of v901 | cut -c1-12)" >/dev/null 2>&1 || bad "root sync"
  is_eq "HEAD moved" "$(g "$D/owned" rev-parse HEAD)" "$(commit_of v901)"
  is_eq "no root files left in .git" "$(find "$D/owned/.git" -uid 0 | wc -l | tr -d ' ')" 0
  is_eq "no root files in the worktree" "$(find "$D/owned" -path "$D/owned/.git" -prune -o -uid 0 -print | wc -l | tr -d ' ')" 0
  is_eq "the changed script is the owner's" "$(ls -n "$D/owned/scripts/slot-apply.sh" | awk '{print $3}')" "$me"
  sudo -n git -C "$D/owned" -c safe.directory='*' update-ref refs/heads/root-again HEAD
  (cd "$D/owned" && sudo -n bash "$SCRIPT" --give-back) || bad "give back"
  is_eq "--give-back hands back what a script left" "$(find "$D/owned/.git" -uid 0 | wc -l | tr -d ' ')" 0
  g "$D/owned" fetch -q origin && ok "a plain fetch as the owner works after" || bad "a plain fetch as the owner fails after"
else
  echo "  skip: needs passwordless sudo and a user that is not root"
fi

printf '\n%s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
