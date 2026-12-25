#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
fails=0

stop_fakes() {
  local p
  cat "$work"/*/pids 2>/dev/null | while read -r p; do
    case "$(ps -o args= -p "$p" 2>/dev/null)" in 'sleep 300') kill -KILL "$p" 2>/dev/null || true ;; esac
  done
}
trap 'stop_fakes; rm -rf "$work"' EXIT

ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fails=$((fails + 1)); }
check() { local what="$1"; shift; if "$@"; then ok "$what"; else bad "$what"; fi; }

mkdir "$work/bin"
cat > "$work/bin/ssh" <<'FAKE'
#!/usr/bin/env bash
cmd="${*: -1}"
hang() {
  [ "$FAKE_HANG" = "$1" ] || return 0
  [ -z "${FAKE_STUBBORN:-}" ] || trap '' TERM
  echo $$ >> "$FAKE_PIDS"
  exec sleep 300
}
case "$cmd" in
  *'-Fc nodentity'*) printf PGDMP-main; hang main ;;
  *'pg_database'*) hang ask; echo 1 ;;
  *'-Fc debug'*) printf PGDMP-debug; hang debug ;;
  *'-Fc blog'*) printf PGDMP-blog; hang blog ;;
  *'s3 tar'*) printf tarbytes; hang s3; head -c 1024 /dev/zero ;;
  *'docker volume ls -q'*) echo end-of-list ;;
  *) echo "unexpected: $cmd" >&2; exit 9 ;;
esac
FAKE
chmod +x "$work/bin/ssh"
if command -v gnutimeout >/dev/null 2>&1; then
  ln -s "$(command -v gnutimeout)" "$work/bin/timeout"
fi

new_case() {
  dir="$work/$1"
  mkdir -p "$dir/backups/20200101-000000"
  : > "$dir/pids"
  echo old > "$dir/backups/20200101-000000/nodentity.dump"
  touch "$dir/backups/20200101-000000"
  ln -s "$dir/backups/20200101-000000" "$dir/backups/latest"
}

backup() {
  local waited=0
  rc=still-running
  env PATH="${CASE_PATH:-$work/bin:$PATH}" SLOP_BACKUP_DIR="$dir/backups" SLOP_BACKUP_LIMIT="${LIMIT:-2s}" \
    FAKE_PIDS="$dir/pids" FAKE_HANG="${1:-}" FAKE_STUBBORN="${STUBBORN:-}" \
    "$BASH" "${SCRIPT:-$root/scripts/backup-pull.sh}" > "$dir/log" 2>&1 &
  local pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge "${PATIENCE:-15}" ]; then
      kill -KILL "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
      return 0
    fi
    sleep 1
    waited=$((waited + 1))
  done
  rc=0
  wait "$pid" || rc=$?
}

none_left() {
  local p
  sleep 1
  while read -r p; do
    ! kill -0 "$p" 2>/dev/null || return 1
  done < "$dir/pids"
}
no_part() { [ -z "$(find "$dir/backups" -mindepth 1 -maxdepth 1 -name '.*')" ]; }
old_kept() { [ "$(cat "$dir/backups/20200101-000000/nodentity.dump")" = old ]; }
latest_is_old() { [ "$(readlink "$dir/backups/latest")" = "$dir/backups/20200101-000000" ]; }
kept() { (cd "$dir/backups" && ls -A partial-*/ 2>/dev/null | tr '\n' ' '); }
latest_is_new() { [ -d "$dir/backups/latest/" ] && ! latest_is_old; }
whole() { [ -s "$dir/backups/latest/nodentity.dump" ] && [ -s "$dir/backups/latest/debug.dump" ] && [ -s "$dir/backups/latest/blog.dump" ] && cat "$dir/backups/latest/${1:-s3}"/*.gz | gzip -t; }

hang_case() {
  new_case "$1"
  backup "$1"
  check "$1 hangs: the run ends by itself, not ok (exit $rc)" [ "$rc" = 124 ]
  check "$1 hangs: no half backup is left" no_part
  check "$1 hangs: the finished dumps are kept (${2:-none})" [ "$(kept)" = "${2:+$2 }" ]
  check "$1 hangs: latest stays on the last whole backup" latest_is_old
  check "$1 hangs: the last whole backup is untouched" old_kept
  check "$1 hangs: no copy is left running" none_left
}

next_night_case() {
  hang_case s3 "blog.dump debug.dump nodentity.dump"
  LIMIT=1m backup
  check "the night after a hang makes a backup (exit $rc)" [ "$rc" = 0 ]
  check "the night after a hang has every file" whole
  check "the night after a hang leaves no half backup" no_part
}

stubborn_case() {
  new_case stubborn
  sed 's/-k 1m/-k 1s/' "$root/scripts/backup-pull.sh" > "$dir/backup-pull.sh"
  SCRIPT="$dir/backup-pull.sh" STUBBORN=1 backup s3
  check "a copy that ignores the stop: the run still ends (exit $rc)" [ "$rc" != still-running ]
  check "a copy that ignores the stop: the run is not ok" [ "$rc" != 0 ]
  check "a copy that ignores the stop: latest stays" latest_is_old
}

late_case() {
  local tool="$1" real
  new_case "late-$tool"
  real="$(command -v "$tool")"
  touch -t 202001010000 "$dir/backups/20200101-000000"
  mkdir "$dir/bin"
  {
    printf '#!/usr/bin/env bash\nreal=%q\n' "$real"
    cat <<'SLOW'
for a in "$@"; do
  case "$a" in */20[0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]) sleep 7; break ;; esac
