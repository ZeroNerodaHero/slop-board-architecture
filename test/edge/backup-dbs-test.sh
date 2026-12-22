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
cmd="${*: -1}"
mode() { cat "$FAKE_STATE/$1" 2>/dev/null || echo there; }
question() {
  printf 'x' >> "$FAKE_STATE/$1.asked"
  asked="$(wc -c < "$FAKE_STATE/$1.asked" | tr -d ' ')"
  case "$(mode "$1")" in
    there) echo 1 ;;
    missing) echo 0 ;;
    drop) echo "Connection reset by 10.66.7.2 port 22" >&2; exit 255 ;;
    blip) [ "$asked" -gt 1 ] || { echo "Connection reset by 10.66.7.2 port 22" >&2; exit 255; }; echo 1 ;;
    cut) echo 1; exit 255 ;;
    psql) echo "psql: error: the database system is starting up" >&2; exit 2 ;;
    silent) exit 0 ;;
  esac
}
case "$cmd" in
  *"datname = 'debug'"*) question debug ;;
  *"datname = 'blog'"*) question blog ;;
  *"pg_dump -U nodentity -Fc nodentity"*) printf 'PGDMP-nodentity' ;;
  *"pg_dump -U nodentity -Fc debug"*) printf 'PGDMP-debug' ;;
  *"pg_dump -U nodentity -Fc blog"*) printf 'PGDMP-blog' ;;
  *"docker exec s3 tar"*) printf 'files' ;;
  *) echo "unexpected ssh command: $cmd" >&2; exit 99 ;;
esac
SH
printf '#!/usr/bin/env bash\nexit 0\n' > "$D/bin/sleep"
chmod +x "$D/bin/ssh" "$D/bin/sleep"

run() {
  local db
  rm -rf "$D/state" "$D/backups"
  mkdir -p "$D/state" "$D/backups/20200101-000000"
  touch "$D/backups/20200101-000000/nodentity.dump"
  touch -t 202001010000 "$D/backups/20200101-000000"
  ln -s "$D/backups/20200101-000000" "$D/backups/latest"
  printf '%s\n' "$1" > "$D/state/debug"
  printf '%s\n' "$2" > "$D/state/blog"
  CODE=0
  OUT="$(PATH="$D/bin:$PATH" FAKE_STATE="$D/state" SLOP_BACKUP_DIR="$D/backups" bash "$ROOT/scripts/backup-pull.sh" 2>&1)" || CODE=$?
  FILES="$(cd "$D/backups/latest/" && ls | tr '\n' ' ')"
  OLD="$([ -d "$D/backups/20200101-000000" ] && echo kept || echo pruned)"
}

works() {
  echo "$1"
  is_eq "$1: succeeds" "$CODE" 0
  is_eq "$1: the backup holds" "$FILES" "$2"
}

stops() {
  echo "$1"
  is_eq "$1: fails" "$([ "$CODE" -ne 0 ] && echo failed || echo "exit 0")" failed
  has "$1: names the database" "$OUT" "$2"
  is_eq "$1: latest still points at the last good backup" "$(readlink "$D/backups/latest")" "$D/backups/20200101-000000"
  is_eq "$1: nothing is pruned" "$OLD" kept
}

run there there
works "both databases exist" "blog.dump debug.dump nodentity.dump s3.tar.gz "
is_eq "both databases exist: old backups are pruned as before" "$OLD" pruned

run missing there
works "no debug database" "blog.dump nodentity.dump s3.tar.gz "

run there missing
works "no blog database" "debug.dump nodentity.dump s3.tar.gz "

run missing missing
works "neither database" "nodentity.dump s3.tar.gz "

run blip blip
works "one dropped connection per question" "blog.dump debug.dump nodentity.dump s3.tar.gz "

run drop there
stops "the connection drops on debug" "debug database"

run there drop
stops "the connection drops on blog" "blog database"

run cut there
stops "the connection drops after the answer" "debug database"

run there psql
stops "psql fails on blog" "blog database"

run there silent
stops "an empty answer about blog" "blog database"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
