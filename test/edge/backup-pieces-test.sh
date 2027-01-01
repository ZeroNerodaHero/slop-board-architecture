#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="${BACKUP_PULL:-$ROOT/scripts/backup-pull.sh}"
PASS=0
FAIL=0
D="$(mktemp -d)"
trap 'rm -rf "${D:?}"' EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }
has() { if grep -qF -- "$3" <<< "$2"; then ok "$1"; else bad "$1 (no '$3')"; fi; }
under() { if [ "$2" -lt "$3" ]; then ok "$1 ($2 kB)"; else bad "$1 (got $2 kB, want under $3 kB)"; fi; }

REAL_GZIP="$(command -v gzip)"
REAL_SLEEP="$(command -v sleep)"
REAL_DF="$(command -v df)"
REAL_DU="$(command -v du)"
export REAL_GZIP REAL_SLEEP REAL_DU
mkdir -p "$D/bin"
cat > "$D/bin/ssh" <<'SH'
#!/usr/bin/env bash
files() { (cd "$FAKE_DATA" && find . | LC_ALL=C sort | tar --no-recursion -cf - -T -); }
case "${*: -1}" in
  *"datname = "*) echo 1 ;;
  *"pg_dump -U nodentity -Fc "*) printf 'PGDMP-%s' "${*: -1}" ;;
  *"docker volume ls -q"*) echo end-of-list ;;
  *"docker exec s3 tar"*)
    case "$FAKE" in
      dropped) files | head -c 5000000; echo "Connection reset" >&2; exit 255 ;;
      cut-in-a-file) files | head -c 5000000; exit 0 ;;
      cut-at-the-end) size="$(files | wc -c)"; files | head -c $((size - 20480)); exit 0 ;;
      nothing) exit 0 ;;
      as-given) cat "$FAKE_STATE/night.tar"; exit 0 ;;
      hang) files | head -c 5000000; : > "$FAKE_STATE/hangs"; exec "$REAL_SLEEP" 20 ;;
    esac
    files ;;
  *) echo "unexpected ssh: ${*: -1}" >&2; exit 99 ;;
esac
exit 0
SH
cat > "$D/bin/gzip" <<'SH'
#!/usr/bin/env bash
if [ "$FAKE" = full-disk ] && [ "$*" = "-n -1" ]; then
  printf x >> "$FAKE_STATE/pieces"
  if [ "$(wc -c < "$FAKE_STATE/pieces")" -gt 4 ]; then head -c 1000; echo "gzip: stdout: No space left on device" >&2; exit 1; fi
fi
if [ "$FAKE" = no-notes ] && [ "$*" = "-n -1" ]; then (cd "$SLOP_BACKUP_DIR"/.*.part/unfinished-s3 && mkdir -p fresh pieces); fi
exec "$REAL_GZIP" "$@"
SH
cat > "$D/bin/du" <<'SH'
#!/usr/bin/env bash
if [ -n "${FAKE_DU:-}" ] && [ "$1" = -sk ]; then
  [ "$FAKE_DU" = nothing ] || printf '%s\t%s\n' "$FAKE_DU" "$2"
  echo "du: $2/x: Input/output error" >&2
  exit 1
fi
exec "$REAL_DU" "$@"
SH
printf '#!/usr/bin/env bash\nexit 0\n' > "$D/bin/sleep"
cat > "$D/bin/date" <<'SH'
#!/usr/bin/env bash
utc=0
[ "$1" != -u ] || { utc=1; shift; }
exec perl -MPOSIX=strftime -e 'my ($utc, $f) = @ARGV; my $t = time + 86400 * ($ENV{FAKE_DAY} || 0); $f =~ s/^\+//; $f =~ s/%s/$t/; print strftime($f, $utc ? gmtime $t : localtime $t), "\n"' "$utc" "$1"
SH
cat > "$D/bin/df" <<'SH'
#!/usr/bin/env bash
free="${FAKE_FREE:-90000000}"
if [ -n "${FAKE_ROOM:-}" ]; then
  free=$((FAKE_ROOM - $(du -sk "$SLOP_BACKUP_DIR" | cut -f1)))
  echo "$free" >> "$FAKE_STATE/free"
