#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
D="$(mktemp -d)"
PASS=0
FAIL=0

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }

trap 'rm -rf "$D"' EXIT

mkdir -p "$D/bin"
cat > "$D/bin/docker" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  ps) echo abc123 ;;
  inspect)
    case "$3" in
      '{{.Config.Image}}') echo ghcr.io/owner/nodentity-api:v12 ;;
      *Networks*) echo nodentity_default ;;
      *Config.Env*) printf 'DATABASE_URL=%s\nREDIS_URL=redis://redis:6379/0\nBUILD=livebuild\nBUILD_VERSION=v11\nBOARD_ANON_KEY=x\nBOARD_POSTER_KEY=y\n' "$FAKE_DB_URL" ;;
    esac ;;
  exec) echo exec >> "$FAKE_OUT.exec" ;;
  image)
    case "${4:-}" in
      *Labels*) echo "${FAKE_LABEL:-}" ;;
    esac ;;
  rm) ;;
  run)
    printf 'db=%s args=%s\n' "$([ "${DATABASE_URL:-}" = "$FAKE_DB_URL" ] && echo live || echo other)" "$*" >> "$FAKE_OUT.migrate"
    exit "${FAKE_MIGRATE_EXIT:-0}" ;;
  compose)
    printf 'SLOT_DATABASE_URL=%s\n' "${SLOT_DATABASE_URL:-}" > "$FAKE_OUT"
    printf 'SLOT_MIGRATE=%s\n' "${SLOT_MIGRATE:-}" >> "$FAKE_OUT"
    shift
    while [ $# -gt 0 ]; do
      [ "$1" != -f ] || { cp "$2" "$FAKE_OUT.yml"; shift; }
      shift
    done ;;
esac
SH
chmod +x "$D/bin/docker"
cat > "$D/bin/timeout" <<'SH'
#!/usr/bin/env bash
[ "$1" != -s ] || shift 2
shift
exec "$@"
SH
chmod +x "$D/bin/timeout"

live="postgres://nodentity:pw@database:5432/nodentity"

up() {
  rm -f "$D/out" "$D/out.exec" "$D/out.migrate"
  (cd "$ROOT" && PATH="$D/bin:$PATH" FAKE_OUT="$D/out" FAKE_DB_URL="$2" SLOT_BIND=127.0.0.1 SLOT_ENV_DIR="$D/env" \
    ./scripts/slot-up.sh "$1" v12) >/dev/null 2>&1
}

for slot in alpha beta charlie; do
  echo "$slot"
  up "$slot" "$live" && st=0 || st=$?
  is "$slot comes up" "$st" 0
  is "$slot gets the live database" "$(sed -n 's/^SLOT_DATABASE_URL=//p' "$D/out")" "$live"
  is "$slot sets no migrate flag of its own" "$(sed -n 's/^SLOT_MIGRATE=//p' "$D/out")" ""
  is "$slot compose never migrates" "$(grep -c 'SLOT_MIGRATE: "0"' "$D/out.yml")" 1
  is "$slot keeps its own image build" "$(grep -c '^BUILD=' "$D/env/$slot.env")" 0
  is "$slot reports its own tag" "$(grep '^BUILD_VERSION=' "$D/env/$slot.env")" BUILD_VERSION=v12
  is "$slot makes no database" "$([ -e "$D/out.exec" ] && echo yes || echo no)" no
  up "$slot" "postgres://nodentity:pw@database:5432/nodentity_beta" && st=0 || st=$?
  is "$slot refuses a database other than the live one" "$([ "$st" -ne 0 ] && [ ! -e "$D/out" ] && echo refused)" refused
done

echo "a build that can migrate applies live migrations first"
export FAKE_LABEL=1
up beta "$live" && st=0 || st=$?
is "beta comes up after its migrations" "$st" 0
is "the migrator gets the live database" "$(sed -n 's/^db=\([a-z]*\) .*/\1/p' "$D/out.migrate")" live
is "the migrator runs only additive migrations" "$(grep -c 'nodentity-api:v12 migrate-additive$' "$D/out.migrate")" 1
is "the migrator runs on the api network" "$(grep -c -- '--network nodentity_default' "$D/out.migrate")" 1
export FAKE_MIGRATE_EXIT=3
up beta "$live" && st=0 || st=$?
is "a refused migration holds beta where it is" "$([ "$st" -ne 0 ] && [ ! -e "$D/out" ] && echo held)" held
unset FAKE_MIGRATE_EXIT FAKE_LABEL
up beta "$live" && st=0 || st=$?
is "an older build without the migrator comes up as before" "$st:$([ -e "$D/out.migrate" ] && echo ran || echo skipped)" 0:skipped

echo "the scripts name no other database"
is "no nodentity_beta" "$(grep -c nodentity_beta "$ROOT/scripts/slot-up.sh" "$ROOT/scripts/slot-apply.sh" "$ROOT/fleet/slots.yml" | grep -vc ':0$')" 0

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
