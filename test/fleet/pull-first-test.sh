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
lacks() { if printf '%s' "$2" | grep -qF -- "$3"; then bad "$1 (found '$3')"; else ok "$1"; fi; }

mkdir -p "$D/bin" "$D/repo/scripts" "$D/state"
sed '$d' "$ROOT/scripts/deploy.sh" > "$D/fns.sh"
touch "$D/repo/docker-compose.yml"

cat > "$D/bin/docker" <<'SH'
#!/usr/bin/env bash
S="${FAKE_STATE:?}"
printf '%s\n' "$*" >> "$FAKE_LOG"
last="${*: -1}"
case " $* " in
  " image inspect "*) [ -e "$S/have-$(printf '%s' "$last" | tr '/:' '__')" ] && exit 0; exit 1 ;;
  *" compose pull "*) [ -e "$S/nopull-$last" ] && { echo "manifest unknown" >&2; exit 1; }; exit 0 ;;
  " pull "*) [ -e "$S/slowpull" ] && sleep 5
    case "$last" in *:"$(cat "$S/hold" 2>/dev/null)") touch "$S/held"; while [ ! -e "$S/go" ]; do sleep 0.1; done ;; esac
    case "$last" in *nodentity-api:*) [ -e "$S/nopull-api" ] && exit 1 ;; *nodentity-pages:*) [ -e "$S/nopull-pages" ] && exit 1 ;; esac; exit 0 ;;
  " ps -aq "*) echo cid; exit 0 ;;
  " inspect -f {{.Config.Image}} "*) echo "ghcr.io/o/nodentity-api:v810"; exit 0 ;;
  " inspect -f {{range"*"Networks"*) echo slopnet; exit 0 ;;
  " inspect -f {{range .Config.Env}}"*) printf 'BOARD_ANON_KEY=a\nBOARD_POSTER_KEY=b\nDATABASE_URL=postgres://u@db/nodentity\nREDIS_URL=redis://r/0\n'; exit 0 ;;
esac
exit 0
SH
chmod +x "$D/bin/docker"

reset() {
  find "${D:?}/state" -type f -delete
  : > "$D/log"
  for c in "$@"; do touch "$D/state/$c"; done
}

run() {
  (
    cd "$D/repo"
    export PATH="$D/bin:$PATH" FAKE_STATE="$D/state" FAKE_LOG="$D/log"
    set +eu
    . "$D/fns.sh"
    set -euo pipefail
    ENV_FILE=.env DOCKER=(docker) IMAGES_MODE=1 IMAGES=ghcr.io/o/ TAG=v810 IMAGES_RESOLVED=1
    "$@"
  )
}

echo "== deploy.sh pulls what the targets need, once each"
printf 'COMPOSE_FILE=docker-compose.yml\n' > "$D/repo/.env"
is_eq "frontend api" "$(run eval 'TARGETS=(frontend api); target_pulls')" "pages api"
is_eq "api stats frontend" "$(run eval 'TARGETS=(api stats frontend); target_pulls')" "api pages"
is_eq "voice off" "$(run eval 'TARGETS=(voice compose); target_pulls')" "pages api"
printf 'COMPOSE_FILE=docker-compose.yml\nVOICE_SECRET=x\n' > "$D/repo/.env"
is_eq "voice on" "$(run eval 'TARGETS=(frontend voice); target_pulls')" "pages voice"
is_eq "caddy pulls nothing" "$(run eval 'TARGETS=(caddy); target_pulls')" ""

