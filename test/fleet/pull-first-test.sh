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
  " pull "*) case "$last" in *nodentity-api:*) [ -e "$S/nopull-api" ] && exit 1 ;; *nodentity-pages:*) [ -e "$S/nopull-pages" ] && exit 1 ;; esac; exit 0 ;;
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
is_eq "partial_deploy pulls before it writes" "$order" "pull_targets setup_images_mode redeploy_targets"

echo "== slot-apply.sh pulls on the node before the edge step"
A="$D/apply"
mkdir -p "$A/scripts" "$A/bin"
cp "$ROOT/scripts/slot-apply.sh" "$A/scripts/slot-apply.sh"
cat > "$A/scripts/deploy.sh" <<'SH'
#!/usr/bin/env bash
printf 'deploy.sh %s\n' "$*" >> "$FAKE_LOG"
SH
cat > "$A/bin/ssh" <<'SH'
#!/usr/bin/env bash
last="${*: -1}"
printf 'ssh %s\n' "$last" >> "$FAKE_LOG"
case "$last" in *"--pull"*) [ -e "$FAKE_STATE/nodepull" ] || exit 1 ;; esac
case "$last" in *"deploy.sh admin"*) [ -e "$FAKE_STATE/adminfail" ] && exit 1 ;; esac
case "$last" in *"sudo bash"*|*"sudo sh"*) echo "sudo: a password is required" >&2; exit 1 ;; esac
exit 0
SH
chmod +x "$A/scripts/slot-apply.sh" "$A/scripts/deploy.sh" "$A/bin/ssh"
printf 'SLOTS_NODE_SSH=node1\nSLOTS_NODE_DIR=STREAM/x\n' > "$A/.env"
gitq() { git -C "$A" -c user.email=t@example.com -c user.name=t "$@"; }
gitq init -q
gitq add scripts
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
is_eq "pull, edge, roll, then the prune" "$(sed -E 's/.*(--pull|--images|--roll| prune).*/\1/' "$D/log" | xargs)" "--pull --images --roll prune"
has "the pull names the version" "$(cat "$D/log")" "slop-node --pull v810"
has "the node checks out the tag's commit first" "$(cat "$D/log")" "ng checkout -q --detach $C810 && sudo ./scripts/slop-node --pull v810"
has "and refuses a node with local changes" "$(cat "$D/log")" "the node checkout has local changes"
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
has "admin keeps the live images under the old version" "$(cat "$D/log")" "sudo ./scripts/deploy.sh admin keep v809 && sudo ./scripts/deploy.sh admin deploy"
has "and so does blog" "$(cat "$D/log")" "sudo ./scripts/deploy.sh blog keep v809 && sudo ./scripts/deploy.sh blog deploy"
lacks "no sudo bash on the node" "$(cat "$D/log")" "sudo bash"
is_eq "every sudo is a script or the pull" "$(grep -oE 'sudo [^ ]+' "$D/log" | grep -vcE '^sudo (\./scripts/[a-z.-]+|git)$')" 0
is_eq "neither runs on the edge" "$(grep -c '^deploy.sh \(admin\|blog\)' "$D/log")" 0
is_eq "admin and blog go over ssh" "$(grep -c '^ssh .*deploy.sh \(admin\|blog\)' "$D/log")" 2
is_eq "the roll comes before admin and blog" "$(sed -nE 's/.*(--roll|deploy\.sh admin|deploy\.sh blog).*/\1/p' "$D/log" | xargs)" "--roll deploy.sh admin deploy.sh blog"
reset nodepull adminfail
code=0; out="$(SLOT_FROM=v809 apply promote main v810 frontend api chat events admin-web blog 2>&1)" || code=$?
is_eq "a failed admin fails the promote" "$code" 1
has "and says the roll is done" "$out" "the main deploy is done but admin did not deploy"
has "the roll still ran" "$(cat "$D/log")" "--roll api"
has "blog still ran" "$(cat "$D/log")" "deploy.sh blog deploy"
has "the prune still ran" "$(cat "$D/log")" "deploy.sh prune"
reset nodepull
SLOT_FROM=v809 apply promote main v810 frontend admin-api >/dev/null 2>&1 || bad "admin with nothing to roll"
has "admin runs with nothing to roll" "$(cat "$D/log")" "sudo ./scripts/deploy.sh admin deploy"
reset nodepull
SLOT_FROM=v810 SLOT_ROLLBACK=1 apply promote main v809 frontend admin-web blog >/dev/null 2>&1 || bad "a rollback with admin and blog"
has "a rollback puts admin back on the kept images" "$(cat "$D/log")" "sudo ./scripts/deploy.sh admin rollback v809"
has "and blog" "$(cat "$D/log")" "./scripts/deploy.sh blog rollback v809"
lacks "a rollback builds nothing" "$(cat "$D/log")" "admin deploy"
reset nodepull
SLOT_FROM=v810 SLOT_ROLLBACK=1 apply promote main v809 frontend api >/dev/null 2>&1 || bad "a rollback with a roll"
has "a rollback checks out the older tag on the node" "$(cat "$D/log")" "ng checkout -q --detach $C809 && sudo ./scripts/slop-node --pull v809"
reset nodepull
SLOT_FROM=v809 apply promote main v810 admin-api >/dev/null 2>&1 || bad "admin alone"
has "admin alone checks out the tag before it builds" "$(cat "$D/log")" "ng checkout -q --detach $C810 && sudo ./scripts/deploy.sh admin keep v809"

