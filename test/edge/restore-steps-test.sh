#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DOC="${RESTORE_DOC:-$ROOT/docs/edge.md}"
IMAGE="$(sed -n 's/^    image: \(chrislusf\/seaweedfs:.*\)$/\1/p' "$ROOT/docker-compose.yml")"
PASS=0
FAIL=0
D="$(mktemp -d)"
N="restore-steps-$$"
REAL="$(command -v docker || true)"

clean() {
  if [ -n "$REAL" ]; then
    "$REAL" rm -f -v "$N-old" "$N-s3" "$N-db" >/dev/null 2>&1 || true
    "$REAL" volume rm "$N-old" "$N-s3" >/dev/null 2>&1 || true
  fi
  rm -rf "${D:?}"
}
trap clean EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }
has() { if grep -qF -- "$3" <<< "$2"; then ok "$1"; else bad "$1 (no '$3' in '$2')"; fi; }
done_testing() {
  printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
  [ "$FAIL" = 0 ]
  exit
}

block() {
  awk -v want="$1" '
    /^```/ { if (open) { if (index(text, want)) { printf "%s", text; exit } open = 0 } else { open = 1; text = "" } next }
    open { text = text $0 "\n" }' "$DOC"
}
SECTION="$(sed -n '/^### restore on a fresh node$/,/^## /p' "$DOC")"
PICK="$(block 'day=<date>')"
PICTURES="$(block 'docker stop s3')"
READ_BACK="$(block 'fs.verify -v')"
DATABASES="$(block 'cat blog.dump |')"
ADMIN_LOG="$(block 'cat admin-audit.tar.gz |')"
POSTGRES="$(sed -n 's/^    image: \(postgres:.*\)$/\1/p' "$ROOT/docker-compose.yml")"

echo "what the page says"
is_eq "nothing is unpacked into the running storage" "$(grep -rhoE 'docker exec [^|]*s3 tar [^|]*-x[a-z]*f?' "$ROOT/docs" "$ROOT/scripts" "$DOC" | head -n 1)" ""
last=0
while read -r line; do
  at="$(grep -nF -- "$line" <<< "$SECTION" | head -n 1 | cut -d: -f1)" || true
  if [ -n "$at" ] && [ "$at" -gt "$last" ]; then ok "in its place: $line"; last="$at"; else bad "missing or out of place: $line"; fi
done <<'LINES'
only with the owner's own yes
whole && echo "the archive is complete
A night with `stream.dump` and no `nodentity.dump`
sudo docker exec database psql -U nodentity -d nodentity -tAc "SELECT count(*) FROM users"
./scripts/deploy.sh blog
./scripts/deploy.sh admin
sudo ./scripts/slop-node --services database,redis,s3 --allow-primary
sudo docker stop blog-api admin-api
if unused && readable nodentity.dump && readable debug.dump && readable blog.dump &&
mkdir -m 0700 "$part" && copy nodentity && copy debug && copy blog
[ -s "/srv/backups/$now/nodentity.dump" ] && ssh thinkpad "sudo docker exec database psql -U nodentity -d nodentity -v ON_ERROR_STOP=1 -qc 'SET client_min_messages = warning; SET lock_timeout = 5000; DROP SCHEMA public CASCADE;
cat nodentity.dump | ssh thinkpad 'sudo docker exec -i database pg_restore -U nodentity -d nodentity --clean --if-exists'
cat debug.dump | ssh thinkpad 'sudo docker exec -i database pg_restore -U nodentity -d debug --clean --if-exists'
cat blog.dump | ssh thinkpad 'sudo docker exec -i database pg_restore -U nodentity -d blog --clean --if-exists'
sudo docker stop s3
sudo docker start s3
sudo ./scripts/slop-node --services api,chat,events,database,redis,s3 --allow-primary --replicas api=3 --start
sudo docker start blog-api admin-api
./scripts/deploy.sh admin role
sudo docker exec admin-api tar -C /var/lib/admin-audit -cf - .
cat admin-audit.tar.gz | ssh thinkpad 'gunzip | sudo docker exec -i admin-api tar -C /var/lib/admin-audit -xf -'
fs.verify -v /buckets/$b
To go back, stop the apps
LINES
if [ -z "$DATABASES" ] || [ -z "$ADMIN_LOG" ] || [ -z "$PICK" ] || [ -z "$PICTURES" ] || [ -z "$READ_BACK" ]; then
  bad "the page has the blocks that check the archive, restore each part and read the pictures back"
  done_testing
fi
is_eq "the image is the one the compose file names" "$(grep -oE 'chrislusf/seaweedfs:[^ ]+' <<< "$PICTURES" | sort -u)" "$IMAGE"
is_eq "the storage container and its folder are still called that" "$(grep -cE '^    container_name: s3$|^      - s3-data:/data$' "$ROOT/docker-compose.yml")" 2

mkdir -p "$D/bin" "$D/old/filerldb2" "$D/backups/20260101-000000"
cat > "$D/bin/ssh" <<'SH'
#!/usr/bin/env bash
[ "$1" = thinkpad ] && [ $# = 2 ] || exit 98
exec sh -c "$2"
SH
printf '#!/usr/bin/env bash\nexec "$@"\n' > "$D/bin/sudo"
cat > "$D/bin/docker" <<'SH'
#!/usr/bin/env bash
if [ -n "${REAL:-}" ]; then
  args=()
  case "$*" in
    "stop s3"|"start s3"|"inspect -f {{.State.Running}} s3") ;;
    "run --rm "*"--volumes-from s3 --entrypoint "*|"exec -i s3 "*) ;;
    "exec database pg_dump -U nodentity -Fc "*|"exec -i database pg_restore "*|"exec database psql -U nodentity -d nodentity "*) ;;
    "exec admin-api tar -C /var/lib/admin-audit -cf - ."|"exec -i admin-api tar -C /var/lib/admin-audit -xf -") ;;
    *) echo "unexpected: docker $*" >&2; exit 99 ;;
  esac
  for a in "$@"; do case "$a" in s3) a="$NAME" ;; database|admin-api) a="$DB" ;; esac; args+=("$a"); done
  exec "$REAL" "${args[@]}"
fi
data="$C/data"
say() { echo "$1" >> "$C/did"; [ "$FAKE" != "no-$1" ] || exit 1; }
case "$*" in
  "stop s3") say stop; [ "$FAKE" = comes-back ] || echo false > "$C/running" ;;
  "inspect -f {{.State.Running}} s3") cat "$C/running" ;;
  "run --rm --volumes-from s3 --entrypoint sh "*" -c "*) say move; exec sh -c "$(sed "s|/data|$data|g" <<< "${*: -1}")" ;;
  "run --rm -i --volumes-from s3 --entrypoint tar "*" -C /data -xzf -") say unpack; [ "$FAKE" != wakes-up ] || echo true > "$C/running"; exec tar -C "$data" -xzf - ;;
  "start s3") say start; echo true > "$C/running" ;;
  "exec database pg_dump -U nodentity -Fc "*)
    db="${*: -1}"
    echo "copy-$db" >> "$C/did"
    case "$FAKE" in
      "failed-$db") cat "$C/$db"; exit 1 ;;
      "empty-$db") ;;
      "cut-$db") head -c 9 "$C/$db" ;;
      "garbage-$db") echo "Error: end" ;;
      *) cat "$C/$db" ;;
    esac ;;
  "exec database psql -U nodentity -d nodentity "*pg_stat_activity*)
    [ "$FAKE" != no-answer ] || exit 1
    db="${FAKE##*-}"
    case "$FAKE" in
      busy-*) ;;
      late-*) grep -q copy-blog "$C/did" || exit 0 ;;
      *) exit 0 ;;
    esac
    [[ "$*" != *"'$db'"* ]] || echo "still connected to the database $db|$db|10.0.0.9|" ;;
  "exec database psql -U nodentity -d nodentity "*"DROP SCHEMA public CASCADE; CREATE SCHEMA public "*) say empty-nodentity; printf 'PGDMP\nempty\nend\n' > "$C/nodentity" ;;
  "exec -i database pg_restore -f /dev/null") [ "$(tail -n 1)" = end ] ;;
  "exec -i database pg_restore -l") [ "$FAKE" != no-list ] || exit 1; grep 'TABLE DATA' || true ;;
  "exec -i database pg_restore -U nodentity -d "*" --clean --if-exists")
    say "restore-$8"
    if [ "$FAKE" = "cut-restore-$8" ]; then cat >/dev/null; printf 'PGDMP\nhalf\nend\n' > "$C/$8"; exit 255; fi
    cat > "$C/$8" ;;
  "exec admin-api tar -C /var/lib/admin-audit -cf - .")
    echo copy-log >> "$C/did"
    case "$FAKE" in
      failed) tar -C "$C/log" -cf - .; exit 1 ;;
      empty) ;;
      cut) tar -C "$C/log" -cf - . | head -c 1024 ;;
      garbage) echo Error ;;
      *) tar -C "$C/log" -cf - . ;;
    esac ;;
  "exec -i admin-api tar -C /var/lib/admin-audit -xf -") say unpack-log; exec tar -C "$C/log" -xf - ;;
  *) echo "unexpected: docker $*" >&2; exit 99 ;;
esac
SH
chmod +x "$D/bin"/*

pack() { tar -C "$D/old" -cf - . | gzip -1 > "$D/backups/20260101-000000/s3.tar.gz"; }
nightly() {
  local d="$D/nightly"
  mkdir -p "$d/bin" "$d/backups"
  cat > "$d/bin/ssh" <<'SH'
#!/usr/bin/env bash
case "${*: -1}" in
  *"pg_dump -U nodentity -Fc "*) printf 'PGDMP-night' ;;
  *"datname = "*) echo 0 ;;
  *"docker exec s3 tar -C /data -cf - .") cat "$NODE_TAR" ;;
  *"docker volume ls -q"*) echo end-of-list ;;
  *) exit 99 ;;
esac
SH
  chmod +x "$d/bin/ssh"
  while [ -e "$d/backups/$(date +%Y%m%d-%H%M%S)" ]; do sleep 0.1; done
  NODE_TAR="$1" PATH="$d/bin:$PATH" SLOP_BACKUP_DIR="$d/backups" SLOP_BACKUP_STATUS_DIR="$d/status" bash "$ROOT/scripts/backup-pull.sh" 2>/dev/null | cut -d' ' -f1
}
take_night() {
  rm -rf "$D/backups/20260101-000000/s3.tar.gz" "$D/backups/20260101-000000/s3" "$D/backups/keep-20260101-000000"
  cp -Rp "$1/s3" "$D/backups/20260101-000000/s3"
}
steps() {
  {
    sed "s|<date>|20260101-000000|; s|/srv/backups|$D/backups|" <<< "$PICK"
    printf '%s\n' "$PICTURES"
  } > "$D/steps"
  OUT="$(PATH="$D/bin:$PATH" bash "$D/steps" 2>&1)" || true
}
restore() {
  C="$D/case-$1"
  mkdir -p "$C/data/filerldb2"
  echo fresh > "$C/data/filerldb2/list"
  echo fresh > "$C/data/nodentity_1.dat"
  echo fresh > "$C/data/.hidden"
  echo true > "$C/running"
  : > "$C/did"
  rm -rf "$D/backups/keep-20260101-000000"
  export C FAKE="$1"
  steps
}
did() { tr '\n' ' ' < "$C/did"; }
now() { (cd "$C/data" && find . -type f ! -path './before-restore-*' | sort | tr '\n' ' '); }
aside() { (cd "$C/data" && find . -type f -path './before-restore-*' | sed 's|^\./[^/]*||' | sort | tr '\n' ' '); }
FRESH="./.hidden ./filerldb2/list ./nodentity_1.dat "
OLD="./blog_2.dat ./filerldb2/list ./nodentity_3.dat "

echo dump > "$D/backups/20260101-000000/nodentity.dump"
echo old > "$D/old/filerldb2/list"
echo pictures > "$D/old/nodentity_3.dat"
echo pictures > "$D/old/blog_2.dat"
pack

echo "the pictures, step by step"
restore good
is_eq "stop, move, unpack, start" "$(did)" "stop move unpack start "
is_eq "only the backup is in the storage" "$(now)" "$OLD"
is_eq "what was there is kept beside it" "$(aside)" "/.hidden /filerldb2/list /nodentity_1.dat "
has "it says so" "$OUT" "the pictures are in"

for fake in "no-stop:stop " "comes-back:stop " "no-move:stop move "; do
  restore "${fake%%:*}"
  is_eq "${fake%%:*}: it ends there" "$(did)" "${fake#*:}"
  is_eq "${fake%%:*}: the storage is untouched" "$(now)$(aside)" "$FRESH"
  is_eq "${fake%%:*}: it does not say it worked" "$(grep -c 'pictures are in' <<< "$OUT" || true)" 0
done
for fake in "no-start:stop move unpack start " "wakes-up:stop move unpack "; do
  restore "${fake%%:*}"
  is_eq "${fake%%:*}: it ends there" "$(did)" "${fake#*:}"
  is_eq "${fake%%:*}: it does not say it worked" "$(grep -c 'pictures are in' <<< "$OUT" || true)" 0
done
restore no-unpack
is_eq "no-unpack: the storage stays stopped" "$(did)$(cat "$C/running")" "stop move unpack false"
is_eq "no-unpack: it does not say it worked" "$(grep -c 'pictures are in' <<< "$OUT" || true)" 0
export FAKE=good
sleep 1
steps
is_eq "no-unpack: the same steps again finish it" "$(now)" "$OLD"
is_eq "no-unpack: and what was there is still kept" "$(aside)" "/.hidden /filerldb2/list /nodentity_1.dat "

restore half-kept
rm "$D/backups/keep-20260101-000000/nodentity.dump"
steps
is_eq "a half-made copy of the backup is filled in" "$(cat "$D/backups/keep-20260101-000000/nodentity.dump")" dump

cp "$D/backups/20260101-000000/s3.tar.gz" "$D/whole.tar.gz"
size="$(wc -c < "$D/whole.tar.gz")"
for broken in cut short empty missing; do
  file="$D/backups/20260101-000000/s3.tar.gz"
  case "$broken" in
    cut) head -c $((size / 2)) "$D/whole.tar.gz" > "$file" ;;
    short) gunzip -c "$D/whole.tar.gz" | head -c 1536 | gzip -1 > "$file" ;;
    empty) : > "$file" ;;
    missing) rm "$file" ;;
  esac
  restore "$broken"
  is_eq "a $broken archive: the node is never asked" "$(did)" ""
  is_eq "a $broken archive: it is not called complete" "$(grep -c 'archive is complete' <<< "$OUT" || true)" 0
done

echo "the pictures from pieces"
head -c 3000000 /dev/urandom > "$D/old/nodentity_3.dat"
tar -C "$D/old" -cf - . > "$D/night.tar"
one="$(nightly "$D/night.tar")"
head -c 1500000 /dev/urandom >> "$D/old/nodentity_3.dat"
rm "$D/old/blog_2.dat"
head -c 2000000 /dev/urandom > "$D/old/blog_4.dat"
tar -C "$D/old" -cf - . > "$D/night.tar"
two="$(nightly "$D/night.tar")"
three="$(nightly "$D/night.tar")"
is_eq "the second and third night share pieces" "$([ -n "$(find "$two/s3" -name '*.gz' -links +2)" ] && echo yes)" yes
for night in "$two" "$three"; do
  take_night "$night"
  restore "pieces-${night##*-}"
  has "a later night: it is called complete" "$(tr -s ' ' <<< "$OUT")" "the archive is complete, it needs $(wc -c < "$D/night.tar" | tr -d ' ') bytes"
  has "a later night: it says so" "$OUT" "the pictures are in"
  is_eq "a later night: only the backup is in the storage" "$(now)" "./blog_4.dat ./filerldb2/list ./nodentity_3.dat "
  is_eq "a later night: every byte is back" "$(cat "$C/data/blog_4.dat" "$C/data/nodentity_3.dat" | cksum)" "$(cat "$D/old/blog_4.dat" "$D/old/nodentity_3.dat" | cksum)"
done
take_night "$three"
mkdir "$D/broken"
printf '#!/usr/bin/env bash\n[ -z "${IN_FAKE_CAT:-}" ] || exec %q "$@"\nexport IN_FAKE_CAT=1\n%q "$@" || exit\ncase "$*:$(%q -n 1 "$C/did")" in *.gz:move|*.gz:unpack) exit 1 ;; esac\n' "$(command -v cat)" "$(command -v cat)" "$(command -v tail)" > "$D/broken/cat"
chmod +x "$D/broken/cat"
PATH="$D/broken:$PATH" restore pieces-unreadable
is_eq "a read error on the way: it had started to unpack" "$(did)" "stop move unpack "
is_eq "a read error on the way is not called a success" "$(grep -c 'pictures are in' <<< "$OUT" || true)" 0
take_night "$one"
restore pieces-first
has "the first night has the deleted file" "$(now)" "./blog_2.dat "
for broken in gone changed no-sum; do
  take_night "$three"
  piece="$(find "$D/backups/20260101-000000/s3" -name '*.gz' | sort | sed -n 3p)"
  case "$broken" in
    gone) rm "$piece" ;;
    changed) printf 'damage' | dd of="$piece" bs=1 seek=5000 conv=notrunc 2>/dev/null ;;
    no-sum) rm "$D/backups/20260101-000000/s3/cksum" ;;
  esac
  restore "pieces-$broken"
  is_eq "a piece or the sum is $broken: the node is never asked" "$(did)" ""
  is_eq "a piece or the sum is $broken: it is not called complete" "$(grep -c 'archive is complete' <<< "$OUT" || true)" 0
done

from() {
  sed "s|/srv/backups|$B|g" <<< "$2" > "$D/paste"
  OUT="$(cd "$1" && PATH="$D/bin:$PATH" bash "$D/paste" 2>&1)" || true
}
copies() { find "$B" -mindepth 1 -maxdepth 1 -name 'before-restore-*' | sort; }
first() { copies | head -n 1; }
tables() {
  case "$1" in
    nodentity) echo "7; 0 1 TABLE DATA public user_notes nodentity"; echo "8; 0 2 TABLE DATA public users nodentity" ;;
    debug) echo "7; 0 1 TABLE DATA public reports nodentity" ;;
    blog) echo "7; 0 1 TABLE DATA public blog_posts blog" ;;
  esac
}
node() {
  local db
  C="$D/dbs-$1"
  B="$C/backups"
  export C FAKE="$1"
  rm -rf "$C"
  mkdir -p "$B/keep-1" "$C/log" "$C/old-log"
  for db in nodentity debug blog; do
    printf 'PGDMP\nnode %s\nend\n' "$db" > "$C/$db"
    printf 'PGDMP\nbackup %s\n%s\nend\n' "$db" "$(tables "$db")" > "$B/keep-1/$db.dump"
  done
  echo node > "$C/log/actions.jsonl"
  echo backup > "$C/old-log/actions.jsonl"
  tar -C "$C/old-log" -cf - . | gzip -1 > "$B/keep-1/admin-audit.tar.gz"
  : > "$C/did"
}
rows() { for db in nodentity debug blog; do sed -n 2p "$1/$db$2" 2>/dev/null || true; done | tr '\n' ' '; }
NODE="node nodentity node debug node blog "
BACKUP="backup nodentity backup debug backup blog "
COPY="copy-nodentity copy-debug copy-blog "
RESTORE="empty-nodentity restore-nodentity restore-debug restore-blog "

echo "the databases, step by step"
node good
from "$B/keep-1" "$DATABASES"
is_eq "every copy comes before the emptying, and that before the first restore" "$(did)" "$COPY$RESTORE"
is_eq "the node holds the backup" "$(rows "$C" "")" "$BACKUP"
is_eq "the last line says the databases are in" "$(tail -n 1 <<< "$OUT")" "the databases are in"
is_eq "a good run never says STOP" "$(grep -c STOP <<< "$OUT" || true)" 0
is_eq "the folder holds what the node had" "$(rows "$(first)" .dump)" "$NODE"
is_eq "only its owner can open the folder" "$(ls -ld "$(first)" | cut -c1-10)" "drwx------"
is_eq "the backup's own folder gets no extra file" "$(ls "$B/keep-1" | tr '\n' ' ')" "admin-audit.tar.gz blog.dump debug.dump nodentity.dump "
sleep 1
from "$B/keep-1" "$DATABASES"
is_eq "a repeat makes a second folder" "$(copies | grep -c .)" 2
is_eq "a repeat keeps the first copy" "$(rows "$(first)" .dump)" "$NODE"
sleep 1
from "$(first)" "$DATABASES"
is_eq "pasted in the first folder it goes back" "$(rows "$C" "")" "$NODE"
is_eq "and it says so" "$(tail -n 1 <<< "$OUT")" "the databases are in"

not_in() {
  has "$1: it says STOP" "$OUT" "STOP: $2"
  has "$1: it says to paste the whole block again" "$(tail -n 1 <<< "$OUT")" "Do not start the apps. Paste the whole block again"
  is_eq "$1: it does not say that all is well, or that nothing was done" "$(grep -cE 'databases are in|nothing was restored' <<< "$OUT" || true)" 0
}
for db in nodentity debug blog; do
  for broken in no cut; do
    node "$broken-restore-$db"
    from "$B/keep-1" "$DATABASES"
    is_eq "$broken-restore-$db: no restore comes after it" "$(did)" "$COPY${RESTORE%%"restore-$db "*}restore-$db "
    not_in "$broken-restore-$db" "the databases are NOT whole"
    is_eq "$broken-restore-$db: the copies stay" "$(rows "$(first)" .dump)" "$NODE"
    export FAKE=good
    sleep 1
    from "$B/keep-1" "$DATABASES"
    is_eq "$broken-restore-$db: the whole block again finishes it" "$(rows "$C" "")$(tail -n 1 <<< "$OUT")" "${BACKUP}the databases are in"
  done
done

for db in nodentity debug blog; do
  for broken in failed empty cut garbage; do
    node "$broken-$db"
    from "$B/keep-1" "$DATABASES"
    is_eq "a $broken copy of $db: nothing is emptied or restored" "$(did | grep -cE 'empty|restore' || true)$(rows "$C" "")" "0$NODE"
    has "a $broken copy of $db: it says so" "$OUT" "STOP"
    is_eq "a $broken copy of $db: no folder is left" "$(ls "$B")" keep-1
  done
done
for stop in busy-nodentity busy-debug busy-blog no-answer; do
  node "$stop"
  from "$B/keep-1" "$DATABASES"
  is_eq "$stop: the node is left as it is" "$(did)$(rows "$C" "")" "$NODE"
  has "$stop: it says so" "$OUT" "STOP: nothing was restored"
  case "$stop" in busy-*) has "$stop: it says where" "$OUT" "still connected to the database ${stop#busy-}|" ;; esac
done
for db in nodentity debug blog; do
  node "late-$db"
  from "$B/keep-1" "$DATABASES"
  is_eq "an app that comes to $db during the copies: nothing is emptied or restored" "$(did)$(rows "$C" "")" "$COPY$NODE"
  has "an app that comes to $db during the copies: it says so" "$OUT" "still connected to the database $db|"
done
for db in nodentity blog; do
  for other in nodentity debug blog empty; do
    [ "$other" != "$db" ] || continue
    node good
    { printf 'PGDMP\nbackup %s\n' "$other"; tables "$other"; echo end; } > "$B/keep-1/$db.dump"
    from "$B/keep-1" "$DATABASES"
    is_eq "$db.dump of $other: the node is left as it is" "$(did)$(rows "$C" "")" "$NODE"
    has "$db.dump of $other: it says which file" "$OUT" "$db.dump is of another database or an empty one"
    has "$db.dump of $other: it says STOP" "$OUT" "STOP: nothing was restored"
  done
done
node no-list
from "$B/keep-1" "$DATABASES"
is_eq "no answer about the tables: the node is left as it is" "$(did)$(rows "$C" "")" "$NODE"
is_eq "no answer about the tables: the file is not blamed" "$(grep -c 'another database' <<< "$OUT" || true)" 0
for db in nodentity debug blog; do
  for broken in missing empty cut garbage; do
    node good
    case "$broken" in
      missing) rm "$B/keep-1/$db.dump" ;;
      empty) : > "$B/keep-1/$db.dump" ;;
      cut) printf 'PGDMP\nbackup' > "$B/keep-1/$db.dump" ;;
      garbage) printf 'Error\nend\n' > "$B/keep-1/$db.dump" ;;
    esac
    from "$B/keep-1" "$DATABASES"
    is_eq "a $broken $db.dump: the node is left as it is" "$(did)$(rows "$C" "")" "$NODE"
    has "a $broken $db.dump: it says which file" "$OUT" "$db.dump is not whole"
  done
done
node no-empty-nodentity
from "$B/keep-1" "$DATABASES"
is_eq "the emptying fails: nothing is restored" "$(did)$(rows "$C" "")" "${COPY}empty-nodentity $NODE"
is_eq "the emptying fails: the copies stay" "$(rows "$(first)" .dump)" "$NODE"
not_in "the emptying fails" "the nodentity database can be empty"
node good
EMPTYING="$(grep -F 'DROP SCHEMA' <<< "$DATABASES" | sed 's/^  if ! { //; s/; }; then$//; s/; then$//' || true)"
is_eq "one line empties, and only the nodentity database" "$(grep -c . <<< "$EMPTYING" || true)$(grep -oE 'psql .*-d [a-z]+' <<< "$EMPTYING" || true)" "1psql -U nodentity -d nodentity"
from "$B/keep-1" "$EMPTYING"
is_eq "that line by itself does nothing without the copies" "$(did)$(rows "$C" "")" "$NODE"
node no-room
chmod 0500 "$B"
if [ -w "$B" ]; then ok "no room: not checked as root"; else
  from "$B/keep-1" "$DATABASES"
  is_eq "no folder for the copies: the node is never asked" "$(did)" ""
fi
chmod 0700 "$B"

echo "the admin log, step by step"
logged() { [ ! -f "$1" ] || tar -xOf "$1" ./actions.jsonl; }
node good
from "$B/keep-1" "$ADMIN_LOG"
is_eq "without the folder of step 4 nothing is unpacked" "$(did)$(cat "$C/log/actions.jsonl")" node
from "$B/keep-1" "$DATABASES"
: > "$C/did"
from "$B/keep-1" "$ADMIN_LOG"
is_eq "the copy comes first" "$(did)" "copy-log unpack-log "
is_eq "the node has the log of the backup" "$(cat "$C/log/actions.jsonl")" backup
is_eq "the folder has the log of the node" "$(logged "$(first)"/admin-audit-*.tar)" node
sleep 1
from "$B/keep-1" "$ADMIN_LOG"
is_eq "a repeat makes a second copy" "$(ls "$(first)" | grep -c '^admin-audit-')" 2
is_eq "a repeat keeps the first copy" "$(logged "$(ls "$(first)"/admin-audit-*.tar | head -n 1)")" node
node good
rm "$C/log/actions.jsonl"
from "$B/keep-1" "$DATABASES"
from "$B/keep-1" "$ADMIN_LOG"
is_eq "no admin log yet: the backup's goes in" "$(cat "$C/log/actions.jsonl" 2>&1)" backup
for broken in failed empty cut garbage; do
  node "$broken"
  from "$B/keep-1" "$DATABASES"
  : > "$C/did"
  from "$B/keep-1" "$ADMIN_LOG"
  is_eq "a $broken copy: nothing is unpacked" "$(did)$(cat "$C/log/actions.jsonl")" "copy-log node"
  has "a $broken copy: it says so" "$OUT" "STOP"
  is_eq "a $broken copy: it is not left there" "$(ls "$(first)" | grep -c admin-audit || true)" 0
done

echo "the nightly backup leaves the copies alone"
is_eq "it removes only names that start with 20" "$(grep -oE "find \"\\\$DIR\" .*-exec rm -rf" "$ROOT/scripts/backup-pull.sh" | grep -c -- "-name '20\*'")$(grep -c 'exec rm -rf' "$ROOT/scripts/backup-pull.sh")" 11

if [ -z "$REAL" ] || ! "$REAL" info >/dev/null 2>&1; then
  echo "no docker here, so not run against a real storage"
  [ -z "${CI:-}" ] || bad "CI has to have docker"
  done_testing
fi

storage() {
  "$REAL" run -d --name "$1" -v "$1:/data" -e AWS_ACCESS_KEY_ID=nodentity -e AWS_SECRET_ACCESS_KEY=nodentity-s3 --entrypoint weed "$IMAGE" mini -dir=/data >/dev/null
  up "$1"
}
up() {
  for _ in $(seq 60); do
    if "$REAL" exec "$1" sh -c 'curl -fsS -o /dev/null -m 2 http://127.0.0.1:8888/ && curl -s -o /dev/null -m 2 http://127.0.0.1:8333/' 2>/dev/null &&
      grep -q '^verified ' <<< "$(ask "$1" 'fs.verify /buckets')"; then return; fi
    sleep 0.5
  done
  "$REAL" logs --tail 30 "$1" >&2
  exit 1
}
ask() { echo "$2" | "$REAL" exec -i "$1" weed shell 2>&1 || true; }
fill() {
  "$REAL" exec -i "$1" sh -s "$2" "$3" "$4" <<'SH'
set -e
for b in $1; do
  for i in $(seq "$2" "$3"); do
    { echo "$b $i"; head -c 30000 /dev/zero; echo "$b $i"; } > /tmp/p
    curl -fsS -o /dev/null -F "file=@/tmp/p;filename=$i.webp" "http://127.0.0.1:8888/buckets/$b/media/"
  done
done
SH
}
same() {
  "$REAL" exec -i "$1" sh -s "$2" "$3" <<'SH'
n=0
for b in nodentity blog; do
  for i in $(seq "$1" "$2"); do
    { echo "$b $i"; head -c 30000 /dev/zero; echo "$b $i"; } > /tmp/p
    if curl -fsS "http://127.0.0.1:8888/buckets/$b/media/$i.webp" 2>/dev/null | cmp -s - /tmp/p; then n=$((n + 1)); fi
  done
done
echo $n
SH
}

echo "a real storage"
"$REAL" pull -q "$IMAGE" >/dev/null
storage "$N-old"
"$REAL" exec "$N-old" sh -c 'head -c 79000 /dev/urandom > /tmp/p && curl -fsS -o /dev/null -F file=@/tmp/p http://127.0.0.1:8888/seed/'
fill "$N-old" "blog nodentity" 1 20
is_eq "the pictures are in the old storage" "$(same "$N-old" 1 20)" 40
videos() { "$REAL" exec "$1" sh -c "for i in \$(seq $2 $3); do head -c 5000000 /dev/urandom > /tmp/v && curl -fsS -o /dev/null -F \"file=@/tmp/v;filename=\$i.mp4\" http://127.0.0.1:8888/buckets/nodentity/clips/; done"; }
video_sums() { "$REAL" exec "$1" sh -c "for i in \$(seq $2 $3); do curl -fsS http://127.0.0.1:8888/buckets/nodentity/clips/\$i.mp4 | cksum; done" 2>&1 || true; }
rm -rf "$D/nightly/backups"
videos "$N-old" 1 6
"$REAL" exec "$N-old" tar -C /data -cf - . > "$D/night.tar"
one="$(nightly "$D/night.tar")"
full="$(du -sk "$D/nightly/backups" | cut -f1)"
videos "$N-old" 7 7
"$REAL" exec "$N-old" tar -C /data -cf - . > "$D/night.tar"
two="$(nightly "$D/night.tar")"
more=$(($(du -sk "$D/nightly/backups" | cut -f1) - full))
echo "  a real storage: the first night takes $full kB, the second with one new video of 4883 kB takes $more kB more"
is_eq "one more video costs less than half of a full copy" "$([ "$full" -gt 25000 ] && [ "$more" -lt $((full / 2)) ] && echo yes)" yes
VIDEOS="$(video_sums "$N-old" 1 7)"
take_night "$two"
"$REAL" rm -f "$N-old" >/dev/null
storage "$N-s3"
fill "$N-s3" "nodentity blog" 901 902
rm -rf "$D/backups/keep-20260101-000000"
export REAL NAME="$N-s3"
steps
has "every step ran" "$OUT" "the pictures are in"
[ "$FAIL" = 0 ] || printf '%s\n' "$OUT"
up "$N-s3"
for again in "the first start" "a restart" "another restart"; do
  if [ "$again" != "the first start" ]; then
    "$REAL" restart "$N-s3" >/dev/null
    up "$N-s3"
  fi
  for _ in $(seq 20); do
    got="$(same "$N-s3" 1 20)"
    [ "$got" != 40 ] || break
    sleep 0.5
  done
  is_eq "$again: every picture is back" "$got" 40
  is_eq "$again: every video is back" "$(video_sums "$N-s3" 1 7)" "$VIDEOS"
done
printf '%s\n' "$READ_BACK" > "$D/read-back"
OUT="$(PATH="$D/bin:$PATH" bash "$D/read-back" 2>&1)" || true
has "reading back: no errors" "$OUT" "error 0 files"
for b in nodentity blog; do
  is_eq "reading back: three pictures of $b, whole" "$(grep -cE "^/buckets/$b/media/[0-9]+\.webp 300[0-9][0-9] bytes$" <<< "$OUT" || true)" 3
done
[ "$FAIL" = 0 ] || printf '%s\n' "$OUT"

"$REAL" exec "$N-s3" tar -C /data -cf - . | gzip -1 > "$D/whole.tar.gz"
size="$(wc -c < "$D/whole.tar.gz")"
"$REAL" stop "$N-s3" >/dev/null
CODE=0
head -c $((size / 2)) "$D/whole.tar.gz" | "$REAL" run --rm -i --volumes-from "$N-s3" --entrypoint tar "$IMAGE" -C /data -xzf - >/dev/null 2>&1 || CODE=$?
is_eq "a copy that is cut off on the way is an error" "$([ "$CODE" -ne 0 ] && echo error || echo "exit 0")" error

echo "a real postgres"
export DB="$N-db"
unset FAKE
"$REAL" run -d --name "$DB" -e POSTGRES_USER=nodentity -e POSTGRES_DB=nodentity -e POSTGRES_HOST_AUTH_METHOD=trust "$POSTGRES" >/dev/null
for _ in $(seq 120); do
  if "$REAL" exec "$DB" pg_isready -q -h 127.0.0.1 -U nodentity; then break; fi
  sleep 0.5
done
sql() { "$REAL" exec "$DB" psql -v ON_ERROR_STOP=1 -U nodentity -d "$1" -qtAc "$2"; }
real_rows() { for db in nodentity debug blog; do sql "$db" "SELECT DISTINCT who FROM posts JOIN accounts USING (id)"; done | tr '\n' ' '; }
sql nodentity "CREATE DATABASE debug"
sql nodentity "CREATE DATABASE blog"
B="$D/real"
mkdir -p "$B/keep-1" "$D/real-log"
for db in nodentity debug blog; do
  sql "$db" "CREATE TABLE users (id int); CREATE TABLE blog_posts (id int); CREATE TABLE accounts (id int PRIMARY KEY); CREATE TABLE posts (id int REFERENCES accounts, who text, body text); INSERT INTO accounts SELECT generate_series(1, 3000); INSERT INTO posts SELECT id, 'backup', md5(id::text) FROM accounts"
  "$REAL" exec "$DB" pg_dump -U nodentity -Fc "$db" > "$B/keep-1/$db.dump"
  sql "$db" "UPDATE posts SET who = 'node'"
done
echo backup > "$D/real-log/actions.jsonl"
tar -C "$D/real-log" -cf - . | gzip -1 > "$B/keep-1/admin-audit.tar.gz"
"$REAL" exec "$DB" sh -c 'mkdir /var/lib/admin-audit && echo node > /var/lib/admin-audit/actions.jsonl'
from "$B/keep-1" "$DATABASES"
is_eq "the databases hold the backup" "$(real_rows)" "backup backup backup "
is_eq "no restore had an error" "$(grep -c error <<< "$OUT" || true)" 0
is_eq "the last line says the databases are in" "$(tail -n 1 <<< "$OUT")" "the databases are in"
from "$B/keep-1" "$ADMIN_LOG"
is_eq "the admin log is the one of the backup" "$("$REAL" exec "$DB" cat /var/lib/admin-audit/actions.jsonl)" backup
is_eq "the node's own admin log is kept" "$(logged "$(first)"/admin-audit-*.tar)" node
sleep 1
from "$B/keep-1" "$DATABASES"
is_eq "the whole block again leaves two folders" "$(copies | grep -c .)" 2
size="$(wc -c < "$B/keep-1/blog.dump")"
for part in $((size / 2)) $((size - 200)); do
  CODE=0
  head -c "$part" "$B/keep-1/blog.dump" | "$REAL" exec -i "$DB" pg_restore -f /dev/null 2>/dev/null || CODE=$?
  is_eq "a dump cut at $part of $((size)) bytes is an error" "$([ "$CODE" -ne 0 ] && echo error || echo "exit 0")" error
done
sleep 1
from "$(first)" "$DATABASES"
is_eq "pasted in the first folder it goes back" "$(real_rows)" "node node node "
[ "$FAIL" = 0 ] || printf '%s\n' "$OUT"

echo "older nights, on a database that has every migration"
name_of() { basename "$1" .sql; }
up() {
  local db="$1" list="$2" have file name
  shift 2
  sql "$db" "CREATE TABLE IF NOT EXISTS $list (name text PRIMARY KEY, applied_at timestamptz DEFAULT now() NOT NULL)" 2>/dev/null
  have="$(sql "$db" "SELECT name FROM $list")"
  for file in "$@"; do
    name="$(name_of "$file")"
    grep -qxF "$name" <<< "$have" || { echo "BEGIN;"; cat "$file"; printf "\n;INSERT INTO %s (name) VALUES ('%s');COMMIT;\n" "$list" "$name"; }
  done | "$REAL" exec -i -e PGOPTIONS="-c client_min_messages=warning" "$DB" psql -X -q -v ON_ERROR_STOP=1 -U nodentity -d "$db" 2>&1
}
shape() { "$REAL" exec "$DB" pg_dump -U nodentity -s "$1" | grep -vE '^(--|COMMENT ON SCHEMA public |\\(un)?restrict |$)'; }
roles() {
  printf '%s\n' ADMIN_DB_PASSWORD=onlyInThisTestReads ADMIN_RW_DB_PASSWORD=onlyInThisTestWrites > "$D/env"
  ENV_FILE="$D/env" ADMIN_DB_CONTAINER="$DB" bash "$ROOT/scripts/admin.sh" role 2>&1
}
B="$D/nights"
MAIN=("$ROOT"/api/migrations/[0-9]*.sql)
BLOG=("$ROOT"/blog/api/migrations/[0-9]*.sql)
NIGHTS=("${MAIN[0]}" "${MAIN[$((${#MAIN[@]} / 5))]}" "${MAIN[$((${#MAIN[@]} / 2))]}" "${MAIN[$((${#MAIN[@]} - 3))]}")
again() { sql postgres "DROP DATABASE IF EXISTS $1 WITH (FORCE)" 2>/dev/null; sql postgres "CREATE DATABASE $1 TEMPLATE $2"; }
again nodentity template0
again blog template0
for file in "${MAIN[@]}"; do
  up nodentity schema_migrations "$file"
  [ "$file" != "${MAIN[0]}" ] || sql nodentity "INSERT INTO users (name) VALUES ('backup')"
  mkdir -p "$B/$(name_of "$file")"
  "$REAL" exec "$DB" pg_dump -U nodentity -Fc nodentity > "$B/$(name_of "$file")/nodentity.dump"
done
for file in "${BLOG[@]}"; do
  up blog blog_schema_migrations "$file"
  "$REAL" exec "$DB" pg_dump -U nodentity -Fc blog > "$B/blog-$(name_of "$file").dump"
done
sql nodentity "UPDATE users SET name = 'node'"
roles >/dev/null
again complete nodentity
again complete_blog blog
WANT="$(shape complete)"
n=0
for file in "${NIGHTS[@]}"; do
  night="$(name_of "$file")"
  blog="${BLOG[$((n++ % ${#BLOG[@]}))]}"
  again nodentity complete
  sql nodentity "CREATE TABLE of_a_newer_build (name text REFERENCES users)"
  again blog complete_blog
  cp "$D/real/keep-1/debug.dump" "$B/$night/"
  cp "$B/blog-$(name_of "$blog").dump" "$B/$night/blog.dump"
  from "$B/$night" "$DATABASES"
  is_eq "a night of $night: no restore has an error" "$(grep -m 1 'error' <<< "$OUT" || true)" ""
  is_eq "a night of $night: the last line says the databases are in" "$(tail -n 1 <<< "$OUT")" "the databases are in"
  is_eq "a night of $night: the api can apply the rest" "$(up nodentity schema_migrations "${MAIN[@]}" | grep -m 1 ERROR || true)" ""
  is_eq "a night of $night: the blog can too" "$(up blog blog_schema_migrations "${BLOG[@]}" | grep -m 1 ERROR || true)" ""
  is_eq "a night of $night: it has the accounts of the backup" "$(sql nodentity "SELECT name FROM users")" backup
  has "a night of $night: the admin roles get their rights back" "$(roles)" "admin_ro reads only"
  is_eq "a night of $night: tables, rights and owners are the same as without a restore" "$(diff <(shape nodentity) <(echo "$WANT") | head -n 5)" ""
done
"$REAL" exec "$DB" sh -c '{ echo "BEGIN; SELECT count(id) FROM users;"; sleep 60; } | psql -U admin_ro -d nodentity' >/dev/null 2>&1 &
for _ in $(seq 100); do
  [ "$(sql nodentity "SELECT count(*) FROM pg_stat_activity WHERE usename = 'admin_ro' AND state = 'idle in transaction'")" = 0 ] || break
  sleep 0.1
done
from "$B/$night" "$DATABASES"
has "an app that is connected and rests: it stops" "$OUT" "still connected to the database nodentity|admin_ro|"
is_eq "an app that is connected and rests: no table is gone" "$(diff <(shape nodentity) <(echo "$WANT") | head -n 5)" ""
"$REAL" exec "$DB" sh -c '{ echo "SELECT 1;"; sleep 60; } | psql -U nodentity -d blog' >/dev/null 2>&1 &
for _ in $(seq 100); do
  [ "$(sql nodentity "SELECT count(*) FROM pg_stat_activity WHERE datname = 'blog'")" = 0 ] || break
  sleep 0.1
done
from "$B/$night" "$DATABASES"
has "somebody on the blog: it says so" "$OUT" "still connected to the database blog|nodentity|"
mkdir "$B/swapped"
cp "$B/$night/debug.dump" "$B/swapped/"
cp "$B/$night/blog.dump" "$B/swapped/"
cp "$B/$night/blog.dump" "$B/swapped/nodentity.dump"
sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('nodentity', 'blog')" >/dev/null
from "$B/swapped" "$DATABASES"
has "the blog's dump under the main name: it stops" "$OUT" "nodentity.dump is of another database or an empty one"
is_eq "the blog's dump under the main name: no table is gone" "$(diff <(shape nodentity) <(echo "$WANT") | head -n 5)" ""
"$REAL" exec "$DB" sh -c '{ echo "BEGIN; SELECT count(id) FROM users;"; sleep 60; } | psql -U admin_ro -d nodentity' >/dev/null 2>&1 &
for _ in $(seq 100); do
  [ "$(sql nodentity "SELECT count(*) FROM pg_stat_activity WHERE usename = 'admin_ro' AND state = 'idle in transaction'")" = 0 ] || break
  sleep 0.1
done
mkdir -p "$B/before-restore-lock" && echo copy > "$B/before-restore-lock/nodentity.dump"
from "$B/$night" "now=before-restore-lock
$EMPTYING"
has "a table in use: the emptying gives up by itself" "$OUT" "lock timeout"
is_eq "a table in use: no table is gone" "$(diff <(shape nodentity) <(echo "$WANT") | head -n 5)" ""
done_testing