echo "== a missing api image stops the run before TAG is written"
printf 'COMPOSE_FILE=docker-compose.yml\n' > "$D/repo/.env"
reset nopull-api
code=0; out="$(run eval 'TARGETS=(frontend api); pull_targets; setup_images_mode; echo wrote' 2>&1)" || code=$?
is_eq "it fails" "$code" 1
lacks "nothing after the pulls ran" "$out" "wrote"
lacks ".env has no TAG" "$(cat "$D/repo/.env")" "TAG="
has "pages was pulled first" "$(cat "$D/log")" "compose pull pages"
has "and api asked for" "$(cat "$D/log")" "compose pull api"
has "says which" "$out" "nodentity-api:v810"
reset
out="$(run eval 'TARGETS=(frontend api); pull_targets; setup_images_mode; echo wrote' 2>&1)" || bad "all here ($out)"
has "all here: the run goes on" "$out" "wrote"
has "and TAG is written" "$(cat "$D/repo/.env")" "TAG=v810"
order="$(sed -n '/^partial_deploy() {/,/^}/p' "$ROOT/scripts/deploy.sh" | grep -oE 'pull_targets|setup_images_mode|redeploy_targets' | xargs)"
echo "== a run the runner is about to stop changes nothing"
left() { SLOT_STOP_AT="$1" run time_to_change 2>&1; }
code=0; out="$(left "$(($(date +%s) + 120))")" || code=$?
is_eq "2 minutes left stops" "$code" 1
has "and says so" "$out" "too little time left before the runner stops this run, nothing changed"
is_eq "20 minutes left goes on" "$(left "$(($(date +%s) + 1200))" && echo on)" "on"
is_eq "a run by hand goes on" "$(left "" && echo on)" "on"
is_eq "a bad time goes on" "$(left "x1" && echo on)" "on"
order2="$(sed -n '/^partial_deploy() {/,/^}/p' "$ROOT/scripts/deploy.sh" | grep -oE 'time_to_change|refresh_env|pull_targets|setup_images_mode' | xargs)"
is_eq "checked before every write" "$order2" "time_to_change refresh_env pull_targets time_to_change setup_images_mode"

is_eq "partial_deploy pulls before it writes" "$order" "pull_targets setup_images_mode redeploy_targets"

echo "== slot-apply.sh pulls on the node before the edge step"
A="$D/apply"
mkdir -p "$A/scripts" "$A/bin" "$A/api/src"
cp "$ROOT/scripts/slot-apply.sh" "$A/scripts/slot-apply.sh"
cp "$ROOT/api/src/checkout-release.sh" "$A/api/src/checkout-release.sh"
cat > "$A/scripts/deploy.sh" <<'SH'
#!/usr/bin/env bash
printf 'deploy.sh %s\n' "$*" >> "$FAKE_LOG"
if [ "$*" = cache ] && [ -e "${FAKE_STATE:-/nowhere}/cachefail" ]; then exit 1; fi
SH
cat > "$A/bin/ssh" <<'SH'
#!/usr/bin/env bash
last="${*: -1}"
printf 'ssh %s\n' "$last" >> "$FAKE_LOG"
case "$last" in *"bash -s"*) cat > "$FAKE_STATE/stdin" ;; esac
if [ -n "${FAKE_NODE_HOME:-}" ]; then
  touch "$FAKE_STATE/stdin"
  cd "$FAKE_NODE_HOME" && exec bash -c "$last" < "$FAKE_STATE/stdin"
fi
case "$last" in *"--pull"*) [ -e "$FAKE_STATE/nodepull" ] || exit 1 ;; esac
case "$last" in *"deploy.sh --lock-wait "*" admin "*) [ -e "$FAKE_STATE/adminfail" ] && exit 1 ;; esac
case "$last" in *"sudo bash"*|*"sudo sh"*) echo "sudo: a password is required" >&2; exit 1 ;; esac
exit 0
SH
chmod +x "$A/scripts/slot-apply.sh" "$A/scripts/deploy.sh" "$A/bin/ssh"
printf 'SLOTS_NODE_SSH=node1\nSLOTS_NODE_DIR=STREAM/x\n' > "$A/.env"
gitq() { git -C "$A" -c user.email=t@example.com -c user.name=t "$@"; }
gitq init -q
gitq add scripts api
gitq commit -q -m v809
gitq tag v809
echo x > "$A/scripts/marker"
gitq add scripts
gitq commit -q -m v810
gitq tag v810
C809="$(gitq rev-parse v809)"
C810="$(gitq rev-parse v810)"
apply() { (cd "$A" && PATH="$A/bin:$D/bin:$PATH" FAKE_STATE="$D/state" FAKE_LOG="$D/log" ./scripts/slot-apply.sh "$@"); }
reset
code=0; out="$(apply promote main v810 frontend api chat 2>&1)" || code=$?
is_eq "a node that cannot pull fails the promote" "$code" 1
has "and says so" "$out" "the node could not pull v810, nothing changed"
lacks "the edge step never ran" "$(cat "$D/log")" "deploy.sh"
lacks "nor the roll" "$(cat "$D/log")" "--roll"
reset nodepull
apply promote main v810 frontend api chat >/dev/null 2>&1 || bad "promote with the images there"
is_eq "checkout, pull, edge, roll, then the prune" "$(sed -E 's/.*(bash -s|--pull|--images|--roll| prune).*/\1/' "$D/log" | xargs)" "bash -s --pull --images --roll prune"
has "the pull names the version" "$(cat "$D/log")" "slop-node --pull v810"
has "the node checks out the tag's commit first" "$(cat "$D/log")" "ssh cd STREAM/x && bash -s -- $C810"
is_eq "with the release checkout script" "$(cat "$D/state/stdin")" "$(cat "$ROOT/api/src/checkout-release.sh")"
lacks "no git on the node outside it" "$(grep -v 'bash -s' "$D/log")" "git "
lacks "never whatever main is" "$(cat "$D/log")" "git pull"
reset nodepull
code=0; out="$(apply promote main v811 frontend api 2>&1)" || code=$?
is_eq "a version not in this checkout fails" "$code" 1
has "and says so" "$out" "v811 is not in this checkout, nothing changed"
is_eq "and nothing went to the node" "$(grep -c '^ssh' "$D/log")" 0
reset
apply main main v810 voice >/dev/null 2>&1 || bad "a voice only run"
lacks "voice alone needs no node pull" "$(cat "$D/log")" "--pull"