echo "== the node runs git as itself when it owns the checkout"
git clone -q --bare "$A" "$D/origin.git"
git clone -q "$D/origin.git" "$D/node"
git -C "$D/node" checkout -q --detach v809
mkdir -p "$D/sudobin"
cat > "$D/sudobin/sudo" <<'SH'
#!/usr/bin/env bash
printf 'sudo %s\n' "$*" >> "$FAKE_SUDO_LOG"
[ "$1" = git ] && exec "$@"
exit 0
SH
chmod +x "$D/sudobin/sudo"
reset nodepull
apply promote main v810 frontend api >/dev/null 2>&1 || bad "a promote for the node run"
remote="$(grep -m1 'slop-node --pull v810' "$D/log" | sed 's/^ssh cd [^ ]* && //')"
: > "$D/sudo.log"
(cd "$D/node" && PATH="$D/sudobin:$PATH" FAKE_SUDO_LOG="$D/sudo.log" bash -c "$remote") || bad "the node command runs"
is_eq "the node is on v810" "$(git -C "$D/node" rev-parse HEAD)" "$C810"
is_eq "no sudo git for a checkout it owns" "$(grep -c '^sudo git' "$D/sudo.log")" 0
has "slop-node still runs under sudo" "$(cat "$D/sudo.log")" "sudo ./scripts/slop-node --pull v810"
is_eq "nothing in .git is root's" "$(find "$D/node/.git" -uid 0 | wc -l | tr -d ' ')" 0
echo edited > "$D/node/scripts/marker"
code=0; out="$(cd "$D/node" && PATH="$D/sudobin:$PATH" FAKE_SUDO_LOG="$D/sudo.log" bash -c "$remote" 2>&1)" || code=$?
is_eq "a node with local changes is refused" "$code" 1
has "and says so" "$out" "the node checkout has local changes"
reset nodepull
apply promote main v810 frontend api >/dev/null 2>&1 || bad "a promote without admin"
lacks "admin and blog only when named" "$(cat "$D/log")" "deploy.sh admin"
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
else
  echo "  skip the deploy lock checks: no flock here"
fi

echo "== slot-up.sh pulls both images before the env file"
U="$D/up"
mkdir -p "$U/scripts" "$U/fleet" "$U/env"
cp "$ROOT/scripts/slot-up.sh" "$U/scripts/slot-up.sh"
touch "$U/fleet/slots.yml"
up() { (cd "$U" && PATH="$D/bin:$PATH" FAKE_STATE="$D/state" FAKE_LOG="$D/log" SLOT_BIND=127.0.0.1 SLOT_ENV_DIR="$U/env" bash scripts/slot-up.sh "$@"); }
reset nopull-api
code=0; out="$(up alpha v810 2>&1)" || code=$?
is_eq "a missing api image fails" "$code" 1
has "says which" "$out" "could not pull ghcr.io/o/nodentity-api:v810, nothing changed"
is_eq "no env file written" "$(ls "$U/env")" ""
lacks "no compose up" "$(cat "$D/log")" "compose -p slot-alpha"
reset have-ghcr.io_o_nodentity-pages_v810
up alpha v810 >/dev/null 2>&1 || bad "slot-up with the images there"
lacks "a local image is not pulled again" "$(cat "$D/log")" "pull -q ghcr.io/o/nodentity-pages:v810"
has "the missing one is" "$(cat "$D/log")" "pull -q ghcr.io/o/nodentity-api:v810"
is_eq "then the env file" "$(ls "$U/env")" "alpha.env"
has "then compose up" "$(cat "$D/log")" "compose -p slot-alpha"
lacks "unchanged slot containers are not recreated" "$(cat "$D/log")" "--force-recreate"

printf '\n%s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
