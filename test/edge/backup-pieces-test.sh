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
export REAL_GZIP REAL_SLEEP
mkdir -p "$D/bin"
cat > "$D/bin/ssh" <<'SH'
#!/usr/bin/env bash
files() { tar -C "$FAKE_DATA" -cf - .; }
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
exec "$REAL_GZIP" "$@"
SH
printf '#!/usr/bin/env bash\nexit 0\n' > "$D/bin/sleep"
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
}
one_file() {
  perl -e 'binmode STDOUT; my ($kind, $fill) = @ARGV; my $n = 2000000;
    my $size = $kind eq "big" ? "\x80\0\0\0" . pack("Q>", $n) : sprintf("%011o\0", $n);
    my $h = pack("a100 a8 a8 a8 a12 a12 a8 a1 a100 a8", "one.dat", "0000644\0", "0000000\0", "0000000\0", $size, "00000000000\0", " " x 8, "0", "", "ustar  \0") . "\0" x 247;
    substr($h, 148, 8) = sprintf("%06o\0 ", unpack("%32C*", $h));
    print $h, $fill x $n, "\0" x 384' "$1" "$2"
}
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
  [ "$how" = gone ] || has "$how: it says so" "$OUT" "${piece##*/} is damaged"
  night good
  is_eq "$how: the night after that is whole and says nothing" "$(unpacks "$LAST" "$DATA")$(grep -c 'is damaged' <<< "$OUT" || true)" same0
done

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
for tool in bash sh tar cat mkdir date rm head gzip mv ln find du cut env wc; do ln -s "$(command -v "$tool")" "$C/tools/$tool"; done
ln -s "$D/bin/ssh" "$C/tools/ssh"
TOOLS="$C/tools" night good
is_eq "it makes one full copy as before" "$CODE $(ls "$LAST/" | tr '\n' ' ')" "0 blog.dump debug.dump nodentity.dump s3.tar.gz "
is_eq "it has every file" "$(unpacks "$LAST" "$DATA")" same
has "it says so" "$OUT" "no perl here"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