echo "== a slot deploy pulls the live images on the edge too, without waiting on them"
printf 'SLOTS_NODE_SSH=node1\nSLOTS_NODE_DIR=STREAM/x\nIMAGES=ghcr.io/o\n' > "$A/.env"
reset nodepull
apply slot beta v810 frontend api >/dev/null 2>&1 || bad "a beta deploy"
has "beta goes up on the node" "$(cat "$D/log")" "slot-up.sh beta v810"
for _ in $(seq 1 50); do
  grep -q 'pull -q ghcr.io/o/nodentity-api:v810' "$D/log" && grep -q 'pull -q ghcr.io/o/nodentity-pages:v810' "$D/log" && break
  sleep 0.1
done
has "the edge pulls api while beta runs" "$(cat "$D/log")" "pull -q ghcr.io/o/nodentity-api:v810"
has "and pages" "$(cat "$D/log")" "pull -q ghcr.io/o/nodentity-pages:v810"
reset nodepull nopull-api nopull-pages
apply slot beta v810 frontend api >/dev/null 2>&1 || bad "an edge pull that fails leaves the beta deploy alone"
for _ in $(seq 1 50); do [ "$(grep -c 'pull -q' "$D/log")" -ge 2 ] && break; sleep 0.1; done
reset nodepull have-ghcr.io_o_nodentity-api_v810 have-ghcr.io_o_nodentity-pages_v810
apply promote main v810 frontend api >/dev/null 2>&1 || bad "a promote after the beta pull"
lacks "the promote finds them there and pulls nothing on the edge" "$(cat "$D/log")" "pull -q"
printf 'SLOTS_NODE_SSH=node1\nSLOTS_NODE_DIR=STREAM/x\n' > "$A/.env"

