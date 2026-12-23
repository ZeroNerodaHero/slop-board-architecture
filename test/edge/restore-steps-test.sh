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
    "$REAL" rm -f "$N-old" "$N-s3" >/dev/null 2>&1 || true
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

echo "what the page says"
is_eq "nothing is unpacked into the running storage" "$(grep -rhoE 'docker exec [^|]*s3 tar [^|]*-x[a-z]*f?' "$ROOT/docs" "$ROOT/scripts" "$DOC" | head -n 1)" ""
last=0
while read -r line; do
  at="$(grep -nF -- "$line" <<< "$SECTION" | head -n 1 | cut -d: -f1)" || true
  if [ -n "$at" ] && [ "$at" -gt "$last" ]; then ok "in its place: $line"; last="$at"; else bad "missing or out of place: $line"; fi
done <<'LINES'
only with the owner's own yes
whole && echo "the archive is complete
sudo docker exec database psql -U nodentity -d nodentity -tAc "SELECT count(*) FROM users"
./scripts/deploy.sh blog
./scripts/deploy.sh admin
sudo ./scripts/slop-node --services database,redis,s3 --allow-primary
sudo docker stop blog-api admin-api
cat nodentity.dump | ssh thinkpad 'sudo docker exec -i database pg_restore -U nodentity -d nodentity --clean --if-exists'
cat debug.dump | ssh thinkpad 'sudo docker exec -i database pg_restore -U nodentity -d debug --clean --if-exists'
cat blog.dump | ssh thinkpad 'sudo docker exec -i database pg_restore -U nodentity -d blog --clean --if-exists'
sudo docker stop s3
sudo docker start s3
sudo ./scripts/slop-node --services api,chat,events,database,redis,s3 --allow-primary --replicas api=3 --start
sudo docker start blog-api admin-api
./scripts/deploy.sh admin role
cat admin-audit.tar.gz | ssh thinkpad 'gunzip | sudo docker exec -i admin-api tar -C /var/lib/admin-audit -xf -'
fs.verify -v /buckets/$b
LINES
if [ -z "$PICK" ] || [ -z "$PICTURES" ] || [ -z "$READ_BACK" ]; then
  bad "the page has the blocks that check the archive, restore the pictures and read them back"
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
    *) echo "unexpected: docker $*" >&2; exit 99 ;;
  esac
  for a in "$@"; do if [ "$a" = s3 ]; then a="$NAME"; fi; args+=("$a"); done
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
  *) echo "unexpected: docker $*" >&2; exit 99 ;;
esac
SH
chmod +x "$D/bin"/*

pack() { tar -C "$D/old" -cf - . | gzip -1 > "$D/backups/20260101-000000/s3.tar.gz"; }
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
"$REAL" exec "$N-old" tar -C /data -cf - . | gzip -1 > "$D/backups/20260101-000000/s3.tar.gz"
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
done_testing