done
exec "$real" "$@"
SLOW
  } > "$dir/bin/$tool"
  chmod +x "$dir/bin/$tool"
  CASE_PATH="$dir/bin:$work/bin:$PATH" LIMIT=5s backup
  check "the limit lands in the last $tool: the run still ends (exit $rc)" [ "$rc" != still-running ]
  check "the limit lands in the last $tool: latest is the new backup" latest_is_new
  check "the limit lands in the last $tool: the new backup is whole" whole
  check "the limit lands in the last $tool: no half backup is left" no_part
  check "the limit lands in the last $tool: the old backup is not half removed" [ ! -e "$dir/backups/20200101-000000" ]
}

ctrl_c_case() {
  local tries
  for tries in 1 2 3 4 5 6; do
    new_case "ctrl-c-$tries"
    python3 - "$BASH" "$root/scripts/backup-pull.sh" "$dir" "$work/bin" > "$dir/log" 2>&1 <<'PY' || true
import os, pty, select, signal, sys, time
bash, script, d, fake = sys.argv[1:]
print("ctrl-c ignored at start:", signal.getsignal(signal.SIGINT) == signal.SIG_IGN, flush=True)
pid, tty = pty.fork()
if pid == 0:
    signal.signal(signal.SIGINT, signal.SIG_DFL)
    os.environ.update(PATH=fake + ":" + os.environ["PATH"], SLOP_BACKUP_DIR=d + "/backups", SLOP_BACKUP_LIMIT="30s", FAKE_PIDS=d + "/pids", FAKE_HANG="main")
    os.execv(bash, [bash, script])
end = time.time() + 10
while time.time() < end and not os.path.getsize(d + "/pids"):
    time.sleep(0.1)
os.write(tty, b"\x03")
end = time.time() + 10
while time.time() < end and os.waitpid(pid, os.WNOHANG)[0] == 0:
    if select.select([tty], [], [], 0.1)[0]:
        try:
            print(os.read(tty, 4096))
        except OSError:
            time.sleep(0.1)
PY
    check "ctrl-c, try $tries: the copy had started" [ -s "$dir/pids" ]
    check "ctrl-c, try $tries: no half backup is left" no_part
    no_part || { cat "$dir/log"; ls -lA "$dir/backups" "$dir/backups"/.*.part; }
    check "ctrl-c, try $tries: latest stays" latest_is_old
  done
}

bare_case() {
  local tool
  new_case bare
  mkdir "$dir/bin"
  for tool in mkdir date rm head grep gzip mv ln find du cut cat env sleep; do
    ln -s "$(command -v "$tool")" "$dir/bin/$tool"
  done
  printf '#!%s\n' "$BASH" > "$dir/bin/ssh"
  tail -n +2 "$work/bin/ssh" >> "$dir/bin/ssh"
  chmod +x "$dir/bin/ssh"
  CASE_PATH="$dir/bin" backup
  check "without the timeout command there is still a backup (exit $rc)" [ "$rc" = 0 ]
  check "without the timeout command every file is there" whole .
}

hour_case() {
  check "a run may take an hour unless told otherwise" grep -q 'SLOP_BACKUP_LIMIT:-1h}' "$root/scripts/backup-pull.sh"
}

finished_first() { hang_case "$1" "${*:2}"; }

cases=("hang_case main" "finished_first ask nodentity.dump" "finished_first debug nodentity.dump" "finished_first blog debug.dump nodentity.dump" next_night_case stubborn_case "late_case mv" "late_case ln" "late_case rm" ctrl_c_case bare_case hour_case)
runs=()
for i in "${!cases[@]}"; do
  (trap - EXIT; ${cases[$i]}; exit "$fails") > "$work/out.$i" 2>&1 &
  runs+=("$!")
done
for i in "${!runs[@]}"; do
  got=0
  wait "${runs[$i]}" || got=$?
  cat "$work/out.$i"
  fails=$((fails + got))
done

[ "$fails" = 0 ] || { printf '%s failed\n' "$fails"; exit 1; }
echo "all good"