echo "== slot-apply.sh deploys admin and blog on the node, keeping the live images first"
reset nodepull
SLOT_FROM=v809 apply promote main v810 frontend api admin-web admin-api blog >/dev/null 2>&1 || bad "a promote with admin and blog"
has "admin keeps the live images under the old version" "$(cat "$D/log")" "sudo ./scripts/deploy.sh --lock-wait 300 admin keep v809 && sudo ./scripts/deploy.sh --lock-wait 300 admin deploy"
has "and so does blog" "$(cat "$D/log")" "sudo ./scripts/deploy.sh --lock-wait 300 blog keep v809 && sudo ./scripts/deploy.sh --lock-wait 300 blog deploy"
lacks "no sudo bash on the node" "$(cat "$D/log")" "sudo bash"
is_eq "every sudo is a script or the pull" "$(grep -oE 'sudo [^ ]+' "$D/log" | grep -vcE '^sudo (\./scripts/[a-z.-]+|git)$')" 0
is_eq "neither runs on the edge" "$(grep -c '^deploy.sh \(admin\|blog\)' "$D/log")" 0
is_eq "admin and blog go over ssh" "$(grep -c '^ssh .*deploy.sh --lock-wait 300 \(admin\|blog\)' "$D/log")" 2
is_eq "the roll comes before admin and blog" "$(sed -nE 's/.*(--roll|admin deploy|blog deploy).*/\1/p' "$D/log" | xargs)" "--roll admin deploy blog deploy"
reset nodepull adminfail
code=0; out="$(SLOT_FROM=v809 apply promote main v810 frontend api chat events admin-web blog 2>&1)" || code=$?
is_eq "a failed admin fails the promote" "$code" 1
has "and says the roll is done" "$out" "the main deploy is done but admin did not deploy"
has "the roll still ran" "$(cat "$D/log")" "--roll api"
has "blog still ran" "$(cat "$D/log")" "deploy.sh --lock-wait 300 blog deploy"
has "the prune still ran" "$(cat "$D/log")" "deploy.sh prune"
reset nodepull
SLOT_FROM=v809 apply promote main v810 frontend admin-api >/dev/null 2>&1 || bad "admin with nothing to roll"
has "admin runs with nothing to roll" "$(cat "$D/log")" "sudo ./scripts/deploy.sh --lock-wait 300 admin deploy"
reset nodepull
SLOT_FROM=v810 SLOT_ROLLBACK=1 apply promote main v809 frontend admin-web blog >/dev/null 2>&1 || bad "a rollback with admin and blog"
has "a rollback puts admin back on the kept images" "$(cat "$D/log")" "sudo ./scripts/deploy.sh admin rollback v809"
has "and blog" "$(cat "$D/log")" "./scripts/deploy.sh blog rollback v809"
lacks "a rollback builds nothing" "$(cat "$D/log")" "admin deploy"
lacks "nor waits for the lock, so it never lands after a newer run" "$(cat "$D/log")" "--lock-wait"
reset nodepull
SLOT_FROM=v810 SLOT_ROLLBACK=1 apply promote main v809 frontend api >/dev/null 2>&1 || bad "a rollback with a roll"
is_eq "a rollback checks out the older tag on the node first" "$(grep -m2 '^ssh' "$D/log" | sed 's/^ssh cd STREAM\/x && //' | paste -sd '|' -)" "bash -s -- $C809|sudo ./scripts/slop-node --pull v809"
reset nodepull
SLOT_FROM=v809 apply promote main v810 admin-api >/dev/null 2>&1 || bad "admin alone"
is_eq "admin alone checks out the tag before it builds" "$(grep -m2 '^ssh' "$D/log" | sed -E 's/^ssh cd STREAM\/x && //; s/^o=.*\{ (sudo .*); \} >.*/\1/' | paste -sd '|' -)" "bash -s -- $C810|sudo ./scripts/deploy.sh --lock-wait 300 admin keep v809 && sudo ./scripts/deploy.sh --lock-wait 300 admin deploy"

echo "== the edge cache takes its settings on every promote that names it"
order() { sed 's/--lock-wait 300 //g' "$D/log" | sed -nE 's/^.*(--images|--roll|deploy\.sh cache|deploy\.sh admin|deploy\.sh blog|deploy\.sh prune).*$/\1/p' | sed 's/deploy\.sh //' | xargs; }
reset nodepull
apply promote main v810 frontend api cache admin-web blog >/dev/null 2>&1 || bad "a promote with the cache"
is_eq "after the roll, before admin and blog" "$(order)" "--images --roll cache admin blog prune"
lacks "not by a bare compose up" "$(cat "$D/log")" "compose up"
reset nodepull
apply promote main v810 cache >/dev/null 2>&1 || bad "a promote of the cache alone"
is_eq "also when it goes alone" "$(order)" "cache"
reset nodepull
SLOT_FROM=v810 SLOT_ROLLBACK=1 apply promote main v809 frontend api cache >/dev/null 2>&1 || bad "a rollback with the cache"
is_eq "and on a rollback" "$(order)" "--images --roll cache prune"
reset nodepull cachefail
code=0; out="$(apply promote main v810 frontend api cache admin-web blog 2>&1)" || code=$?
is_eq "a cache step that fails fails the run" "$code" 1
has "and says which" "$out" "the main deploy is done but cache did not deploy"
is_eq "and holds nothing else back" "$(order)" "--images --roll cache admin blog prune"
reset nodepull
apply promote main v810 frontend api >/dev/null 2>&1 || bad "a promote without the cache"
is_eq "a run that does not name it leaves it alone" "$(order)" "--images --roll prune"

