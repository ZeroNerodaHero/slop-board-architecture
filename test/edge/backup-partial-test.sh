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
has() { if printf '%s' "$2" | grep -qF -- "$3"; then ok "$1"; else bad "$1 (no '$3')"; fi; }

REAL_GZIP="$(command -v gzip)"
REAL_SLEEP="$(command -v sleep)"
REAL_RM="$(command -v rm)"
REAL_MV="$(command -v mv)"
export REAL_MV REAL_GZIP REAL_SLEEP REAL_RM FAKE_COPYING="$D/copying"

mkdir -p "$D/bin"
cat > "$D/bin/ssh" <<'SH'
#!/usr/bin/env bash
drop() { echo "Connection reset by 10.66.7.2 port 22" >&2; exit 255; }
case "${*: -1}" in
  *"datname = 'debug'"*) [ "$FAKE" != ask-debug ] || drop; echo 1 ;;
  *"datname = 'blog'"*) [ "$FAKE" != ask-blog ] && [ -z "${FAKE_BLOG:-}" ] || drop; echo 1 ;;
  *"pg_dump -U nodentity -Fc nodentity"*) printf 'PGDMP-main'; [ "$FAKE" != dump-main ] || drop ;;
  *"pg_dump -U nodentity -Fc debug"*) if [ "$FAKE" = junk-debug ]; then echo junk; exit 0; fi; printf 'PGDMP-debug'; [ "$FAKE" != dump-debug ] || drop ;;
  *"pg_dump -U nodentity -Fc blog"*) printf 'PGDMP-blog'; [ "$FAKE" != dump-blog ] || drop ;;
  *"docker exec s3 tar"*)
    ls "$SLOP_BACKUP_DIR" > "$FAKE_COPYING.saw"
    printf 'files'
    case "$FAKE" in
      tar) echo "tar: ./filer/000123.ldb: No such file or directory" >&2; exit 1 ;;
      stop) : > "$FAKE_COPYING"; exec "$REAL_SLEEP" 5 ;;
    esac
    head -c 1024 /dev/zero ;;
  *"docker volume ls -q"*) echo end-of-list ;;
  *) echo "unexpected ssh: ${*: -1}" >&2; exit 99 ;;
esac
exit 0
SH
cat > "$D/bin/gzip" <<'SH'
#!/usr/bin/env bash
if [ "$FAKE" = badgzip ] && [ "$1" = -dc ]; then exit 1; fi
exec "$REAL_GZIP" "$@"
SH
cat > "$D/bin/rm" <<'SH'
#!/usr/bin/env bash
if [ "$FAKE" = stuck ]; then case "$*" in *partial-*) echo "rm: Permission denied" >&2; exit 1 ;; esac; fi
exec "$REAL_RM" "$@"
SH
cat > "$D/bin/mv" <<'SH'
#!/usr/bin/env bash
if [ "$FAKE" = stuck-mv ]; then case "$*" in */partial-*) echo "mv: Input/output error" >&2; exit 1 ;; esac; fi
exec "$REAL_MV" "$@"
SH
printf '#!/usr/bin/env bash\nexit 0\n' > "$D/bin/sleep"
chmod +x "$D/bin"/*

ago() { date -d "$1 days ago" +%Y%m%d%H%M 2>/dev/null || date -v"-$1d" +%Y%m%d%H%M; }
folder() { mkdir -p "$B/$1"; printf 'PGDMP-old' > "$B/$1/nodentity.dump"; touch -t "$(ago "$2")" "$B/$1"; }

fresh() {
  B="$D/backups-$1"
  rm -rf "$B"
  folder 20251212-031700 40
  folder 20260101-031700 20
  folder 20260110-031700 10
  ln -s "$B/20260110-031700" "$B/latest"
}

pull() {
  CODE=0
  OUT="$(FAKE="$1" PATH="$D/bin:$PATH" SLOP_BACKUP_DIR="$B" bash "$SCRIPT" 2>&1)" || CODE=$?
}

list() { find "$B" -mindepth 1 -maxdepth 1 -name "$1" | sort; }
count() { list "$1" | grep -c . || true; }
there() { if [ -e "$B/$1" ]; then echo yes; else echo no; fi; }
held() {
  local f
  [ -n "$1" ] || { echo "no folder"; return; }
  for f in "$1"/*; do
    case "$f" in */s3) printf 's3=%s ' "$(cat "$f"/*.gz | gunzip -c | tr -d '\0')" ;; *) printf '%s=%s ' "${f##*/}" "$(cat "$f")" ;; esac
  done
}

MAIN="nodentity.dump=PGDMP-main "
DEBUG="debug.dump=PGDMP-debug "
BLOG="blog.dump=PGDMP-blog "

fails() {
  is_eq "$1: fails" "$([ "$CODE" -ne 0 ] && echo failed || echo "exit 0")" failed
  is_eq "$1: latest does not move" "$(readlink "$B/latest")" "$B/20260110-031700"
  is_eq "$1: no complete backup is pruned or added" "$(count '20*')" 3
  is_eq "$1: nothing half written is left" "$(count '.*.part')" 0
}

