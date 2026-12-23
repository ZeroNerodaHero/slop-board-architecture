#!/usr/bin/env bash
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASS=0
FAIL=0
D="$(mktemp -d)"
trap 'rm -rf "${D:?}"' EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }
has() { if printf '%s' "$2" | grep -qF -- "$3"; then ok "$1"; else bad "$1 (no '$3')"; fi; }
lacks() { if printf '%s' "$2" | grep -qF -- "$3"; then bad "$1 (found '$3')"; else ok "$1"; fi; }

mkdir -p "$D/bin" "$D/repo/scripts" "$D/repo/blog"
cp "$ROOT/scripts/blog.sh" "$ROOT/scripts/kept-images.sh" "$D/repo/scripts/"
cp "$ROOT/blog/docker-compose.yml" "$D/repo/blog/"

cat > "$D/bin/docker" <<'SH'
#!/usr/bin/env bash
printf 'docker %s tag=%s\n' "$*" "${BLOG_TAG:-}" >> "$FAKE_LOG"
case " $* " in
  *" psql "*) cat >/dev/null ;;
  *" compose "*" up "*) [ -z "${FAKE_UP_FAILS:-}" ] || exit 1 ;;
  *" compose "*" logs "*) echo "blog-api panicked at start"; [ -z "${FAKE_LOGS_FAIL:-}" ] || exit 1 ;;
  *" compose "*" ps "*) echo "blog-api listed" ;;
esac
exit 0
SH
cat > "$D/bin/curl" <<'SH'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >> "$FAKE_LOG"
asked="$(grep -c '^curl ' "$FAKE_LOG")"
if [ "$asked" -lt "${FAKE_ANSWERS_AT:-1}" ]; then
  case " $* " in *" -f"*) exit 22 ;; *) echo "502 from the web server"; exit 0 ;; esac
fi
case " $* " in
  *" http://127.0.0.1:${FAKE_PORT:-4701}/api/posts "*) printf '[]' ;;
  *" http://127.0.0.1:${FAKE_PORT:-4701}/api/health "*) [ "$asked" -ge "${FAKE_STORAGE_AT:-1}" ] || exit 22; printf 'ok' ;;
  *) exit 7 ;;
esac
SH
printf '#!/usr/bin/env bash\nprintf "sleep %%s\\n" "$*" >> "$FAKE_LOG"\n' > "$D/bin/sleep"
chmod +x "$D"/bin/*

env_file() {
  {
    printf 'BLOG_BIND=127.0.0.1\n'
    printf 'BLOG_DB_PASSWORD=%s\nBLOG_ADMIN_TOKEN=%s\n' "$(printf 'a%.0s' {1..32})" "$(printf 'b%.0s' {1..32})"
    [ "$#" -eq 0 ] || printf '%s\n' "$@"
  } > "$D/repo/.env"
}

run() {
  : > "$D/log"
  code=0
  out="$(cd "$D/repo" && env -u BLOG_BIND -u BLOG_PORT -u BLOG_TAG -u ENV_FILE PATH="$D/bin:$PATH" FAKE_LOG="$D/log" "$@" 2>&1 </dev/null)" || code=$?
  log="$(cat "$D/log")"
  asked="$(grep -c '^curl ' "$D/log")"
}

nothing_undone() {
  is_eq "$1: containers are started once" "$(grep -c ' up -d' "$D/log")" 1
  is_eq "$1: nothing is stopped, restarted or removed" "$(grep -cE ' (stop|restart|rm|rmi|down|kill|prune|tag)( |$)' "$D/log")" 0
}

env_file
for step in deploy "rollback v900"; do
  echo "== $step, a blog that crashes on start"
  run env FAKE_ANSWERS_AT=999 ./scripts/blog.sh $step
  is_eq "it fails" "$code" 1
  is_eq "it asked 60 times" "$asked" 60
  has "it says the blog is not up" "$out" "blog did not come up on http://127.0.0.1:4701"
  has "it shows the blog's log" "$out" "blog-api panicked at start"
  has "it shows which container is down" "$out" "blog-api listed"
  lacks "the web server's request lines stay out" "$(grep ' logs ' "$D/log")" "blog-web"
  is_eq "it pauses 2 seconds after each try" "$(grep -c '^sleep 2$' "$D/log")" 60
  nothing_undone "$step"
  run env FAKE_ANSWERS_AT=999 FAKE_LOGS_FAIL=1 ./scripts/blog.sh $step
  has "it says so also when docker has no log" "$out" "blog did not come up"

  echo "== $step, a blog with no posts"
  run ./scripts/blog.sh $step
  is_eq "it passes" "$code" 0
  is_eq "it asks once for the posts, then once for the health" "$(sed -nE 's/^curl .*(\/api\/[a-z]+).*/\1/p' "$D/log" | xargs)" "/api/posts /api/health"
  is_eq "every try has a time limit" "$(grep -c '^curl .*-m 3 ' "$D/log")" 2
  is_eq "it asks only after the containers are started" "$(sed -nE 's/.*( up -d|^curl).*/\1/p' "$D/log" | xargs)" "up -d curl curl"
  nothing_undone "$step"

  echo "== $step, a blog that needs a while"
  run env FAKE_ANSWERS_AT=5 ./scripts/blog.sh $step
  is_eq "it passes" "$code" 0
  is_eq "it asked until the answers came" "$asked" 6

  echo "== $step, a blog that serves posts without storage"
  run env FAKE_STORAGE_AT=999 ./scripts/blog.sh $step
  is_eq "it fails" "$code" 1
  is_eq "it tried 60 times" "$(grep -c '^sleep 2$' "$D/log")" 60
  has "it says what is wrong" "$out" "blog serves its posts on http://127.0.0.1:4701, but its health is not ok"
  has "it shows the blog's log" "$out" "blog-api panicked at start"
  nothing_undone "$step"

  echo "== $step, storage that comes back during the wait"
  run env FAKE_STORAGE_AT=7 ./scripts/blog.sh $step
  is_eq "it passes" "$code" 0

  echo "== $step, docker cannot start it"
  run env FAKE_UP_FAILS=1 ./scripts/blog.sh $step
  is_eq "it fails" "$code" 1
  is_eq "it does not wait" "$asked" 0
done
has "a rollback starts the kept images" "$log" "up -d --no-build tag=rollback-v900"

echo "== the port from the settings file"
for line in 'BLOG_PORT=4999' 'BLOG_PORT="4999"' 'BLOG_PORT=4999 # blog' ' BLOG_PORT = 4999' 'export BLOG_PORT=4999' $'BLOG_PORT=4999\r'; do
  env_file "$line"
  run env FAKE_PORT=4999 ./scripts/blog.sh deploy
  is_eq "$(printf '%q' "$line")" "$code" 0
done
run env FAKE_PORT=5001 BLOG_PORT=5001 ./scripts/blog.sh deploy
is_eq "the shell wins over the file, as in compose" "$code" 0
env_file 'BLOG_PORT='
run ./scripts/blog.sh deploy
is_eq "an empty one is the default" "$code" 0

echo "== the other commands do not wait"
env_file
for step in status logs "keep v900"; do
  run env FAKE_ANSWERS_AT=999 ./scripts/blog.sh $step
  is_eq "$step passes" "$code" 0
  is_eq "$step asks nothing" "$asked" 0
done

printf '\n%s ok, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