echo "== the node runs git as itself, never under sudo"
git clone -q --bare "$A" "$D/origin.git"
mkdir -p "$D/nodehome/STREAM"
git clone -q "$D/origin.git" "$D/nodehome/STREAM/x"
N="$D/nodehome/STREAM/x"
git -C "$N" checkout -q --detach v809
mkdir -p "$D/sudobin"
cat > "$D/sudobin/sudo" <<'SH'
#!/usr/bin/env bash
printf 'sudo %s\n' "$*" >> "$FAKE_SUDO_LOG"
exit 0
SH
chmod +x "$D/sudobin/sudo"
nodeapply() { (cd "$A" && PATH="$A/bin:$D/sudobin:$D/bin:$PATH" FAKE_STATE="$D/state" FAKE_LOG="$D/log" FAKE_NODE_HOME="$D/nodehome" FAKE_SUDO_LOG="$D/sudo.log" ./scripts/slot-apply.sh "$@"); }
reset nodepull
: > "$D/sudo.log"
nodeapply promote main v810 frontend api >/dev/null 2>&1 || bad "a promote for the node run"
is_eq "the node is on v810" "$(git -C "$N" rev-parse HEAD)" "$C810"
is_eq "no sudo git" "$(grep -c '^sudo git' "$D/sudo.log")" 0
has "slop-node still runs under sudo" "$(cat "$D/sudo.log")" "sudo ./scripts/slop-node --pull v810"
rm "$N/scripts/marker"
reset nodepull
out="$(nodeapply promote main v809 frontend api 2>&1)" || bad "a half written node ($out)"
has "a half written checkout is put back" "$out" "put back 1 files an interrupted checkout left half written"
is_eq "and the node is on v809" "$(git -C "$N" rev-parse HEAD)" "$C809"
git -C "$N" checkout -q --detach v809
echo edited > "$N/scripts/slot-apply.sh"
reset nodepull
: > "$D/sudo.log"
code=0; out="$(nodeapply promote main v810 frontend api 2>&1)" || code=$?
is_eq "a node with local changes is refused" "$code" 1
has "and says so" "$out" "the checkout has local changes"
has "and that nothing changed" "$out" "the node could not pull v810, nothing changed"
is_eq "the edit is kept" "$(cat "$N/scripts/slot-apply.sh")" "edited"
is_eq "and nothing ran under sudo" "$(wc -l < "$D/sudo.log" | tr -d ' ')" 0
git -C "$N" checkout -q -- .
git -C "$N" checkout -q --detach v809
reset
: > "$D/sudo.log"
pages() {
  (
    cd "$A"
    export PATH="$A/bin:$D/sudobin:$D/bin:$PATH" FAKE_STATE="$D/state" FAKE_LOG="$D/log" FAKE_NODE_HOME="$D/nodehome" FAKE_SUDO_LOG="$D/sudo.log"
    set +eu
    . "$D/fns.sh"
    set -euo pipefail
    is_edge() { true; }
    ENV_FILE=.env BUILD_MODE=0 TAG=v810
    printf 'NODE_PAGES_SSH=node1\nNODE_PAGES_DIR=STREAM/x\n' > .env
    node_pages
  )
}
out="$(pages 2>&1)" || bad "deploy.sh node pages ($out)"
is_eq "deploy.sh moves the node's pages checkout to the tag" "$(git -C "$N" rev-parse HEAD)" "$C810"
is_eq "with no sudo git" "$(grep -c '^sudo git' "$D/sudo.log")" 0
has "then publishes the pages" "$(cat "$D/sudo.log")" "sudo ./scripts/slop-node --pages v810"
printf 'SLOTS_NODE_SSH=node1\nSLOTS_NODE_DIR=STREAM/x\n' > "$A/.env"
reset nodepull
apply promote main v810 frontend api >/dev/null 2>&1 || bad "a promote without admin"
lacks "admin and blog only when named" "$(cat "$D/log")" "--lock-wait"
lacks "voice only when named" "$(cat "$D/log")" "voice"
code=0; SLOT_FROM='v1;rm' apply promote main v810 frontend >/dev/null 2>&1 || code=$?
is_eq "a from that is not a v tag is refused" "$code" 2
if command -v flock >/dev/null 2>&1; then
  reset nodepull
  exec 8>"$A/.deploy.lock"
  flock -n 8
  code=0; apply promote main v810 frontend >/dev/null 2>&1 || code=$?
  is_eq "a held deploy lock answers busy" "$code" 75
  is_eq "and nothing ran" "$(wc -l < "$D/log" | tr -d ' ')" 0
  exec 8>&-
  apply promote main v810 frontend >/dev/null 2>&1 || bad "the lock is free again"
  printf 'SLOTS_NODE_SSH=node1\nSLOTS_NODE_DIR=STREAM/x\nIMAGES=ghcr.io/o\n' > "$A/.env"
  reset slowpull
  code=0; apply promote main v810 frontend >/dev/null 2>&1 || code=$?
  is_eq "a promote the node refuses fails" "$code" 1
  for _ in $(seq 1 50); do grep -q 'pull -q' "$D/log" && break; sleep 0.1; done
  has "while the edge still pulls" "$(cat "$D/log")" "pull -q ghcr.io/o/nodentity-pages:v810"
  code=0; flock -n "$A/.deploy.lock" true || code=$?
  is_eq "and that pull does not keep the deploy lock" "$code" 0
  printf 'SLOTS_NODE_SSH=node1\nSLOTS_NODE_DIR=STREAM/x\n' > "$A/.env"
  mkdir -p "$D/sleepbin"
  printf '#!/bin/sh\necho "$1" >> "%s"\nexec /bin/sleep 5\n' "$D/slept" > "$D/sleepbin/sleep"
  chmod +x "$D/sleepbin/sleep"
  code=0; PATH="$D/sleepbin:$D/sudobin:$PATH" FAKE_SUDO_LOG="$D/sudo.log" bash -c '. "$1/fns.sh"; exec 9>"$2"; flock -n 9; keep_sudo_alive; until [ -s "$1/slept" ]; do /bin/sleep 0.1; done' _ "$D" "$D/hand.lock" >/dev/null 2>&1 || code=$?
  is_eq "a deploy by hand that keeps sudo alive ends" "$code" 0
  code=0; flock -n "$D/hand.lock" true || code=$?
  is_eq "and what it leaves behind does not keep the deploy lock" "$code" 0
