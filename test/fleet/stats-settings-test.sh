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

mkdir -p "$D/bin" "$D/repo/scripts" "$D/repo/monitor"
sed '$d' "$ROOT/scripts/deploy.sh" > "$D/fns.sh"
grep -q '^main() {' "$D/fns.sh" || { echo "deploy.sh has no main()"; exit 1; }
cp "$ROOT/scripts/stats-follow.sh" "$D/repo/scripts/stats-follow.sh"

cat > "$D/bin/docker" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_LOG"
case " $* " in
  " inspect --format "*) echo sha256:old ;;
  " pull "*) [ -z "${NO_PULL:-}" ] || { echo "toomanyrequests" >&2; exit 1; } ;;
  *" up --dry-run "*) echo "Container monitor Recreate" ;;
  " ps -aq "*) [ -z "${HALF_MADE:-}" ] || echo abc123 ;;
  *" --no-build monitor ") [ -z "${HALF_MADE:-}" ] || exit 1 ;;
esac
exit 0
SH
chmod +x "$D/bin/docker"
export FAKE_LOG="$D/docker.log"

ID_OK='STATS_GITHUB_CLIENT_ID=Iv1.secretid-xyz'
SECRET_OK='STATS_GITHUB_CLIENT_SECRET=topsecret-value-123'
IDS_OK='STATS_GITHUB_ALLOWED_IDS=19499098,77'

write_env() { printf '%s\n' "IMAGES=ghcr.io/o/" "$@" > "$D/repo/.env"; }

deploy_monitor_run() {
  : > "$FAKE_LOG"
  (
    cd "$D/repo"
    . "$D/fns.sh"
    ENV_FILE=.env DOCKER=(docker)
    wait_monitor() { :; }
    allow_slots_runner() { :; }
    deploy_monitor
  ) 2>&1
}

follow_run() {
  : > "$FAKE_LOG"
  (cd "$D/repo" && DEPLOY_LOCK_HELD=1 PATH="$D/bin:$PATH" scripts/stats-follow.sh swap v901 v900) 2>&1
}

check() {
  local name="$1" key="$2" code="$3"
  shift 3
  write_env "$@"
  local out rc
  out="$(PATH="$D/bin:$PATH" deploy_monitor_run)" && rc=0 || rc=$?
  is_eq "deploy.sh stats refuses $name" "$rc" 1
  has "deploy.sh names $key" "$out" "$key"
  lacks "deploy.sh brings nothing up for $name" "$(cat "$FAKE_LOG")" " up "
  for v in secretid-xyz topsecret-value-123 19499098 notanid; do lacks "deploy.sh does not print a value ($name)" "$out" "$v"; done
  out="$(follow_run)" && rc=0 || rc=$?
  is_eq "stats-follow swap holds $name" "$rc" "$code"
  has "stats-follow names $key" "$out" "$key"
  is_eq "stats-follow runs no docker for $name" "$(cat "$FAKE_LOG")" ""
  for v in secretid-xyz topsecret-value-123 19499098 notanid; do lacks "stats-follow does not print a value ($name)" "$out" "$v"; done
}

echo "== a bad github setting stops the monitor start and the swap"
check "a missing client id" STATS_GITHUB_CLIENT_ID 4 "$SECRET_OK" "$IDS_OK"
check "an empty client id" STATS_GITHUB_CLIENT_ID 4 'STATS_GITHUB_CLIENT_ID=' "$SECRET_OK" "$IDS_OK"
check "an empty secret" STATS_GITHUB_CLIENT_SECRET 5 "$ID_OK" 'STATS_GITHUB_CLIENT_SECRET=""' "$IDS_OK"
check "no allowlist" STATS_GITHUB_ALLOWED_IDS 6 "$ID_OK" "$SECRET_OK"
check "a login in the allowlist" STATS_GITHUB_ALLOWED_IDS 6 "$ID_OK" "$SECRET_OK" 'STATS_GITHUB_ALLOWED_IDS=19499098,notanid'
check "a trailing comma" STATS_GITHUB_ALLOWED_IDS 6 "$ID_OK" "$SECRET_OK" 'STATS_GITHUB_ALLOWED_IDS=19499098,'
check "a semicolon list" STATS_GITHUB_ALLOWED_IDS 6 "$ID_OK" "$SECRET_OK" 'STATS_GITHUB_ALLOWED_IDS=19499098;77'

