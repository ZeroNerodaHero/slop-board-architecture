#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
script="${BACKUP_SCRIPT:-$root/scripts/backup-pull.sh}"
work="$(mktemp -d)"
fails=0
trap 'chmod -R u+w "$work"; rm -rf "$work"' EXIT

ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fails=$((fails + 1)); }
check() { local what="$1"; shift; if "$@"; then ok "$what"; else bad "$what"; fi; }

mkdir "$work/bin"
cat > "$work/bin/ssh" <<'FAKE'
#!/usr/bin/env bash
cmd="${*: -1}"
case "$cmd" in
  *'pg_database'*) echo 1 ;;
  *'-Fc nodentity'*) printf PGDMP-main ;;
  *'-Fc debug'*) printf PGDMP-debug ;;
  *'-Fc blog'*) printf PGDMP-blog ;;
  *'s3 tar'*) printf tarbytes; [ -z "${FAKE_FAIL:-}" ] || exit 1; head -c 1024 /dev/zero ;;
  *'docker volume ls -q'*) echo end-of-list ;;
  *) echo "unexpected: $cmd" >&2; exit 9 ;;
esac
FAKE
chmod +x "$work/bin/ssh"

new_case() {
  dir="$work/$1"
  status="$dir/backup-status"
  mkdir -p "$dir/backups/20200101-000000"
  touch -t 202001010000 "$dir/backups/20200101-000000"
}
backup() {
  rc=0
  env PATH="$work/bin:$PATH" SLOP_BACKUP_DIR="$dir/backups" SLOP_BACKUP_STATUS_DIR="${STATUS-$status}" "$@" bash "$script" > "$dir/log" 2>&1 || rc=$?
}
a_time() { grep -Eqx '20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z' "$1/last-ok" 2>/dev/null; }
only_the_time() { a_time "$1" && [ "$(wc -c < "$1/last-ok" | tr -d ' ')" = 21 ] && [ "$(ls -A "$1")" = last-ok ]; }
anyone_reads() { [ -n "$(find "$1" -prune -type d -perm -055)" ] && [ -n "$(find "$1/last-ok" -perm -044 2>/dev/null)" ]; }
whole() { [ -s "$dir/backups/latest/nodentity.dump" ] && cat "$dir/backups/latest/s3"/*.gz | gzip -t; }
pruned() { [ ! -e "$dir/backups/20200101-000000" ]; }

new_case whole
before="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
(umask 077; backup; echo "$rc" > "$dir/rc")
after="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
check "a whole backup ends ok" [ "$(cat "$dir/rc")" = 0 ]
check "it leaves one file with only the time" only_the_time "$status"
wrote="$(cat "$status/last-ok" 2>/dev/null || true)"
between() { [[ ! "$wrote" < "$before" && ! "$wrote" > "$after" ]]; }
check "the time is when it ended ($wrote)" between
check "stats can read it whatever the umask" anyone_reads "$status"
check "the backups themselves stay closed" [ -z "$(find "$dir/backups/latest/" -maxdepth 0 -perm -005)" ]

new_case failed
mkdir "$status"
echo 2020-01-01T00:00:00Z > "$status/last-ok"
backup FAKE_FAIL=1
check "a failed backup is not ok (exit $rc)" [ "$rc" != 0 ]
check "a failed backup leaves the old time" [ "$(cat "$status/last-ok")" = 2020-01-01T00:00:00Z ]
backup
check "the next whole one moves it" [ "$(cat "$status/last-ok")" != 2020-01-01T00:00:00Z ]
check "and it is still only the time" only_the_time "$status"

new_case closed
mkdir "$status"
chmod 555 "$status"
if ! touch "$status/try" 2>/dev/null; then
  backup
  check "a folder it cannot write to does not fail the backup (exit $rc)" [ "$rc" = 0 ]
  check "the backup is whole and old ones are still pruned" eval 'whole && pruned'
  check "it says so" grep -q "could not be written to $status" "$dir/log"
fi

new_case taken
echo mine > "$status"
backup
check "a file in the folder's place does not fail the backup (exit $rc)" [ "$rc" = 0 ]
check "the backup is whole and old ones are pruned there too" eval 'whole && pruned'
check "the file is left alone" [ "$(cat "$status")" = mine ]

new_case folder
mkdir -p "$status/last-ok"
backup
check "a folder in the file's place does not fail the backup (exit $rc)" [ "$rc" = 0 ]
check "it says so, and puts nothing in it" eval 'grep -q "could not be written to $status" "$dir/log" && [ -z "$(ls -A "$status/last-ok")" ]'

new_case piped
echo mine > "$status"
rc=0
{ env PATH="$work/bin:$PATH" SLOP_BACKUP_DIR="$dir/backups" SLOP_BACKUP_STATUS_DIR="$status" bash -c 'sleep 1; exec bash "$0"' "$script" 2>&1 >/dev/null || echo "$?" > "$dir/rc"; } | true
check "nobody reading the warning does not fail the backup" [ ! -e "$dir/rc" ]
check "nor stop old ones from being pruned" eval 'whole && pruned'

new_case elsewhere
STATUS="" backup
check "a backup to another folder is ok (exit $rc)" [ "$rc" = 0 ]
check "it does not pass for the nightly one" [ "$(ls "$dir")" = "$(printf 'backups\nlog')" ]
check "it says so" grep -q 'stats does not see this backup' "$dir/log"

usual_folder() {
  sed -n '/^DIR=/p; /^STATUS_DIR=/p; /STATUS_DIR=\/srv/p' "$script" > "$work/settings"
  echo 'echo "$STATUS_DIR"' >> "$work/settings"
  [ "$(env -u SLOP_BACKUP_DIR -u SLOP_BACKUP_STATUS_DIR bash "$work/settings")" = /srv/backup-status ] &&
    [ "$(SLOP_BACKUP_DIR=/srv/backups/ bash "$work/settings")" = /srv/backup-status ] &&
    [ -z "$(SLOP_BACKUP_DIR=/srv/other bash "$work/settings")" ]
}
check "the nightly one goes to /srv/backup-status, no other does" usual_folder

mounts="$(sed -n 's/^ *- \(.*:\/backup-status.*\)$/\1/p' "$root/monitor/beside-app.yml")"
check "stats mounts that folder read-only" [ "$mounts" = '${STATS_BACKUP_STATUS_DIR:-/srv/backup-status}:/backup-status:ro' ]
no_backups_mount() { ! grep -rqE '/srv/backups|/srv/?:' "$root"/monitor/*.yml; }
check "stats never mounts the backups" no_backups_mount

[ "$fails" = 0 ] || { printf '%s failed\n' "$fails"; exit 1; }
echo "all good"