else
  echo "  skip the deploy lock checks: no flock here"
fi

echo "== the node finishes a roll, a slot and a build after the runner stops its ssh"
C="$D/cut"
mkdir -p "$C/bin" "$C/home/STREAM/x/scripts"
cat > "$C/work" <<'SH'
#!/usr/bin/env bash
set -e
[ "$1" != --lock-wait ] || shift 2
case "$*" in *--pull*|*keep*) exit 0 ;; esac
echo "$1 $2 in" >> "$CUT_LOG"
for i in 1 2 3; do echo "line $i"; echo "warn $i" >&2; sleep 0.3; done
echo "$1 $2 out" >> "$CUT_LOG"
[ ! -e "$FAKE_STATE/workfails" ] || exit 7
SH
chmod +x "$C/work"
for f in slop-node slot-up.sh deploy.sh; do cp "$C/work" "$C/home/STREAM/x/scripts/$f"; done
printf '#!/usr/bin/env bash\nexec "$@"\n' > "$C/bin/sudo"
cat > "$C/bin/ssh" <<'SH'
#!/usr/bin/env bash
last="${*: -1}"
cd "$CUT_HOME"
case "$last" in
  *"bash -s"*) exit 0 ;;
  *--pull*) exec bash -c "$last" ;;
esac
[ -e "$FAKE_STATE/cut" ] || exec bash -c "$last"
bash -c "$last" 2>&1 < /dev/null | true
SH
chmod +x "$C/bin/sudo" "$C/bin/ssh"
cutapply() { (cd "$A" && PATH="$C/bin:$D/bin:$PATH" FAKE_STATE="$D/state" FAKE_LOG="$D/log" CUT_LOG="$C/log" CUT_HOME="$C/home" DEPLOY_LOCK_HELD=1 SLOT_FROM="${from:-}" ./scripts/slot-apply.sh "$@"); }
reset nodepull cut; : > "$C/log"
cutapply promote main v810 api chat >/dev/null 2>&1 || true
is_eq "a roll" "$(cat "$C/log" | paste -sd '|' -)" "--tag v810 in|--tag v810 out"
: > "$C/log"
cutapply slot beta v810 api >/dev/null 2>&1 || true
is_eq "a slot" "$(cat "$C/log" | paste -sd '|' -)" "beta v810 in|beta v810 out"
: > "$C/log"
from=v809 cutapply promote main v810 admin-web >/dev/null 2>&1 || true
is_eq "an admin build" "$(cat "$C/log" | paste -sd '|' -)" "admin deploy in|admin deploy out"
reset nodepull; : > "$C/log"
code=0; cutapply promote main v810 api > "$D/o" 2> "$D/e" || code=$?
is_eq "an uncut roll still says how it went" "$code $(grep -c '^line' "$D/o") $(grep -c '^warn' "$D/e")" "0 3 3"
reset nodepull workfails
code=0; cutapply slot beta v810 api > "$D/o" 2> "$D/e" || code=$?
is_eq "and keeps its exit code and its errors" "$code $(grep -c '^warn' "$D/e")" "7 3"
if command -v flock >/dev/null 2>&1; then
  reset nodepull; : > "$C/log"
  cutapply promote main v809 api >/dev/null 2>&1 & one=$!
  sleep 0.6
  cutapply promote main v810 api >/dev/null 2>&1 || true
  wait "$one" || true
  is_eq "two rolls take turns" "$(sed -E 's/.*(in|out)$/\1/' "$C/log" | xargs)" "in out in out"
  sed 's/\.roll\.lock 300/.roll.lock 1/; s/\.lock" 180/.lock" 1/' "$A/scripts/slot-apply.sh" > "$A/scripts/quick.sh"
  chmod +x "$A/scripts/quick.sh"
  quick() { (cd "$A" && PATH="$C/bin:$D/bin:$PATH" FAKE_STATE="$D/state" FAKE_LOG="$D/log" CUT_LOG="$C/log" CUT_HOME="$C/home" DEPLOY_LOCK_HELD=1 ./scripts/quick.sh "$@"); }
  : > "$C/log"
  exec 7>>"$C/home/STREAM/x/.roll.lock" 8>>"$C/home/STREAM/x/.slot-beta.lock"
  flock 7; flock 8
  code=0; out="$(quick promote main v810 api 2>&1 7>&- 8>&-)" || code=$?
  is_eq "a roll never runs over one that still goes" "$code $(wc -c < "$C/log" | tr -d ' ')" "1 0"
  has "and says why" "$out" "an earlier run is still going on the node (.roll.lock) after 1s, this one changed nothing there"
  code=0; quick slot beta v811 api >/dev/null 2>&1 7>&- 8>&- || code=$?
  is_eq "nor does a slot" "$code $(wc -c < "$C/log" | tr -d ' ')" "1 0"
  exec 7>&- 8>&-
