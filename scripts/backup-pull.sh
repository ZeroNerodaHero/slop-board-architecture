#!/usr/bin/env bash
set -euo pipefail

HOST="${SLOP_BACKUP_HOST:-thinkpad}"
DIR="${SLOP_BACKUP_DIR:-/srv/backups}"
LIMIT="${SLOP_BACKUP_LIMIT:-1h}"
KEEP_DAYS="${SLOP_BACKUP_KEEP_DAYS:-14}"
FRESH_AFTER=$((6 * 86400 + 43200))
trouble=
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
  mv "$part" "$DIR/partial-$stamp" 2>/dev/null || {
    rm -rf "$part"/unfinished-* || true
    mv "$part" "$DIR/partial-$stamp"
  }
  rm -rf "$DIR/partial-$stamp"/unfinished-* || true
  drop_older_partials
  printf 'backup-pull: this backup is not complete, the finished dumps are in %s\n' "$DIR/partial-$stamp" >&2 || true
}

CUT="$(cat <<'PERL'
use strict;
use warnings;
no warnings 'portable';
$SIG{PIPE} = 'IGNORE';
my ($to, $before, $share, $need) = @ARGV;
my $size = 1 << 20;
my $zeros = "\0" x 1024;
my ($n, $linked, $end, $held) = (0, 0, '', '');
my %old;
sub stop { print STDERR "backup-pull: $_[0]\n"; exit 1 }
sub note {
  my ($word, $text) = @_;
  print STDERR "backup-pull: $text\n";
  open my $f, '>', "$to/$word" or stop("noting $word failed: $!");
}
sub tight {
  my $extra = shift;
  my $last = '';
  if (open my $df, '-|', 'df', '-Pk', $to) {
    $last = $_ while readline $df;
    close $df;
  }
  my (undef, $all, undef, $free) = split ' ', $last;
  for ($extra, $all, $free) { return 1 unless defined $_ && /^[0-9]+$/ }
  return $free - $extra < $all / 10;
}
sub share_if_tight {
  return unless %old && $share eq 'no' && tight($_[0]);
  $share = 'yes';
  note('no-room', 'no room for the weekly fresh copy, so this backup shares pieces with older ones');
}
my ($count, $highest) = (0, 0);
if (opendir my $d, $before) {
  for (readdir $d) {
    next unless /^([0-9]+)-([0-9a-f]{16}-[0-9]+)\.gz$/;
    $count++;
    $highest = $1 if $1 > $highest;
    $old{$2} = "$before/$_" unless -l "$before/$_";
  }
}
my $made = slurp("$before/pieces") =~ /^([1-9][0-9]*)$/ ? $1 : $highest;
note('damaged', "$before is damaged, pieces are gone") if (!$count || $count != $highest || $count != $made) && -d $before;
share_if_tight($need);
sub slurp {
  open my $f, '<:raw', $_[0] or return '';
  local $/;
  my $all = readline $f;
  return defined $all ? $all : '';
}
sub take {
  my $want = shift;
  my $got = '';
  while (length $got < $want) {
    my $more = sysread STDIN, $got, $want - length $got, length $got;
    stop("reading the files failed: $!") unless defined $more;
    last unless $more;
  }
  print STDOUT $got or stop("passing the files on failed: $!");
  $end = substr $end . $got, -1024 if length $got;
  return $got;
}
sub keep {
  share_if_tight(0);
  my $new = "$to/new";
  open my $gz, '|-', 'sh', '-c', 'exec gzip -n -1 > "$1"', 'sh', $new or stop("gzip did not start: $!");
  binmode $gz;
  my $sent = print $gz $_[0];
  stop('writing a piece of the files failed') unless close $gz and $sent;
  my $bytes = slurp($new);
  stop('a piece of the files is broken') if length $bytes < 18;
  my $key = unpack('H16', substr $bytes, -8) . '-' . length $bytes;
  my $name = sprintf '%s/%08d-%s.gz', $to, ++$n, $key;
  my $was = $old{$key};
  if (defined $was) {
    my $shared = $share eq 'yes' && link $was, $name;
    my $same = slurp($shared ? $name : $was) eq $bytes;
    if ($shared && $same) {
      $linked++;
      unlink $new or stop("removing a spare piece failed: $!");
      return;
    }
    note('damaged', "$was is damaged, this backup has its own copy") if !$same && -e $was && system('gzip', '-tq', $was);
  }
  rename $new, $name or stop("naming a piece of the files failed: $!");
}
binmode STDIN;
binmode STDOUT;
while (length(my $head = take(512))) {
  $held .= $head;
  my $field = length $head == 512 ? substr $head, 124, 12 : '';
  my $bytes = $field =~ /^\x80/ ? unpack 'Q>', substr $field, 4 : $field =~ /^ *([0-7]+)/ ? oct $1 : 0;
  my $left = int(($bytes + 511) / 512) * 512;
  my $body = $left;
  my $big = $left >= $size;
  if ($big) {
    keep($held);
    $held = '';
  }
  while ($left > 0) {
    my $part = take($left < $size ? $left : $size);
    stop('the files end too early') unless length $part;
    $left -= length $part;
    if ($big) { keep($part) } else { $held .= $part }
  }
  $end = '' if $body;
  if (length $held >= $size) {
    keep($held);
    $held = '';
  }
}
keep($held) if length $held;
stop('the files end too early') unless $end eq $zeros;
close STDOUT or stop("passing the files on failed: $!");
if (open my $f, '>', "$to/pieces") {
  print $f "$n\n";
  close $f;
}
print STDERR "backup-pull: the files are $n pieces, $linked of them shared with the backup before\n";
PERL
)"

