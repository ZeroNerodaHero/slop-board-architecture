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
grep -q '^main() {' "$D/fns.sh" || { echo "deploy.sh has no main()"; exit 1; }
cp "$ROOT/scripts/deploy.sh" "$D/repo/scripts/deploy.sh"
touch "$D/repo/docker-compose.yml"

(
  cd "$D/repo"
  git init -q
  git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "stats: the release commit (#961)"
  git tag v826
  git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "docs: a later commit"
)
TAGGED="$(git -C "$D/repo" rev-parse v826)"
HEAD_SHA="$(git -C "$D/repo" rev-parse HEAD)"

cat > "$D/bin/docker" <<'SH'
#!/usr/bin/env bash
S="${FAKE_STATE:?}"
last="${*: -1}"
case " $* " in
  " info "*) exit 0 ;;
  *" compose ps -q "*) [ -e "$S/$last.exists" ] && echo "id-$last"; exit 0 ;;
  *" compose exec "*" api release "*)
    printf '%s\n' "$*" >> "$FAKE_LOG"
    case "$(cat "$S/mode" 2>/dev/null)" in
      fail) echo "error returned from database: permission denied for table deploys" >&2; exit 1 ;;
      hang) sleep 5; exit 0 ;;
      dup) echo "v826 already recorded"; exit 0 ;;
      migrated)
        echo "[2026-12-23T10:02:55Z INFO  hub api::schema] migration 0008-board-file-after-ten-pictures applied" >&2
        echo "[2026-12-23T10:02:55Z INFO  hub api::schema] migration 0009-next applied" >&2
        echo v826; exit 0 ;;
      half)
        echo "[2026-12-23T10:02:55Z INFO  hub api::schema] migration 0008-board-file-after-ten-pictures applied" >&2
        echo "schema: migration 0009-next: error returned from database: canceling statement due to lock timeout" >&2
        exit 101 ;;
      *) echo v826; exit 0 ;;
    esac ;;
  " inspect "*)
    [ -e "$S/$last.exists" ] || exit 1
    echo "running healthy 0 0"; exit 0 ;;
esac
exit 0
SH
chmod +x "$D/bin/docker"

run() {
  (
    cd "$D/repo"
    export PATH="$D/bin:$PATH" FAKE_STATE="$D/state" FAKE_LOG="$D/log" SLOP_DEPLOYER=tester RECORD_TIMEOUT="${RECORD_TIMEOUT:-120}"
    set +eu
    . "$D/fns.sh"
    set -euo pipefail
    check_credential_helper() { :; }
    ENV_FILE=.env DOCKER=(docker)
    "$@"
  )
}

reset() {
  find "${D:?}/state" -type f -delete
  : > "$D/log"
  for c in "$@"; do touch "$D/state/$c.exists"; done
}

edge() { printf 'COMPOSE_FILE=docker-compose.yml:fleet/hub.yml:fleet/edge.yml\n' > "$D/repo/.env"; }
hub() { printf 'COMPOSE_FILE=docker-compose.yml:fleet/hub.yml\n' > "$D/repo/.env"; }

echo "== the edge checks only what it runs"
edge
reset frontend fleet agent
swapped="$(run eval 'TARGETS=(frontend api); swapped_containers' 2>&1)"
is_eq "frontend api on the edge waits for frontend, fleet and agent" "$(printf '%s' "$swapped" | xargs)" "frontend fleet agent"
out="$(run eval 'TARGETS=(frontend api); read -r -a s <<< "$(swapped_containers)"; check_swapped "${s[@]}"; echo passed' 2>&1)" || true
has "and passes with no api, chat or events on the box" "$out" "passed"
lacks "no redeploy failed" "$out" "redeploy failed"

echo "== a hub still checks its app containers"
hub
swapped="$(run eval 'TARGETS=(api); swapped_containers' 2>&1)"
has "api on a hub waits for api" "$swapped" "api "
has "and chat" "$swapped" "chat"

echo "== the edge records through fleet with the tag's commit"
edge
reset frontend fleet agent
out="$(run eval 'RELEASE=v826; record_release' 2>&1)" || bad "recording ended well ($out)"
log="$(cat "$D/log")"
has "exec goes to fleet" "$log" "compose exec -T -e RUST_LOG=warn"
has "fleet runs api release with v826 and the tag's commit" "$log" "fleet api release v826 $TAGGED"
lacks "not the checkout's HEAD" "$log" "$HEAD_SHA"
has "the subject is the release commit's" "$log" "DEPLOY_SUBJECT=stats: the release commit (#961)"
has "the deployer is named" "$log" "DEPLOYED_BY=tester"
has "and it says so" "$out" "release v826 ${TAGGED:0:8} recorded"
is_eq "one call" "$(grep -c 'api release' "$D/log")" 1
has "with nothing waiting it says no migration was applied" "$out" "migrations applied by the release step: none"
has "the call lets the migration lines through" "$log" "RUST_LOG=warn,api::schema=info"