fi
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/fake %s 0 %s 0%% /\n' "${FAKE_ROOM:-${FAKE_DISK:-100000000}}" "$free"
SH
chmod +x "$D/bin"/*

fresh() {
  C="$D/case-$1"
  B="$C/backups"
  DATA="$C/data"
  LAST=
  SECOND=
  mkdir -p "$C/state" "$C/status" "$B" "$DATA/filerldb2/00"
  head -c 6000000 /dev/urandom > "$DATA/nodentity_1.dat"
  head -c 5000000 /dev/urandom > "$DATA/blog_2.dat"
  head -c 40000 /dev/urandom > "$DATA/nodentity_1.idx"
  head -c 3000 /dev/urandom > "$DATA/filerldb2/00/000001.log"
  : > "$DATA/empty"
}
a_new_second() {
  while [ "$(date +%Y%m%d-%H%M%S)" = "$SECOND" ]; do "$REAL_SLEEP" 0.1; done
  SECOND="$(date +%Y%m%d-%H%M%S)"
}
old_night() {
  mkdir -m 0700 "$B/$1"
  printf 'PGDMP-old' > "$B/$1/nodentity.dump"
  tar -C "$DATA" -cf - . | gzip -1 > "$B/$1/s3.tar.gz"
  ln -sfn "$B/$1" "$B/latest"
}
settings() { ${VIA:-} env FAKE="$1" FAKE_DATA="$DATA" FAKE_STATE="$C/state" PATH="${TOOLS:-$D/bin:$PATH}" SLOP_BACKUP_DIR="$B" SLOP_BACKUP_STATUS_DIR="$C/status" SLOP_BACKUP_LIMIT="${LIMIT:-5m}" "${@:2}"; }
night() {
  a_new_second
  CODE=0
  OUT="$(settings "$1" "$BASH" "$SCRIPT" 2>&1)" || CODE=$?
  LAST="$(readlink "$B/latest" || true)"
  SECOND="$(date +%Y%m%d-%H%M%S)"
}
late() {
  while [ "$(date +%Y%m%d-%H%M%S)" = "$SECOND" ]; do "$REAL_SLEEP" 0.01; done
  "$@"
}
one_file() {
  perl -e 'binmode STDOUT; my ($kind, $fill) = @ARGV; my $n = 2000000;
    my $size = $kind eq "big" ? "\x80\0\0\0" . pack("Q>", $n) : sprintf("%011o\0", $n);
    my $h = pack("a100 a8 a8 a8 a12 a12 a8 a1 a100 a8", "one.dat", "0000644\0", "0000000\0", "0000000\0", $size, "00000000000\0", " " x 8, "0", "", "ustar  \0") . "\0" x 247;
    substr($h, 148, 8) = sprintf("%06o\0 ", unpack("%32C*", $h));
    print $h, $fill x $n, "\0" x 384' "$1" "$2"
}
trouble() { cut -d' ' -f2 "$C/status/trouble" 2>/dev/null || echo none; }
used() { du -sk "$B" | cut -f1; }
archive() { if [ -d "$1/s3" ]; then (cd "$1/s3" && find . -name '*.gz' | sort | xargs cat); else cat "$1/s3.tar.gz"; fi; }
unpacks() {
  local to="$C/unpacked"
  rm -rf "$to"
  mkdir "$to"
  archive "$1" > "$C/archive.tar.gz"
  tar -C "$to" -xzf "$C/archive.tar.gz" && diff -r "$to" "$2" >/dev/null && echo same || echo different
}
shot() { rm -rf "$C/$1"; cp -Rp "$DATA" "$C/$1"; }
sums() { (cd "$1/" && find . -type f -exec cksum {} + | sort); }
hides() { [ -z "$(find "$B" -mindepth 1 -maxdepth 1 -name '.*')" ] && echo nothing || echo something; }

echo "a night that starts a second late"
fresh late
rm "$DATA/nodentity_1.dat" "$DATA/blog_2.dat"
VIA=late night good
first="$LAST"
first_sums="$(sums "$first")"
night good
is_eq "the next night has a folder of its own" "$CODE $([ "$LAST" != "$first" ] && echo yes)" "0 yes"
is_eq "the late night is as it was" "$(sums "$first")" "$first_sums"

echo "two nights with the same files"
fresh same
old_night 20260101-031700
before_sums="$(sums "$B/20260101-031700")"
before_time="$(ls -ld "$B/20260101-031700")"
night good
is_eq "the first night after the old kind is ok" "$CODE" 0
is_eq "it has every file" "$(unpacks "$LAST" "$DATA")" same
first="$LAST"
first_sums="$(sums "$first")"
room="$(used)"
night good
is_eq "the second night is ok" "$CODE" 0
is_eq "it is a night of its own" "$([ "$LAST" != "$first" ] && echo yes)" yes
is_eq "it has every file too" "$(unpacks "$LAST" "$DATA")" same
under "the second night costs next to nothing" $(($(used) - room)) 400
is_eq "the old kind of backup is as it was" "$(sums "$B/20260101-031700")$(ls -ld "$B/20260101-031700")" "$before_sums$before_time"
is_eq "the old kind still unpacks" "$(unpacks "$B/20260101-031700" "$DATA")" same
is_eq "the first night is as it was" "$(sums "$first")" "$first_sums"
is_eq "only its owner can open it" "$(ls -ld "$LAST" | cut -c1-10)" "drwx------"
is_eq "stats sees it" "$(ls "$C/status")" last-ok

echo "one new, one changed, one deleted"
second="$LAST"
shot day2
head -c 3000000 /dev/urandom > "$DATA/nodentity_3.dat"
head -c 200000 /dev/urandom >> "$DATA/nodentity_1.dat"
rm "$DATA/blog_2.dat"
room="$(used)"
night good
third="$LAST"
shot day3
is_eq "the third night is ok" "$CODE" 0
is_eq "it has the new and the grown file and not the deleted one" "$(unpacks "$third" "$C/day3")" same
is_eq "the second night still has the deleted one" "$(unpacks "$second" "$C/day2")" same
under "it costs the new file and the end of the grown one" $(($(used) - room)) 4700

echo "a deleted file leaves with the last night that had it"
ago() { date -d "$1 days ago" +%Y%m%d%H%M 2>/dev/null || date -v"-$1d" +%Y%m%d%H%M; }
touch -t "$(ago 16)" "$B/20260101-031700" "$first"
touch -t "$(ago 14)" "$second"
night good
is_eq "the nights of 16 days go, the one of 14 stays" "$(ls -d "$B/20260101-031700" "$first" "$second" 2>/dev/null)" "$second"
is_eq "the one of 14 days still has the deleted file" "$(unpacks "$second" "$C/day2")" same
room="$(used)"
touch -t "$(ago 16)" "$second"
night good
is_eq "that one goes too" "$([ -e "$second" ] && echo there || echo gone)" gone
under "and the room of the deleted file comes back" "$(used)" $((room - 4500))
is_eq "the night that shared pieces with it is whole" "$(unpacks "$third" "$C/day3")" same

for how in changed cut empty gone; do
  echo "a piece of the night before is $how"
  fresh "damaged-$how"
  night good
  hurt="$LAST"
  piece="$(find "$hurt" -path '*/s3/*.gz' -size +900k | sort | sed -n 3p)"
  if [ -z "$piece" ]; then bad "$how: there are no pieces"; continue; fi
  size="$(wc -c < "$piece" | tr -d ' ')"
  case "$how" in
    changed) printf 'damage' | dd of="$piece" bs=1 seek=500000 conv=notrunc 2>/dev/null ;;
    cut) head -c 300000 "$piece" > "$C/cut"; cat "$C/cut" > "$piece" ;;
    empty) : > "$piece" ;;
    gone) rm "$piece" ;;
  esac
  hurt_sums="$(sums "$hurt")"
  room="$(used)"
  night good
  is_eq "$how: the next night is ok" "$CODE" 0
  is_eq "$how: it is whole" "$(unpacks "$LAST" "$DATA")" same
  under "$how: only that piece is copied again" $(($(used) - room)) 1500
  is_eq "$how: the night before is not written to" "$(sums "$hurt")" "$hurt_sums"
  if [ "$how" = gone ]; then has "$how: it says so" "$OUT" "is damaged, pieces are gone"; else has "$how: it says so" "$OUT" "${piece##*/} is damaged"; fi
  is_eq "$how: stats is told" "$(trouble)" damaged
  night good
  is_eq "$how: the night after that is whole and says nothing" "$(unpacks "$LAST" "$DATA")$(grep -c 'is damaged' <<< "$OUT" || true)" same0