pull_files() {
  local to="$part/unfinished-s3" before now since need=0 share=yes
  before="$(cd -P "$DIR/latest/s3" 2>/dev/null && pwd || true)"
  now="$(date +%s)"
  since="$([ -z "$before" ] || cat "$before/fresh" 2>/dev/null || true)"
  [[ "$since" =~ ^[1-9][0-9]{9}$ ]] || since=0
  if [ "$since" -gt "$now" ] || [ $((now - since)) -ge "$FRESH_AFTER" ]; then
    share=no
    [ -z "$before" ] || need="$(du -sk "$before" | cut -f1)" || true
    [[ "$need" =~ ^[0-9]+$ ]] || need=0
  fi
  mkdir "$to"
  "${SSH[@]}" 'sudo docker exec s3 tar -C /data -cf - .' | perl -e "$CUT" "$to" "$before" "$share" "$need" | cksum > "$to/cksum" || die "copying the s3 data failed"
  (cd "$to" && find . -name '*.gz' | sort | xargs cat) | gzip -dc | cksum | cmp -s - "$to/cksum" || die "the s3 data is broken"
  [ "$share" = yes ] || [ -e "$to/no-room" ] || since="$now"
  [ ! -e "$to/no-room" ] || trouble="no-room $since"
  [ ! -e "$to/damaged" ] || trouble=damaged
  rm -f "$to/no-room" "$to/damaged" || true
  printf '%s\n' "$since" > "$to/fresh" || true
  mv "$to" "$part/s3"
}

pull_files_in_one() {
  printf 'backup-pull: no perl here, so the files are one full copy\n' >&2
  "${SSH[@]}" 'sudo docker exec s3 tar -C /data -cf - .' | gzip -1 > "$part/unfinished-s3.tar.gz" || die "copying the s3 data failed"
  gzip -t "$part/unfinished-s3.tar.gz" || die "s3.tar.gz is broken"
  mv "$part/unfinished-s3.tar.gz" "$part/s3.tar.gz"
}

write_status() {
  mkdir -p "$STATUS_DIR" &&
    [ ! -d "$STATUS_DIR/$1" ] &&
    printf '%s\n' "$2" > "$STATUS_DIR/.$1.new" &&
    mv -f "$STATUS_DIR/.$1.new" "$STATUS_DIR/$1"
}

mark_trouble() (
  trap '' PIPE
  umask 022
  [ -n "$trouble" ] && [ -n "$STATUS_DIR" ] || exit 0
  write_status trouble "$(date -u +%Y-%m-%dT%H:%M:%SZ) $trouble" ||
    printf 'backup-pull: the trouble (%s) could not be written to %s, so stats does not see it\n' "$trouble" "$STATUS_DIR" >&2
)

mark_whole() (
  trap '' PIPE
  umask 022
  if [ -z "$STATUS_DIR" ]; then
    printf 'backup-pull: not the usual folder and no SLOP_BACKUP_STATUS_DIR, so stats does not see this backup\n' >&2
  elif ! write_status last-ok "$(date -u +%Y-%m-%dT%H:%M:%SZ)"; then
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
if command -v perl >/dev/null 2>&1; then pull_files; else pull_files_in_one; fi
[ -d "$part/s3" ] || [ -f "$part/s3.tar.gz" ] || die "there are no files in this backup"

trap '' TERM INT HUP
trap - EXIT
mv "$part" "$DIR/$stamp"
mark_trouble || true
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