echo "== good settings go ahead"
write_env "$ID_OK" "$SECRET_OK" "$IDS_OK"
out="$(PATH="$D/bin:$PATH" deploy_monitor_run)" && rc=0 || rc=$?
is_eq "deploy.sh stats starts the monitor" "$rc" 0
has "it brings the monitor up" "$(cat "$FAKE_LOG")" "compose -p monitor"
write_env "$ID_OK" "$SECRET_OK" 'STATS_GITHUB_ALLOWED_IDS="19499098, 77"'
out="$(follow_run)" && rc=0 || rc=$?
is_eq "stats-follow swaps with a spaced, quoted list" "$rc" 0
has "it brings the new monitor up" "$(cat "$FAKE_LOG")" "up -d --no-deps --no-build monitor"
has "it says so right before the switch" "$out" "switching monitor to v901"
out="$(SLOT_STOP_AT=$(($(date +%s) + 1200)) follow_run)" && rc=0 || rc=$?
is_eq "a swap with time left goes on" "$rc" 0
out="$(SLOT_STOP_AT=$(($(date +%s) + 200)) follow_run)" && rc=0 || rc=$?
is_eq "a swap with too little time left stops as nothing changed" "$rc" 3
has "it says why" "$out" "too little time left"
lacks "it never says it switches" "$out" "switching monitor"
is_eq "it brings nothing up" "$(grep ' up ' "$FAKE_LOG" | grep -vc -- --dry-run || true)" 0
write_env "$ID_OK" "$SECRET_OK" "$IDS_OK"
out="$(NO_PULL=1 follow_run)" && rc=0 || rc=$?
is_eq "a refused pull ends as nothing changed" "$rc" 3
is_eq "its last line names the image" "$(printf '%s\n' "$out" | tail -n 1)" "could not pull ghcr.io/o/nodentity-api:v901"
is_eq "it backs up, tags and starts nothing" "$(grep -Ec '^(run|tag|compose) ' "$FAKE_LOG" || true)" 0
write_env 'STATS_GITHUB_ALLOWED_IDS=notanid'
: > "$FAKE_LOG"
out="$(cd "$D/repo" && DEPLOY_LOCK_HELD=1 PATH="$D/bin:$PATH" scripts/stats-follow.sh rollback v900 v901 2>&1)" && rc=0 || rc=$?
is_eq "a rollback is never held" "$rc" 0
is_eq "a rollback with nothing half made brings it up once" "$(grep -c ' up ' "$FAKE_LOG")" 1
: > "$FAKE_LOG"
(cd "$D/repo" && HALF_MADE=1 DEPLOY_LOCK_HELD=1 PATH="$D/bin:$PATH" scripts/stats-follow.sh rollback v900 v901) >/dev/null 2>&1 && rc=0 || rc=$?
is_eq "a rollback after a cut swap goes on when the first try fails" "$rc" 0
is_eq "it lets compose clear the half made container first" "$(grep ' up ' "$FAKE_LOG" | sed 's/.* up //')" "-d --no-deps --no-build monitor
-d --no-deps --no-build --force-recreate monitor"
lacks "a rollback removes nothing itself" "$(cat "$FAKE_LOG")" "rm "
has "a rollback makes a new container, so a late stop of the old one does not end it" "$(cat "$FAKE_LOG")" "--force-recreate monitor"

echo
echo "passed $PASS, failed $FAIL"
[ "$FAIL" -eq 0 ]