done

for how in "the last piece is" "the last three pieces are" "all pieces are"; do
  for kind in "" ", in a night without a count"; do
    [ -z "$kind" ] || [ "$how" = "all pieces are" ] || continue
    echo "$how gone from the night before$kind"
    fresh "missing-${how//[^a-z]/-}-${#kind}"
    night good
    hurt="$LAST"
    case "$how" in *last\ piece*) n=1 ;; *three*) n=3 ;; *) n=999 ;; esac
    find "$hurt/s3" -name '*.gz' | sort -r | head -n "$n" | while read -r piece; do rm "$piece"; done
    [ -z "$kind" ] || rm -f "$hurt/s3/pieces"
    hurt_sums="$(sums "$hurt")"
    night good
    is_eq "the next night is whole" "$CODE $(unpacks "$LAST" "$DATA")" "0 same"
    has "it says so" "$OUT" "is damaged, pieces are gone"
    is_eq "stats is told" "$(trouble)" damaged
    is_eq "the night before is not written to" "$(sums "$hurt")" "$hurt_sums"
    rm -f "$C/status/trouble"
    night good
    is_eq "the night after that says nothing" "$CODE $(trouble) $(grep -c 'is damaged' <<< "$OUT" || true)" "0 none 0"
  done
done

for count in missing junk; do
  fresh "count-$count"
  night good
  if [ "$count" = missing ]; then rm -f "$LAST/s3/pieces"; else echo many > "$LAST/s3/pieces"; fi
  night good
  is_eq "the count of the night before is $count: no false alarm" "$CODE $(trouble) $(grep -c 'is damaged' <<< "$OUT" || true) $(unpacks "$LAST" "$DATA")" "0 none 0 same"
