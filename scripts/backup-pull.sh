#!/usr/bin/env bash
set -euo pipefail

HOST="${SLOP_BACKUP_HOST:-thinkpad}"
DIR="${SLOP_BACKUP_DIR:-/srv/backups}"
LIMIT="${SLOP_BACKUP_LIMIT:-1h}"
KEEP_DAYS="${SLOP_BACKUP_KEEP_DAYS:-14}"
STATUS_DIR="${SLOP_BACKUP_STATUS_DIR:-}"
if [ -z "$STATUS_DIR" ] && [ "${DIR%/}" = /srv/backups ]; then STATUS_DIR=/srv/backup-status; fi
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15 "$HOST")

die() { printf 'backup-pull: %s\n' "$*" >&2; exit 1; }

has_db() {
  local answer try
  for try in 1 2 3; do
    [ "$try" = 1 ] || sleep 10
    answer="$("${SSH[@]}" "sudo docker exec database psql -U nodentity -d nodentity -tAc \"SELECT count(*) FROM pg_database WHERE datname = '$1'\"")" || continue
    case "$answer" in
      1) return 0 ;;
      0) return 1 ;;
    esac
  done
  die "could not find out if the $1 database exists"
}

case "${1:-}" in
  -h|--help)
    cat <<USAGE
pull a backup of the data node (database, debug and blog databases, s3 bucket, admin log) onto this machine. docs/edge.md

  ./scripts/backup-pull.sh          one backup into $DIR/<date>, keeps $KEEP_DAYS days
  SLOP_BACKUP_HOST=thinkpad         ssh host of the data node (its user runs sudo docker without a password)
  SLOP_BACKUP_LIMIT=1h              a run that takes longer is stopped and fails
  SLOP_BACKUP_DIR=/srv/backups      where backups go
  SLOP_BACKUP_STATUS_DIR=/srv/backup-status
                                    last-ok in it holds the time of the last whole backup, for stats.
                                    with another SLOP_BACKUP_DIR it is not written unless this is set

if it stops after the nodentity dump, the finished dumps stay in $DIR/partial-<date>, latest does not move and it exits non-zero
if only the admin log cannot be copied, the rest is a complete backup and latest moves, but last-ok does not and it exits non-zero
USAGE
    exit 0 ;;
  "") ;;
  *) die "unknown option $1" ;;
esac

mkdir -p "$DIR"
if [ -z "${SLOP_BACKUP_LIMITED:-}" ] && command -v timeout >/dev/null 2>&1; then
  export SLOP_BACKUP_LIMITED=1
  exec timeout -v -k 1m "$LIMIT" bash "$0" </dev/null
fi
trap 'trap "" TERM INT HUP; exit 143' TERM INT HUP
stamp="$(date +%Y%m%d-%H%M%S)"
part="$DIR/.$stamp.part"

pull_dump() {
  "${SSH[@]}" "sudo docker exec database pg_dump -U nodentity -Fc $1" > "$part/unfinished-$1.dump" || die "pg_dump $1 failed"
  [ "$(head -c 5 "$part/unfinished-$1.dump")" = PGDMP ] || die "$1.dump is not a postgres dump"
  mv "$part/unfinished-$1.dump" "$part/$1.dump"
}

drop_older_partials() {
  local old
  for old in "$DIR"/partial-20[0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]; do
    if [ -d "$old" ] && [ ! -L "$old" ] && [[ "${old##*/}" < "partial-$stamp" ]]; then rm -rf "$old" || true; fi
  done
}

keep_finished() {
  trap '' TERM INT HUP PIPE
  if [ ! -e "$part/nodentity.dump" ]; then
    rm -rf "$part"
    return
  fi
  mv "$part" "$DIR/partial-$stamp"
  rm -f "$DIR/partial-$stamp"/unfinished-* || true
  drop_older_partials
  printf 'backup-pull: this backup is not complete, the finished dumps are in %s\n' "$DIR/partial-$stamp" >&2 || true
}

mark_whole() (
  trap '' PIPE
  umask 022
  if [ -z "$STATUS_DIR" ]; then
    printf 'backup-pull: not the usual folder and no SLOP_BACKUP_STATUS_DIR, so stats does not see this backup\n' >&2
  elif ! { mkdir -p "$STATUS_DIR" &&
    [ ! -d "$STATUS_DIR/last-ok" ] &&
    date -u +%Y-%m-%dT%H:%M:%SZ > "$STATUS_DIR/.last-ok.new" &&
    mv -f "$STATUS_DIR/.last-ok.new" "$STATUS_DIR/last-ok"; }; then
    printf 'backup-pull: this backup is whole, but its time could not be written to %s, so stats does not see it\n' "$STATUS_DIR" >&2
  fi
)

pull_admin_log() (
  trap 'exit 130' INT
  file="$DIR/$stamp/unfinished-admin-audit.tar.gz"
  for try in 1 2 3; do
    [ "$try" = 1 ] || sleep 10
    volumes="$("${SSH[@]}" 'sudo docker volume ls -q && echo end-of-list')" || continue
    [ "${volumes##*$'\n'}" = end-of-list ] || continue
    if [[ $'\n'"$volumes"$'\n' != *$'\n'admin_admin-audit$'\n'* ]]; then
      trap '' PIPE
      printf 'backup-pull: the node has no admin_admin-audit volume, so there is no admin log to copy\n' >&2 || true
      exit 0
    fi
    "${SSH[@]}" 'sudo docker exec admin-api tar -C /var/lib/admin-audit -cf - .' | gzip -1 > "$file" || continue
    tar -tzf "$file" >/dev/null || continue
    ending="$(gzip -dc "$file" | tail -c 1024 | LC_ALL=C tr '\0' 0)" || continue
    [ "$ending" = "$(printf '%01024d' 0)" ] || continue
    mv "$file" "$DIR/$stamp/admin-audit.tar.gz" && exit 0
  done
  exit 1
)

rm -rf "$part"
mkdir -m 0700 "$part"
trap keep_finished EXIT

pull_dump nodentity
if has_db debug; then pull_dump debug; fi
if has_db blog; then pull_dump blog; fi
drop_older_partials
"${SSH[@]}" 'sudo docker exec s3 tar -C /data -cf - .' | gzip -1 > "$part/unfinished-s3.tar.gz" || die "copying the s3 data failed"
gzip -t "$part/unfinished-s3.tar.gz" || die "s3.tar.gz is broken"
mv "$part/unfinished-s3.tar.gz" "$part/s3.tar.gz"

trap '' TERM INT HUP
trap - EXIT
mv "$part" "$DIR/$stamp"
ln -sfn "$DIR/$stamp" "$DIR/latest"
pruned=yes
find "$DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +"$KEEP_DAYS" -exec rm -rf {} + || pruned=no
trap : TERM INT HUP
admin_log=copied
pull_admin_log || admin_log=failed
trap '' TERM INT HUP
if [ "$admin_log" = copied ]; then
  mark_whole || true
else
  rm -f "$DIR/$stamp/unfinished-admin-audit.tar.gz" || true
fi
printf '%s %s\n' "$DIR/$stamp" "$(du -sh "$DIR/$stamp" | cut -f1)"
[ "$admin_log" = copied ] || die "could not copy the admin log, everything else is in $DIR/$stamp"
[ "$pruned" = yes ] || die "could not remove every backup older than $KEEP_DAYS days"
