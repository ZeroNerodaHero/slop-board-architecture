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

mkdir -p "$D/bin"

cat > "$D/bin/ssh" <<'SH'
#!/usr/bin/env bash
exec sh -c "${*: -1}"
SH

cat > "$D/bin/sudo" <<'SH'
#!/usr/bin/env bash
mode() { cat "$FAKE_STATE/$1" 2>/dev/null || echo there; }
drop() { echo "Connection reset by 10.66.7.2 port 22" >&2; exit 255; }
answer() {
  case "$sql:$1" in
    "SELECT count(*) "*) echo "$1" ;;
    "SELECT 1 "*:1) echo 1 ;;
  esac
}
question() {
  printf 'x' >> "$FAKE_STATE/$1.asked"
  asked="$(wc -c < "$FAKE_STATE/$1.asked" | tr -d ' ')"
  case "$(mode "$1")" in
    there | nodump) answer 1 ;;
    missing) answer 0 ;;
    drop) drop ;;
    blip) [ "$asked" -gt 2 ] || drop; answer 1 ;;
    cut) answer 1; exit 255 ;;
    psql) echo "psql: error: the database system is starting up" >&2; exit 2 ;;
    silent) exit 0 ;;
  esac
}
dump() {
  printf 'PGDMP-%s' "$1"
  [ "$(mode "$1")" != nodump ] || drop
}
sql="${*: -1}"
case "$*" in
  "docker exec database psql -U nodentity -d nodentity -tAc SELECT "*" FROM pg_database WHERE datname = 'debug'") question debug ;;
  "docker exec database psql -U nodentity -d nodentity -tAc SELECT "*" FROM pg_database WHERE datname = 'blog'") question blog ;;
  "docker exec database pg_dump -U nodentity -Fc "*) dump "$sql" ;;
  "docker exec s3 tar -C /data -cf - .") printf 'files'; head -c 1024 /dev/zero ;;
  "docker volume ls -q") ;;
  *) echo "unexpected command on the node: $*" >&2; exit 99 ;;
esac
SH

cat > "$D/bin/sleep" <<'SH'
#!/usr/bin/env bash
printf '%s ' "$1" >> "$FAKE_STATE/slept"
SH
chmod +x "$D/bin/ssh" "$D/bin/sudo" "$D/bin/sleep"

held() {
  local f
  for f in "$D/backups/latest"/*; do
    if [ -d "$f" ]; then printf '%s=%s ' "${f##*/}" "$(cat "$f"/*.gz | gunzip -c | tr -d '\0')"; else printf '%s=%s ' "${f##*/}" "$(cat "$f")"; fi
  done
}

run() {
  rm -rf "${D:?}/state" "${D:?}/backups"
  mkdir -p "$D/state" "$D/backups/20200101-000000"
  touch "$D/backups/20200101-000000/nodentity.dump"
  touch -t 202001010000 "$D/backups/20200101-000000"
  ln -s "$D/backups/20200101-000000" "$D/backups/latest"
  printf '%s\n' "$1" > "$D/state/debug"
  printf '%s\n' "$2" > "$D/state/blog"
  [ ! -e "$D/nodentity-mode" ] || cp "$D/nodentity-mode" "$D/state/nodentity"
  CODE=0
  OUT="$(PATH="$D/bin:$PATH" FAKE_STATE="$D/state" SLOP_BACKUP_DIR="$D/backups" bash "$ROOT/scripts/backup-pull.sh" 2>&1)" || CODE=$?
  HELD="$(held)"
  LEFT="$(cd "$D/backups" && ls -A | grep -c '\.part$' || true)"
  SLEPT="$(cat "$D/state/slept" 2>/dev/null || true)"
  OLD="$([ -d "$D/backups/20200101-000000" ] && echo kept || echo pruned)"
}

works() {
  echo "$1"
  is_eq "$1: succeeds" "$CODE" 0
  is_eq "$1: the backup holds" "$HELD" "$2"
}

stops() {
  echo "$1"
  is_eq "$1: fails" "$([ "$CODE" -ne 0 ] && echo failed || echo "exit 0")" failed
  has "$1: says why" "$OUT" "$2"
  is_eq "$1: latest still points at the last good backup" "$(readlink "$D/backups/latest")" "$D/backups/20200101-000000"
  is_eq "$1: nothing is pruned" "$OLD" kept
  is_eq "$1: no half backup is left" "$LEFT" 0
}

MAIN="nodentity.dump=PGDMP-nodentity s3=files "
DEBUG="debug.dump=PGDMP-debug "
BLOG="blog.dump=PGDMP-blog "

run there there
works "both databases exist" "$BLOG$DEBUG$MAIN"
is_eq "both databases exist: old backups are pruned as before" "$OLD" pruned
is_eq "both databases exist: no waits" "$SLEPT" ""

run missing there
works "no debug database" "$BLOG$MAIN"

run there missing
works "no blog database" "$DEBUG$MAIN"

run missing missing
works "neither database" "$MAIN"
is_eq "neither database: no waits" "$SLEPT" ""

run blip blip
works "two dropped connections per question" "$BLOG$DEBUG$MAIN"
is_eq "two dropped connections per question: waits" "$SLEPT" "10 10 10 10 "

run drop there
stops "the connection drops on debug" "if the debug database exists"
is_eq "the connection drops on debug: waits" "$SLEPT" "10 10 "

run there drop
stops "the connection drops on blog" "if the blog database exists"

run cut there
stops "the connection drops after the answer" "if the debug database exists"

run there psql
stops "psql fails on blog" "if the blog database exists"

run there silent
stops "an empty answer about blog" "if the blog database exists"

run nodump there
stops "the debug dump is cut off" "pg_dump debug failed"

run there nodump
stops "the blog dump is cut off" "pg_dump blog failed"

printf 'nodump\n' > "$D/nodentity-mode"
run there there
stops "the main dump is cut off" "pg_dump nodentity failed"
rm "$D/nodentity-mode"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