keeps() {
  fails "$1"
  is_eq "$1: one partial folder" "$(count 'partial-*')" 1
  is_eq "$1: it holds" "$(held "$(list 'partial-*' | tail -1)")" "$2"
}

while IFS='|' read -r mode name want; do
  echo "$name"
  fresh "$mode"
  pull "$mode"
  keeps "$name" "$want"
  has "$name: says where the dumps are" "$OUT" "$B/partial-"
done <<CASES
tar|the file copy fails|$BLOG$DEBUG$MAIN
badgzip|the file copy is broken|$BLOG$DEBUG$MAIN
ask-debug|the debug question fails three times|$MAIN
ask-blog|the blog question fails three times|$DEBUG$MAIN
dump-debug|the debug dump is cut off|$MAIN
dump-blog|the blog dump is cut off|$DEBUG$MAIN
junk-debug|the debug dump is not a dump|$MAIN
CASES
is_eq "only this user can open it" "$(ls -ld "$(list 'partial-*' | tail -1)" | cut -c1-10)" "drwx------"

echo "the main dump is cut off"
fresh dump-main
pull dump-main
fails "the main dump is cut off"
is_eq "the main dump is cut off: no partial folder" "$(count 'partial-*')" 0

echo "the error output is closed"
fresh closed
(code=0; FAKE=tar PATH="$D/bin:$PATH" SLOP_BACKUP_DIR="$B" bash "$SCRIPT" 2>&1 > /dev/null || code=$?; echo "$code" > "$D/code") | true
CODE="$(cat "$D/code")"
keeps "the error output is closed" "$BLOG$DEBUG$MAIN"

for gap in none 0 0.003 0.006 0.01; do
  name="stopped during the file copy, second signal: $gap"
  echo "$name"
  fresh stop
  rm -f "$FAKE_COPYING"
  set -m
  FAKE=stop PATH="$D/bin:$PATH" SLOP_BACKUP_DIR="$B" bash "$SCRIPT" > /dev/null 2>&1 &
  pid=$!
  set +m
  for _ in $(seq 300); do [ -e "$FAKE_COPYING" ] && break; sleep 0.1; done
  if [ "$gap" = none ]; then
    kill -TERM -- "-$pid"
  else
    kill -TERM "$pid"
    sleep "$gap"
    kill -TERM -- "-$pid" 2>/dev/null || true
  fi
  CODE=0
  wait "$pid" 2>/dev/null || CODE=$?
  keeps "$name" "$BLOG$DEBUG$MAIN"
done

echo "only the newest partial folder is kept"
for mode in tar ask-debug; do
  fresh "newest-$mode"
  folder partial-20260108-031700 3
  folder partial-20990108-031700 0
  folder partial-notes 90
  pull "$mode"
  fails "$mode with an older partial folder"
  is_eq "$mode: the older one goes" "$(there partial-20260108-031700)" no
  is_eq "$mode: the new one is there, a newer one stays" "$(count 'partial-20*')" 2
  is_eq "$mode: a folder the script did not make stays" "$(there partial-notes)" yes
done

echo "the older partial folder stays until newer dumps are safe"
fresh dump-main-again
folder partial-20260108-031700 20
pull dump-main
fails "the main dump fails"
is_eq "the main dump fails: the older partial folder stays" "$(there partial-20260108-031700)" yes
fresh stuck-mv
folder partial-20260108-031700 3
export FAKE_BLOG=drop
pull stuck-mv
unset FAKE_BLOG
is_eq "the new folder cannot be named: it fails" "$([ "$CODE" -ne 0 ] && echo failed)" failed
is_eq "the new folder cannot be named: the older partial folder stays" "$(there partial-20260108-031700)" yes
is_eq "the new folder cannot be named: its dumps stay too" "$(held "$(list '.*.part')")" "$DEBUG$MAIN"

echo "a complete backup"
fresh complete
folder partial-20260108-031700 10
folder partial-notes 90
pull ok
is_eq "it succeeds" "$CODE" 0
is_eq "it holds everything" "$(held "$(readlink "$B/latest")")" "$BLOG$DEBUG${MAIN}s3=files "
is_eq "the older partial folder is gone before the files are copied" "$(grep -c partial-2026 "$FAKE_COPYING.saw" || true)" 0
is_eq "complete backups of 20 and 40 days go" "$(there 20260101-031700) $(there 20251212-031700)" "no no"
is_eq "a complete backup of 10 days stays" "$(there 20260110-031700)" yes
is_eq "a folder the script did not make stays" "$(there partial-notes)" yes
is_eq "nothing half written is left" "$(count '.*.part')" 0

echo "a partial folder that cannot be removed"
fresh stuck
folder partial-20260108-031700 10
pull stuck
is_eq "it does not fail a complete backup" "$CODE" 0
is_eq "the complete backup holds everything" "$(held "$(readlink "$B/latest")")" "$BLOG$DEBUG${MAIN}s3=files "

echo "the number of days"
fresh days
export SLOP_BACKUP_KEEP_DAYS=30
pull ok
unset SLOP_BACKUP_KEEP_DAYS
is_eq "30 days keeps 20 and drops 40" "$(there 20260101-031700) $(there 20251212-031700)" "yes no"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
