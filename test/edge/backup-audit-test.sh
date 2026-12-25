#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="${BACKUP_PULL:-$ROOT/scripts/backup-pull.sh}"
PASS=0
FAIL=0
D="$(mktemp -d)"

stop_fakes() {
  local p
  cat "$D"/*/state/pids 2>/dev/null | while read -r p; do
    case "$(ps -o args= -p "$p" 2>/dev/null)" in 'sleep 300') kill -KILL "$p" 2>/dev/null || true ;; esac
  done
}
trap 'stop_fakes; rm -rf "${D:?}"' EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }
has() { if grep -qF -- "$3" <<< "$2"; then ok "$1"; else bad "$1 (no '$3')"; fi; }

REAL_SLEEP="$(command -v sleep)"
export REAL_SLEEP
mkdir -p "$D/bin" "$D/node/full" "$D/node/empty"
printf '{"action":"login","actor":"billy"}\n{"action":"groups_cap.set"}\n' > "$D/node/full/actions.jsonl"

cat > "$D/bin/ssh" <<'SH'
#!/usr/bin/env bash
exec sh -c "${*: -1}"
SH
cat > "$D/bin/sleep" <<'SH'
#!/usr/bin/env bash
printf '%s ' "$1" >> "$FAKE_STATE/slept"
SH
cat > "$D/bin/sudo" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_STATE/asked"
drop() { echo "Connection reset by the node" >&2; exit 255; }
hang() { echo $$ >> "$FAKE_STATE/pids"; exec -a sleep "$REAL_SLEEP" 300; }
tries() { printf x >> "$FAKE_STATE/$1.tries"; wc -c < "$FAKE_STATE/$1.tries" | tr -d ' '; }
case "$*" in
  "docker exec database psql "*) echo 1 ;;
  "docker exec database pg_dump -U nodentity -Fc "*) printf 'PGDMP-%s' "${*: -1}" ;;
  "docker exec s3 tar -C /data -cf - .") printf 'files'; [ "$FAKE" != no-s3 ] || drop; head -c 1024 /dev/zero ;;
  "docker volume ls -q")
    case "$FAKE" in
      ask-drop) drop ;;
      ask-cut) printf 'nodentity_db-data\n'; drop ;;
      ask-hang) hang ;;
      ask-blip) [ "$(tries ask)" -gt 2 ] || drop ;;
      gone) printf 'nodentity_db-data\nother_admin_admin-audit\nadmin_admin-audit2\n'; exit 0 ;;
      none) exit 0 ;;
    esac
    printf 'admin_admin-audit\nnodentity_db-data\n' ;;
  "docker exec admin-api tar -C /var/lib/admin-audit -cf - .")
    ls "$SLOP_BACKUP_DIR" > "$FAKE_STATE/saw"
    case "$FAKE" in
      no-container) echo "Error response from daemon: No such container: admin-api" >&2; exit 1 ;;
      copy-cut) tar -C "$FAKE_NODE/full" -cf - . | head -c 700; drop ;;
      copy-short) tar -C "$FAKE_NODE/full" -cf - . | head -c 700; exit 0 ;;
      copy-half) tar -C "$FAKE_NODE/full" -cf - . | head -c 512; exit 0 ;;
      copy-junk) echo junk; exit 0 ;;
      copy-nothing) exit 0 ;;
      copy-hang) tar -C "$FAKE_NODE/full" -cf - . | head -c 700; hang ;;
      copy-stop) trap 'exit 255' INT; : > "$FAKE_STATE/copying"; for _ in $(seq 30); do "$REAL_SLEEP" 0.1; done; exit 255 ;;
      copy-blip) [ "$(tries copy)" -gt 2 ] || drop ;;
      empty) exec tar -C "$FAKE_NODE/empty" -cf - . ;;
    esac
    exec tar -C "$FAKE_NODE/full" -cf - . ;;
  *) echo "unexpected command on the node: $*" >&2; exit 99 ;;
esac
SH
chmod +x "$D/bin"/*

fresh() {
  C="$D/case-$1"
  B="$C/backups"
  mkdir -p "$C/state" "$C/status" "$B/20200101-000000"
  touch -t 202001010000 "$B/20200101-000000"
  ln -s "$B/20200101-000000" "$B/latest"
  echo 2020-01-01T00:00:00Z > "$C/status/last-ok"
}
settings() { env FAKE="$1" FAKE_NODE="$D/node" FAKE_STATE="$C/state" PATH="$D/bin:$PATH" SLOP_BACKUP_DIR="$B" SLOP_BACKUP_STATUS_DIR="$C/status" SLOP_BACKUP_LIMIT="${LIMIT:-1m}" "${@:2}"; }
night() {
  fresh "$1"
  CODE=0
  OUT="$(settings "$1" bash "$SCRIPT" 2>&1)" || CODE=$?
}
names() { (cd "$B/latest/" && ls -A | tr '\n' ' '); }
rest() { printf '%s %s %s %s' "$(cat "$B/latest/nodentity.dump")" "$(cat "$B/latest/debug.dump")" "$(cat "$B/latest/blog.dump")" "$(cat "$B/latest/s3"/*.gz | gunzip -c | tr -d '\0')"; }
moved() { if [ "$(readlink "$B/latest")" = "$B/20200101-000000" ]; then echo no; else echo yes; fi; }
marked() { if [ "$(cat "$C/status/last-ok")" = 2020-01-01T00:00:00Z ]; then echo no; else echo yes; fi; }
old() { if [ -d "$B/20200101-000000" ]; then echo kept; else echo pruned; fi; }
extra() { find "$B" -mindepth 1 -maxdepth 1 \( -name '.*' -o -name 'partial-*' \) | grep -c . || true; }
slept() { cat "$C/state/slept" 2>/dev/null || true; }
log_in() {
  local out="$C/restored"
  mkdir -p "$out"
  tar -xzf "$B/latest/admin-audit.tar.gz" -C "$out" 2>/dev/null || { echo "no archive"; return; }
  (cd "$out" && find . -type f | sort | while read -r f; do printf '%s\n' "$f"; cat "$f"; done)
}

REST="PGDMP-nodentity PGDMP-debug PGDMP-blog files"
DUMPS="blog.dump debug.dump nodentity.dump s3 "
ALL="admin-audit.tar.gz $DUMPS"
LOG="$(printf './actions.jsonl\n'; cat "$D/node/full/actions.jsonl")"

rest_is_good() {
  is_eq "$1: the databases and files are the newest backup" "$(moved)" yes
  is_eq "$1: they are whole" "$(rest)" "$REST"
  is_eq "$1: no partial or hidden folder" "$(extra)" 0
  is_eq "$1: old backups go as before" "$(old)" pruned
}
good() {
  is_eq "$1: the night is ok" "$CODE" 0
  is_eq "$1: the backup holds" "$(names)" "$2"
  is_eq "$1: stats sees a whole backup" "$(marked)" yes
  rest_is_good "$1"
}
only_the_log_failed() {
  is_eq "$1: the night is not ok" "$([ "$CODE" -ne 0 ] && echo failed || echo "exit 0")" failed
  is_eq "$1: the backup holds the rest and nothing half written" "$(names)" "$DUMPS"
  is_eq "$1: stats does not see a whole backup" "$(marked)" no
  rest_is_good "$1"
}

echo "the log is there"
night there
good "the log is there" "$ALL"
is_eq "the log comes back as it was" "$(log_in)" "$LOG"
is_eq "old backups go before the log is copied, so a hung copy cannot stop that" "$(grep -c 20200101 "$C/state/saw" || true)" 0
is_eq "no waits" "$(slept)" ""
is_eq "the folder stays closed" "$(ls -ld "$B/latest/" | cut -c1-10)" "drwx------"
is_eq "the log has the same mode as the files" "$(ls -l "$B/latest/admin-audit.tar.gz" 2>/dev/null | cut -c1-10)" "$(ls -l "$B/latest/s3"/*.gz | cut -c1-10)"
is_eq "the node is only asked, listed and read" "$(grep -vEc '^docker (exec database (psql|pg_dump) |exec (s3|admin-api) tar -C [^ ]+ -cf - \.$|volume ls -q$)' "$C/state/asked" || true)" 0

echo "the volume is empty"
night empty
good "the volume is empty" "$ALL"
is_eq "the volume is empty: so is the archive" "$(log_in)" ""

for mode in gone none; do
  echo "no such volume: $mode"
  night "$mode"
  good "no such volume: $mode" "$DUMPS"
  has "no such volume: $mode: says so" "$OUT" "no admin_admin-audit volume"
  is_eq "no such volume: $mode: nothing tries to read it" "$(grep -c admin-api "$C/state/asked" || true)" 0
done

for mode in ask-blip copy-blip; do
  echo "two dropped connections: $mode"
  night "$mode"
  good "two dropped connections: $mode" "$ALL"
  is_eq "two dropped connections: $mode: the log is whole" "$(log_in)" "$LOG"
  is_eq "two dropped connections: $mode: waits" "$(slept)" "10 10 "
done

for mode in ask-drop ask-cut no-container copy-cut copy-short copy-half copy-junk copy-nothing; do
  echo "the log cannot be copied: $mode"
  night "$mode"
  only_the_log_failed "$mode"
  has "$mode: says what is missing" "$OUT" "could not copy the admin log"
  is_eq "$mode: three tries" "$(slept)" "10 10 "
done

echo "a tool on this machine is broken"
mkdir "$D/broken"
printf '#!/usr/bin/env bash\nexit 2\n' > "$D/broken/grep"
chmod +x "$D/broken/grep"
fresh no-grep
CODE=0
OUT="$(settings there env PATH="$D/broken:$D/bin:$PATH" bash "$SCRIPT" 2>&1)" || CODE=$?
good "the check for the volume cannot run grep" "$ALL"

echo "an old backup cannot be removed"
mkdir "$D/stuck"
printf '#!/usr/bin/env bash\ncase "$*" in *20200101-*) echo "rm: Permission denied" >&2; exit 1 ;; esac\nexec %q "$@"\n' "$(command -v rm)" > "$D/stuck/rm"
chmod +x "$D/stuck/rm"
for mode in there no-container; do
  fresh "stuck-$mode"
  CODE=0
  OUT="$(settings "$mode" env PATH="$D/stuck:$D/bin:$PATH" bash "$SCRIPT" 2>&1)" || CODE=$?
  is_eq "stuck, $mode: the night is not ok" "$([ "$CODE" -ne 0 ] && echo failed || echo "exit 0")" failed
  is_eq "stuck, $mode: the rest is whole" "$(moved) $(rest)" "yes $REST"
  if [ "$mode" = there ]; then
    is_eq "stuck, $mode: the log is copied, stats sees it" "$(names)$(marked)" "${ALL}yes"
    has "stuck, $mode: says why" "$OUT" "could not remove every backup older than 14 days"
  else
    is_eq "stuck, $mode: stats does not see a whole backup" "$(marked)" no
    has "stuck, $mode: says the log is missing" "$OUT" "could not copy the admin log"
  fi
done

echo "one ctrl-c during the copy"
fresh copy-stop
set -m
settings copy-stop env SLOP_BACKUP_LIMITED=1 python3 -c 'import os, signal, sys; signal.signal(signal.SIGINT, signal.SIG_DFL); os.execvp(sys.argv[1], sys.argv[1:])' bash "$SCRIPT" > "$C/log" 2>&1 &
pid=$!
set +m
for _ in $(seq 100); do [ -e "$C/state/copying" ] && break; sleep 0.1; done
kill -INT -- "-$pid" 2>/dev/null || true
CODE=0
wait "$pid" 2>/dev/null || CODE=$?
only_the_log_failed "one ctrl-c"
is_eq "one ctrl-c: it does not try again" "$(grep -c admin-api "$C/state/asked")" 1

echo "nobody reads the error output"
fresh closed
(code=0; settings no-container bash "$SCRIPT" 2>&1 >/dev/null || code=$?; echo "$code" > "$C/code") | true
CODE="$(cat "$C/code")"
only_the_log_failed "nobody reads the error output"
fresh closed-gone
(code=0; settings gone bash "$SCRIPT" 2>&1 >/dev/null || code=$?; echo "$code" > "$C/code") | true
CODE="$(cat "$C/code")"
good "nobody reads that there is no volume" "$DUMPS"

echo "the rest fails"
night no-s3
is_eq "the rest fails: latest stays" "$(moved)" no
is_eq "the rest fails: the log does not make it whole" "$(marked) $(old)" "no kept"

if command -v timeout >/dev/null 2>&1; then
  for mode in ask-hang copy-hang; do
    echo "the time is up: $mode"
    LIMIT=3s night "$mode"
    is_eq "$mode: ends as a run that took too long" "$CODE" 124
    only_the_log_failed "$mode"
    left=0
    while read -r p; do case "$(ps -o args= -p "$p" 2>/dev/null)" in 'sleep 300') left=$((left + 1)) ;; esac; done < "$C/state/pids"
    is_eq "$mode: no copy is left running" "$left" 0
  done
fi

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