echo "== the migrations the release step applied are named"
reset fleet
echo migrated > "$D/state/mode"
out="$(run eval 'RELEASE=v826; record_release' 2>&1)" || bad "a record that migrated ended well ($out)"
has "both, in order" "$out" "migrations applied by the release step: 0008-board-file-after-ten-pictures 0009-next"
has "and the release is recorded" "$out" "release v826 ${TAGGED:0:8} recorded"
reset fleet
echo half > "$D/state/mode"
code=0; out="$(run eval 'RELEASE=v826; record_release' 2>&1)" || code=$?
is_eq "a migration that misses its lock fails the record" "$code" 1
has "the one before it is still named" "$out" "migrations applied by the release step: 0008-board-file-after-ten-pictures"
has "the missed one is the reason" "$out" "migration 0009-next: error returned from database: canceling statement due to lock timeout"
lacks "it never says none" "$out" "release step: none"

echo "== a hub records through api"
hub
reset api agent
run eval 'RELEASE=v826; record_release' >/dev/null 2>&1 || bad "hub record"
has "exec goes to api" "$(cat "$D/log")" " api api release v826 $TAGGED"

echo "== the newest row already is this release"
edge
reset fleet
echo dup > "$D/state/mode"
out="$(run eval 'RELEASE=v826; record_release' 2>&1)" || bad "a duplicate is not a failure"
has "nothing added" "$out" "already the newest row"

echo "== a failed record is loud, and the deploy stays good"
edge
reset fleet
echo fail > "$D/state/mode"
code=0; out="$(run eval 'RELEASE=v826; record_release' 2>&1)" || code=$?
is_eq "record_release itself fails" "$code" 1
has "loud" "$out" "RELEASE v826 WAS NOT RECORDED"
has "why" "$out" "permission denied for table deploys"
has "the command to fix it" "$out" "./scripts/deploy.sh release v826"
code=0; run eval 'RELEASE=v826; ok=1; if [ "$ok" -eq 1 ]; then record_release || true; fi; [ "$ok" -eq 1 ]' >/dev/null 2>&1 || code=$?
is_eq "the deploy's own status stays 0" "$code" 0
grep -q 'record_release || true' "$ROOT/scripts/deploy.sh" && ok "deploy.sh calls it so" || bad "deploy.sh calls it so"
lacks "every caller ignores its status" "$(grep -n 'record_release' "$ROOT/scripts/deploy.sh" | grep -v 'record_release() {' | grep -v '^[0-9]*:  record_release$' | grep -v 'record_release || true')" "record_release"

echo "== a record that hangs ends"
edge
reset fleet
echo hang > "$D/state/mode"
start="$(date +%s)"
code=0; out="$(RECORD_TIMEOUT=1 run eval 'RELEASE=v826; record_release' 2>&1)" || code=$?
is_eq "it fails" "$code" 1
has "says why" "$out" "why: no answer in 1s: postgres did not answer, or a migration is still running"
[ $(( $(date +%s) - start )) -lt 5 ] && ok "within the limit" || bad "within the limit"

echo "== deploy.sh release v<n>"
edge
reset fleet
out="$(run eval 'RECORD_ARG=v826; record_only' 2>&1)" || bad "record_only ($out)"
has "records through fleet" "$(cat "$D/log")" "fleet api release v826 $TAGGED"
reset
code=0; out="$(run eval 'RECORD_ARG=v826; record_only' 2>&1)" || code=$?
is_eq "no fleet here: refused" "$code" 1
has "and says why" "$out" "the fleet container is not up here"
for args in "release" "release latest" "release v01" "release v826 api" "--pull release v826"; do
  code=0; out="$(cd "$D/repo" && PATH="$D/bin:$PATH" bash scripts/deploy.sh $args 2>&1)" || code=$?
  is_eq "deploy.sh $args is refused" "$code" 1
done
has "usage names the form" "$(cd "$D/repo" && bash scripts/deploy.sh release 2>&1 || true)" "./scripts/deploy.sh release v<n>"

printf '\n%s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