done
fresh one-tar
old_night 20260101-031700
night good
is_eq "a night before that is one full tar is no damage" "$CODE $(trouble) $(grep -c 'is damaged' <<< "$OUT" || true)" "0 none 0"

copies() { (cd "$B" && ls -i 20*/s3/*.gz) | awk '{ n = split($2, at, "/"); key = at[n]; sub(/^[0-9]+-/, "", key); if (!((key, $1) in seen)) { seen[key, $1] = 1; copies[key]++ } if (!((key, at[1]) in had)) { had[key, at[1]] = 1; nights[key]++ } day[at[1]] = 1 }
  END { for (d in day) all++; for (k in nights) if (nights[k] == all && (min == "" || copies[k] < min)) min = copies[k]; print min + 0 }'; }

echo "a whole month, with missed nights"
fresh month
rm "$DATA/blog_2.dat"
head -c 2500000 /dev/urandom > "$DATA/nodentity_1.dat"
one=
least=99
most=0
wrong=
written=
for day in $(seq 0 34); do
  case "$day" in 20 | 21 | 22 | 29) continue ;; esac
  perl -e 'my ($b, $day) = @ARGV; for (glob "$b/20*") { my $r = "$_/made"; open my $f, "<", $r or next; my $was = <$f>; my $t = time - 86400 * ($day - $was); utime $t, $t, $_ }' "$B" "$day"
  FAKE_DAY="$day" night good
  [ "$CODE" = 0 ] || wrong="$wrong $day"
  echo "$day" > "$LAST/made"
  touch "$LAST"
  case "$OUT" in *" 0 of them shared"*) written="$written$day " ;; esac
  [ "$day" != 0 ] || one="$(used)"
  if [ "$day" -ge 14 ]; then
    now="$(copies)"
    [ "$now" -ge "$least" ] || least="$now"
    now="$(used)"
    [ "$now" -le "$most" ] || most="$now"
  fi
done
is_eq "every night is ok" "$wrong" ""
is_eq "a night in seven is written fresh, and a missed one is made up for" "$written" "0 7 14 23 30 "
is_eq "from the third week on there are always two copies or more" "$([ "$least" -ge 2 ] && echo yes || echo "only $least")" yes
under "all nights together never take more than about three full copies" "$most" $((one * 7 / 2))
piece="$(find "$LAST" -path '*/s3/*.gz' -size +900k | sort | sed -n 2p)"
printf 'damage' | dd of="$piece" bs=1 seek=500000 conv=notrunc 2>/dev/null
hit=0
fine=0
for one in "$B"/20*; do if gzip -t "$one"/s3/*.gz 2>/dev/null; then fine=$((fine + 1)); else hit=$((hit + 1)); fi; done
is_eq "one bad piece leaves other nights whole" "$([ "$hit" -ge 1 ] && [ "$fine" -ge 5 ] && echo yes || echo "$hit hit, $fine fine")" yes

echo "a night that is written fresh"
fresh weekly
night good
is_eq "a night without trouble says none" "$(trouble)" none
FAKE_DAY=6 night good
has "six days later it still shares" "$OUT" "$(ls "$LAST/s3/" | grep -c gz) of them shared"
before_night="$LAST"
printf 'damage' | dd of="$(find "$LAST/s3" -name '*.gz' -size +900k | sort | sed -n 3p)" bs=1 seek=500000 conv=notrunc 2>/dev/null
before_sums="$(sums "$before_night")"
FAKE_DAY=7 night good
has "seven days later it shares nothing" "$OUT" " 0 of them shared"
is_eq "it is whole" "$CODE $(unpacks "$LAST" "$DATA")" "0 same"
is_eq "it is not linked to any other night" "$(find "$LAST/s3" -type f -links +1 | grep -c . || true)" 0
has "it still finds the damage in the night before" "$OUT" "is damaged"
is_eq "and stats is told" "$(trouble)" damaged
is_eq "the night before is not written to" "$(sums "$before_night")" "$before_sums"
is_eq "the night holds only pieces, the checksum, the day and the count" "$(ls "$LAST/s3" | grep -v '\.gz$' | tr '\n' ' ')" "cksum fresh pieces "
said="$(cat "$C/status/trouble" 2>/dev/null || true)"
FAKE_DAY=8 night good
is_eq "the next night shares again and tells nothing new" "$(grep -c ' 0 of them shared' <<< "$OUT" || true) $(cat "$C/status/trouble" 2>/dev/null || true)" "0 $said"
is_eq "stats has one time and one word" "$(grep -Ecx '20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z damaged' <<< "$said")" 1

for odd in missing junk future; do
  fresh "day-$odd"
  night good
  case "$odd" in
    missing) rm -f "$LAST/s3/fresh" ;;
    junk) echo soon > "$LAST/s3/fresh" ;;
    future) echo 9999999999 > "$LAST/s3/fresh" ;;
  esac
  night good
  has "the day of the last fresh night is $odd: a fresh one" "$OUT" " 0 of them shared"
  is_eq "the day of the last fresh night is $odd: it is whole" "$CODE $(unpacks "$LAST" "$DATA")" "0 same"
done

for said in 12 nothing soon; do
  echo "du fails on the night before and says $said"
  fresh "du-$said"
  night good
  first="$LAST"
  FAKE_DAY=7 FAKE_DU="$said" night good
  is_eq "the fresh night is whole" "$CODE $([ "$LAST" != "$first" ] && unpacks "$LAST" "$DATA")" "0 same"
  has "it shares nothing" "$OUT" " 0 of them shared"
  is_eq "it is not called no room" "$(trouble)" none
  written=
  for day in 8 9 13 14; do
    FAKE_DAY="$day" FAKE_DU="$said" night good
    case "$CODE $OUT" in "0 "*" 0 of them shared"*) written="$written$day " ;; esac
  done
  is_eq "the next nights share, until a week later" "$written" "14 "
done
fresh du-size
night good
FAKE_DAY=7 FAKE_DU=60000 FAKE_DISK=100000 FAKE_FREE=50000 night good
is_eq "a size that du still says is used" "$CODE $(trouble) $(unpacks "$LAST" "$DATA")" "0 no-room same"
fresh du-tight
night good
FAKE_DAY=7 FAKE_DU=nothing FAKE_DISK=100000 FAKE_FREE=5000 night good
is_eq "without a size a tight disk is still seen" "$CODE $(trouble) $(unpacks "$LAST" "$DATA")" "0 no-room same"

echo "the day and the count cannot be written"
fresh no-notes
night no-notes
is_eq "the night is whole all the same" "$CODE $([ -z "$LAST" ] || unpacks "$LAST" "$DATA")" "0 same"
night good
is_eq "the next one is fresh, whole and says nothing" "$CODE $(grep -c ' 0 of them shared' <<< "$OUT" || true) $(trouble) $(unpacks "$LAST" "$DATA")" "0 1 none same"

echo "no room for a fresh night"
is_eq "df gives the two numbers the script reads" "$("$REAL_DF" -Pk "$D" | awk 'END { print $2, $4 }' | grep -Ecx '[0-9]+ [0-9]+')" 1
fresh no-room
night good
FAKE_DAY=7 FAKE_DISK=100000 FAKE_FREE=15000 night good
is_eq "it is whole all the same" "$CODE $(unpacks "$LAST" "$DATA")" "0 same"
is_eq "it shares instead of filling the disk" "$(grep -c ' 0 of them shared' <<< "$OUT" || true)" 0
has "it says so" "$OUT" "no room"
is_eq "and stats is told" "$(trouble)" no-room
FAKE_DAY=8 night good
has "with room again the next night is fresh" "$OUT" " 0 of them shared"
FAKE_DAY=15 FAKE_DISK=- FAKE_FREE=- night good
is_eq "df without numbers counts as no room, and the night is whole" "$CODE $(trouble) $(unpacks "$LAST" "$DATA")" "0 no-room same"

echo "many nights without room"
fresh spell
night good
made="$(cat "$LAST/s3/fresh")"
told=
for day in 7 8 9; do
  FAKE_DAY="$day" FAKE_DISK=100000 FAKE_FREE=15000 night good
  told="$told$(cut -d' ' -f2- "$C/status/trouble");"
done
is_eq "each names the same last fresh night" "$told" "no-room $made;no-room $made;no-room $made;"
is_eq "the line is a time, the word and that night, and fits" "$(grep -Ecx '20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z no-room [0-9]+' "$C/status/trouble") $([ "$(wc -c < "$C/status/trouble")" -le 64 ] && echo fits)" "1 fits"
FAKE_DAY=10 night good
again="$(cat "$LAST/s3/fresh")"
FAKE_DAY=17 FAKE_DISK=100000 FAKE_FREE=15000 night good
is_eq "after a fresh night a new spell names that one" "$([ "$again" != "$made" ] && cut -d' ' -f2- "$C/status/trouble")" "no-room $again"

fresh nothing-to-share
FAKE_FREE=15 night good
is_eq "a first night on a full disk shares nothing and says nothing" "$CODE $(trouble) $(unpacks "$LAST" "$DATA")" "0 none same"

for place in before after; do
  echo "the files grew more than there is room for, the new one is read $place the old ones"
  fresh "grown-$place"
  case "$place" in before) new=blog_1.dat shared=0 ;; after) new=nodentity_4.dat shared=1 ;; esac
  night good
  head -c 6000000 /dev/urandom > "$DATA/$new"
  room=$(($(used) + 16000))
  rm -f "$C/state/free"
  FAKE_DAY=7 FAKE_ROOM="$room" night good
  is_eq "the night is whole" "$CODE $(unpacks "$LAST" "$DATA")" "0 same"
  is_eq "$([ "$place" = before ] && echo "it had started fresh and went on sharing" || echo "it had written all old files fresh, so none were left to share")" "$(grep -c ' 0 of them shared' <<< "$OUT" || true) $([ -n "$(find "$LAST/s3" -name '*.gz' -links 1 -size +900k | sed -n 7p)" ] && echo yes)" "$shared yes"
  is_eq "stats is told" "$(trouble)" no-room
  is_eq "the disk was tight only at the end" "$([ "$(sort -n "$C/state/free" | head -n 1)" -gt $((room / 20)) ] && echo yes)" yes
  FAKE_DAY=8 FAKE_ROOM="$room" night good
  is_eq "the next night shares and is whole" "$CODE $(unpacks "$LAST" "$DATA") $(trouble)" "0 same no-room"
  FAKE_DAY=9 night good
  has "with room again a fresh one follows" "$OUT" " 0 of them shared"
done

echo "two different pieces with the same checksum and length"
fresh twins
rm "$DATA/blog_2.dat"
perl -e 'binmode STDOUT; srand 7; my $x = join "", map { chr int rand 256 } 1 .. 1048576; my $y = $x; substr($y, 500000, 5) ^= "\x41\x06\x71\xDB\x01"; print $x, $y' > "$DATA/nodentity_1.dat"
night good
is_eq "the two have the same checksum and length" "$(ls "$LAST/s3" | sed 's/^[0-9]*-//' | sort | uniq -d | grep -c .)" 1
night good
is_eq "that is no damage" "$(grep -c 'is damaged' <<< "$OUT" || true) $(trouble) $(unpacks "$LAST" "$DATA")" "0 none same"

echo "a night that goes wrong"
fresh wrong
night good
good="$LAST"
good_sums="$(sums "$good")"
head -c 9000000 /dev/urandom > "$DATA/nodentity_1.dat"
for how in dropped cut-in-a-file cut-at-the-end nothing full-disk; do
  night "$how"
  is_eq "$how: fails" "$([ "$CODE" -ne 0 ] && echo failed || echo "exit 0")" failed
  is_eq "$how: latest stays" "$LAST" "$good"
  is_eq "$how: only the dumps are kept" "$(cd "$B" && ls partial-*/ | tr '\n' ' ')" "blog.dump debug.dump nodentity.dump "
  is_eq "$how: nothing half written is left" "$(hides)" nothing
  is_eq "$how: the last good night is as it was" "$(sums "$good")" "$good_sums"
done
rm -f "$C/state/hangs"
a_new_second
set -m
VIA=exec settings hang "$BASH" "$SCRIPT" > "$C/log" 2>&1 &
pid=$!
set +m
for _ in $(seq 300); do [ -e "$C/state/hangs" ] && break; "$REAL_SLEEP" 0.1; done
kill -TERM -- "-$pid"
CODE=0
wait "$pid" 2>/dev/null || CODE=$?
is_eq "stopped halfway: fails" "$([ "$CODE" -ne 0 ] && echo failed || echo "exit 0")" failed
is_eq "stopped halfway: latest stays, nothing half written is left" "$(readlink "$B/latest") $(hides)" "$good nothing"
is_eq "stopped halfway: only the dumps are kept" "$(cd "$B" && ls partial-*/ | tr '\n' ' ')" "blog.dump debug.dump nodentity.dump "
is_eq "stopped halfway: the last good night is as it was" "$(sums "$good")" "$good_sums"
night good
is_eq "the next night is whole" "$CODE $(unpacks "$LAST" "$DATA")" "0 same"

echo "pieces cannot be shared"
rm "$B/latest"
ln -s "$B/20200101-000000" "$B/latest"
night good
is_eq "the night before is gone: a full copy" "$CODE $(unpacks "$LAST" "$DATA")" "0 same"
has "and it says it shares nothing" "$OUT" " 0 of them shared"

echo "names, links and file sizes of every kind"
fresh odd
long="$(printf 'n%.0s' $(seq 150))"
mkdir -p "$DATA/a folder/$long"
head -c 1048576 /dev/urandom > "$DATA/a folder/$long/one MB"
head -c 1048577 /dev/urandom > "$DATA/a folder/one more"
head -c 1048064 /dev/urandom > "$DATA/a folder/one less"
head -c 511 /dev/urandom > "$DATA/511"
ln -s nodentity_1.idx "$DATA/link"
for n in $(seq 40); do head -c 60000 /dev/urandom > "$DATA/small-$n"; done
head -c 3000000 /dev/zero > "$DATA/zeros"
night good
is_eq "it comes back as it was" "$CODE $(unpacks "$LAST" "$DATA")" "0 same"
night good
is_eq "and from the next night" "$CODE $(unpacks "$LAST" "$DATA")" "0 same"

echo "a size too big for the usual field"
fresh big-size
{ one_file big 7; head -c 1024 /dev/zero; } > "$C/state/night.tar"
is_eq "tar reads such a size" "$(tar -xOf "$C/state/night.tar" one.dat | tr -d 7 | wc -c | tr -d ' ') $(tar -xOf "$C/state/night.tar" one.dat | wc -c | tr -d ' ')" "0 2000000"
night as-given
is_eq "it is ok and every byte is there" "$CODE $(archive "$LAST" | gunzip -c | cksum)" "0 $(cksum < "$C/state/night.tar")"
night as-given
has "the next night shares it" "$OUT" "are 4 pieces, 4 of them shared"

echo "the files stop after one that ends in zeros"
fresh zeros
one_file usual $'\001' | tr '\001' '\0' > "$C/state/night.tar"
night as-given
is_eq "it fails, no night is made" "$CODE $LAST" "1 "
has "it says why" "$OUT" "the files end too early"

echo "no perl on this machine"
fresh no-perl
mkdir "$C/tools"
for tool in bash sh tar cat mkdir date rm head gzip mv ln find du cut env wc sort; do ln -s "$(command -v "$tool")" "$C/tools/$tool"; done
ln -s "$D/bin/ssh" "$C/tools/ssh"
TOOLS="$C/tools" night good
is_eq "it makes one full copy as before" "$CODE $(ls "$LAST/" | tr '\n' ' ')" "0 blog.dump debug.dump nodentity.dump s3.tar.gz "
is_eq "it has every file" "$(unpacks "$LAST" "$DATA")" same
has "it says so" "$OUT" "no perl here"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