else
  echo "  skip the roll lock check: no flock here"
fi

echo "== the admin and blog steps of a promote wait for the node's deploy lock, a deploy by hand does not"
waits() { SLOT_FROM=v809 SLOT_STOP_AT="$1" apply promote main v810 frontend admin-web >/dev/null 2>&1; grep -oE 'lock-wait [0-9]+' "$D/log" | sort -u | cut -d' ' -f2 | xargs || true; }
reset nodepull
is_eq "35 minutes left: 5 minutes each" "$(waits "$(($(date +%s) + 2100))")" 300
reset nodepull
left="$(waits "$(($(date +%s) + 1000))")"
is_eq "less left: 10 minutes stay free for the build" "$([ "$left" -ge 190 ] && [ "$left" -le 200 ] && echo yes || echo "$left")" yes
reset nodepull
is_eq "too little left: no wait" "$(waits "$(($(date +%s) + 500))")" 0
reset nodepull
is_eq "a bad deadline: the normal wait" "$(waits x1)" 300
L="$D/lock"
mkdir -p "$L/scripts"
cp "$ROOT/scripts/deploy.sh" "$L/scripts/"
printf '#!/usr/bin/env bash\necho "admin $*"\n' > "$L/scripts/admin.sh"
chmod +x "$L/scripts/admin.sh"
step() { (cd "$L" && env -u DEPLOY_LOCK_HELD ./scripts/deploy.sh "$@" 2>&1); }
is_eq "the wait is not passed on" "$(step --lock-wait 5 admin keep v809)" "admin keep v809"
code=0; out="$(step --lock-wait 5x admin deploy)" || code=$?
is_eq "a bad wait is refused" "$code" 1
if command -v flock >/dev/null 2>&1; then
  exec 6>>"$L/.deploy.lock"
  flock 6
  code=0; out="$(step admin deploy 6>&-)" || code=$?
  is_eq "by hand it still stops at once" "$code" 1
  has "and says why" "$out" "another deploy is running (.deploy.lock)"
  code=0; out="$(step --lock-wait 1 admin deploy 6>&-)" || code=$?
  is_eq "a lock that stays held fails the step after the wait" "$code" 1
  lacks "and nothing ran" "$out" "admin deploy"
  step --lock-wait 20 admin deploy 6>&- > "$D/waited" & one=$!
  sleep 1
  is_eq "the step waits while a deploy by hand runs" "$(cat "$D/waited")" ""
  exec 6>&-
  code=0; wait "$one" || code=$?
  is_eq "and runs when it ends" "$code $(cat "$D/waited")" "0 admin deploy"
