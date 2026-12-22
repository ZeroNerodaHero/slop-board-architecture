#!/usr/bin/env bash
set -euo pipefail

HOST="${SLOP_BACKUP_HOST:-thinkpad}"
DIR="${SLOP_BACKUP_DIR:-/srv/backups}"
KEEP_DAYS="${SLOP_BACKUP_KEEP_DAYS:-14}"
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
pull a backup of the data node (database, debug and blog databases, s3 bucket) onto this machine. docs/edge.md

  ./scripts/backup-pull.sh          one backup into $DIR/<date>, keeps $KEEP_DAYS days
  SLOP_BACKUP_HOST=thinkpad         ssh host of the data node (its user runs sudo docker without a password)
  SLOP_BACKUP_DIR=/srv/backups      where backups go
USAGE
    exit 0 ;;
  "") ;;
  *) die "unknown option $1" ;;
esac

mkdir -p "$DIR"
stamp="$(date +%Y%m%d-%H%M%S)"
part="$DIR/.$stamp.part"
rm -rf "$part"
mkdir -m 0700 "$part"
trap 'rm -rf "$part"' EXIT

"${SSH[@]}" 'sudo docker exec database pg_dump -U nodentity -Fc nodentity' > "$part/nodentity.dump" || die "pg_dump nodentity failed"
[ "$(head -c 5 "$part/nodentity.dump")" = PGDMP ] || die "nodentity.dump is not a postgres dump"
if has_db debug; then
  "${SSH[@]}" 'sudo docker exec database pg_dump -U nodentity -Fc debug' > "$part/debug.dump" || die "pg_dump debug failed"
fi
if has_db blog; then
  "${SSH[@]}" 'sudo docker exec database pg_dump -U nodentity -Fc blog' > "$part/blog.dump" || die "pg_dump blog failed"
fi
"${SSH[@]}" 'sudo docker exec s3 tar -C /data -cf - .' | gzip -1 > "$part/s3.tar.gz" || die "copying the s3 data failed"
gzip -t "$part/s3.tar.gz" || die "s3.tar.gz is broken"

trap - EXIT
mv "$part" "$DIR/$stamp"
ln -sfn "$DIR/$stamp" "$DIR/latest"
find "$DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +"$KEEP_DAYS" -exec rm -rf {} +
printf '%s %s\n' "$DIR/$stamp" "$(du -sh "$DIR/$stamp" | cut -f1)"