else
  echo "  skip the wait for the deploy lock: no flock here"
fi

echo "== slot-up.sh pulls both images before the env file"
U="$D/up"
mkdir -p "$U/scripts" "$U/fleet" "$U/env"
cp "$ROOT/scripts/slot-up.sh" "$ROOT/scripts/step-limit.sh" "$U/scripts/"
touch "$U/fleet/slots.yml"
up() { (cd "$U" && PATH="$D/bin:$PATH" FAKE_STATE="$D/state" FAKE_LOG="$D/log" SLOT_BIND=127.0.0.1 SLOT_ENV_DIR="$U/env" bash scripts/slot-up.sh "$@"); }
reset nopull-api
code=0; out="$(up alpha v810 2>&1)" || code=$?
is_eq "a missing api image fails" "$code" 1
has "says which" "$out" "could not pull ghcr.io/o/nodentity-api:v810, nothing changed"
is_eq "no env file written" "$(ls "$U/env" | grep -v turn)" ""
lacks "no compose up" "$(cat "$D/log")" "compose -p slot-alpha"
reset have-ghcr.io_o_nodentity-pages_v810
up alpha v810 >/dev/null 2>&1 || bad "slot-up with the images there"
lacks "a local image is not pulled again" "$(cat "$D/log")" "pull -q ghcr.io/o/nodentity-pages:v810"
has "the missing one is" "$(cat "$D/log")" "pull -q ghcr.io/o/nodentity-api:v810"
is_eq "then the env file" "$(ls "$U/env" | grep -v turn)" "alpha.env"
has "then compose up" "$(cat "$D/log")" "compose -p slot-alpha"
lacks "unchanged slot containers are not recreated" "$(cat "$D/log")" "--force-recreate"

echo "== a pull that hung and comes back never puts an older version over a newer run"
reset
echo v810 > "$D/state/hold"
code=0
up beta v810 > "$D/old.out" 2>&1 &
old=$!
for _ in $(seq 1 100); do [ ! -e "$D/state/held" ] || break; sleep 0.1; done
up beta v811 >/dev/null 2>&1 || bad "the newer run"
is_eq "the newer run is up" "$(grep -c 'compose -p slot-beta' "$D/log")" 1
sum="$(cksum < "$U/env/beta.env")"
touch "$D/state/go"
wait "$old" || code=$?
is_eq "the older one stops" "$code" 1
has "and says why" "$(cat "$D/old.out")" "a newer run took over beta, v810 stops here"
is_eq "without a second compose up" "$(grep -c 'compose -p slot-beta' "$D/log")" 1
is_eq "or touching the env file" "$(cksum < "$U/env/beta.env")" "$sum"
reset
echo v811 > "$D/state/hold"
code=0; NODE_STEP_SECS=2 up beta v811 </dev/null >/dev/null 2>&1 || code=$?
touch "$D/state/go"
is_eq "a slot that hangs ends by itself, so the next one gets its turn" "$code $(grep -c 'compose -p slot-beta' "$D/log")" "124 0"
mkdir -p "$D/pybin"
cat > "$D/pybin/python3" <<'SH'
#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
bash -c 'trap "" TERM; for i in $(seq 1 12); do sleep 0.25; done; touch "$FAKE_STATE/woke"'
SH
chmod +x "$D/pybin/python3"
code=0; FAKE_STATE="$D/state" FAKE_LOG="$D/log" NODE_STEP_SECS=1 SLOP_NODE_NO_SUDO=1 PATH="$D/pybin:$PATH" "$ROOT/scripts/slop-node" --tag v811 --roll api </dev/null >/dev/null 2>&1 || code=$?
is_eq "and so does a roll" "$code $(grep -c 'node.py --tag v811 --roll api' "$D/log")" "124 1"
sleep 3
is_eq "and nothing it started wakes up later" "$([ -e "$D/state/woke" ] && echo woke || echo gone)" "gone"
code=0; bash "$ROOT/scripts/step-limit.sh" 20 bash -c 'echo out; echo err >&2; exit 3' > "$D/o" 2> "$D/e" </dev/null || code=$?
is_eq "a step inside its limit keeps its code and its words" "$code $(cat "$D/o") $(cat "$D/e")" "3 out err"
reset
up beta v812 >/dev/null 2>&1 || bad "the run after that"
is_eq "the next run goes on" "$(grep -c 'compose -p slot-beta' "$D/log")" 1

printf '\n%s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
