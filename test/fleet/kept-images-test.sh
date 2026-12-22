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

mkdir -p "$D/bin"
cat > "$D/bin/docker" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
S="${FAKE_STATE:?}"
printf '%s\n' "$*" >> "$FAKE_LOG"
last="${*: -1}"
file() { printf '%s' "$1" | tr '/:' '__'; }
image_of() { cat "$S/tags/$(file "$1")"; }
case "$1" in
  info) exit 0 ;;
  exec) cat > /dev/null; exit 0 ;;
  ps)
    [ ! -e "$S/ps-fails" ] || { echo "cannot connect to the docker daemon" >&2; exit 1; }
    case " $* " in *" -q "*) ls "$S/run" | sed "s/^/id-/" ;; esac
    exit 0 ;;
  images)
    [ ! -e "$S/images-fails" ] || { echo "cannot connect to the docker daemon" >&2; exit 1; }
    f="$S/tags/$(file "$last")"
    [ ! -e "$f" ] || cat "$f"
    exit 0 ;;
  image) [ -e "$S/tags/$(file "$last")" ]; exit ;;
  inspect)
    read -r name image < "$S/run/${last#id-}"
    out="$3"
    out="${out//'{{.Config.Image}}'/$name}"
    printf '%s\n' "${out//'{{.Image}}'/$image}"
    exit 0 ;;
  tag)
    if [ -e "$S/tag-stops-at" ] && [ "$(cat "$S/tag-stops-at")" = "${3%%:*}" ]; then exit 137; fi
    printf '%s\n' "$2" > "$S/tags/$(file "$3")"
    exit 0 ;;
  compose) ;;
  *) echo "fake docker does not know: $*" >&2; exit 64 ;;
esac
side="$3"
case "$side" in
  blog) tag="${BLOG_TAG:-latest}" ;;
  admin) tag="${ADMIN_TAG:-latest}" ;;
esac
build() {
  [ ! -e "$S/build-fails" ] || exit 1
  for part in api web; do printf 'sha256:%s-%s\n' "$part" "$(cat "$S/code")" > "$S/tags/$(file "nodentity-$side-$part:$tag")"; done
}
case " $* " in *" build "*|*" --build "*) build ;; esac
case " $* " in
  *" ps "*) [ ! -e "$S/list-fails" ] || exit 1 ;;
  *" logs "*) echo "boards: fake" ;;
  *" up "*)
    for part in api web; do
      name="nodentity-$side-$part:$tag"
      printf '%s %s\n' "$name" "$(image_of "$name")" > "$S/run/$side-$part"
      [ ! -e "$S/up-stops-after-$part" ] || exit 1
      [ ! -e "$S/cut-after-$part" ] || kill -9 "$PPID"
    done ;;
esac
exit 0
SH
cat > "$D/bin/curl" <<'SH'
#!/usr/bin/env bash
[ ! -e "$FAKE_STATE/stopped-while-waiting" ] || kill -TERM "$PPID"
[ ! -e "$FAKE_STATE/unhealthy" ]
SH
printf '#!/usr/bin/env bash\nexit 0\n' > "$D/bin/sleep"
chmod +x "$D"/bin/*

gitq() { git -C "$R" -c user.email=t@example.com -c user.name=t "$@"; }
fresh() {
  SIDE="$1"
  R="$D/$SIDE-$((N = ${N:-0} + 1))"
  S="$R-state"
  LOG="$R-log"
  mkdir -p "$R/scripts" "$R/$SIDE" "$S/tags" "$S/run"
  cp "$ROOT/scripts/deploy.sh" "$ROOT/scripts/$SIDE.sh" "$R/scripts/"
  [ ! -e "$ROOT/scripts/kept-images.sh" ] || cp "$ROOT/scripts/kept-images.sh" "$R/scripts/"
  cp "$ROOT/$SIDE/docker-compose.yml" "$R/$SIDE/"
  cp "$ROOT/.gitignore" "$R/"
  local up secret
  up="$(printf '%s' "$SIDE" | tr a-z A-Z)"
  secret="$(printf 'a%.0s' {1..32})"
  printf '%s\n' "${up}_BIND=127.0.0.1" "BLOG_DB_PASSWORD=$secret" "BLOG_ADMIN_TOKEN=$secret" "ADMIN_DB_PASSWORD=$secret" "ADMIN_RW_DB_PASSWORD=$secret" "ADMIN_VOICE_ADDR=127.0.0.1:1" > "$R/.env"
  : > "$LOG"
  gitq init -q
  gitq add -A
  gitq commit -q -m start
  for v in v808 v809 v810 v811 v812; do
    gitq commit -q --allow-empty -m "$v"
    gitq tag "$v"
  done
}
side() {
  out="$(cd "$R" && env -u BLOG_BIND -u BLOG_TAG -u BLOG_PORT -u ADMIN_BIND -u ADMIN_TAG -u ADMIN_PORT -u ENV_FILE DEPLOY_LOCK_HELD=1 PATH="$D/bin:$PATH" FAKE_STATE="$S" FAKE_LOG="$LOG" ./scripts/deploy.sh "$SIDE" "$@" 2>&1 </dev/null)"
  code=$?
  return "$code"
}
at() { gitq checkout -q --detach "$1"; printf '%s\n' "${2:-$1}" > "$S/code"; }
deploy_at() { at "$@"; side deploy; }
promote() { at "$2" "${3:-$2}"; side keep "$1" && side deploy; }
runs() { awk '{print $2}' "$S"/run/* 2>/dev/null | xargs; }
kept() { cat "$S/tags/nodentity-$SIDE-api_rollback-$1" "$S/tags/nodentity-$SIDE-web_rollback-$1" 2>/dev/null | xargs; }
of() { printf 'sha256:api-%s sha256:web-%s' "$1" "$1"; }

[ "$#" -gt 0 ] || set -- blog admin
for name in "$@"; do
  echo "== $name: the same promote twice, then back"
  fresh "$name"
  deploy_at v809
  promote v809 v810
  is_eq "the first run keeps v809" "$(kept v809)" "$(of v809)"
  promote v809 v810
  is_eq "the second run passes" "$code" 0
  is_eq "and leaves v809's images alone" "$(kept v809)" "$(of v809)"
  side rollback v809
  is_eq "the rollback passes" "$code" 0
  is_eq "and v809 runs again" "$(runs)" "$(of v809)"

  echo "== $name: a third version from the same live one"
  promote v809 v811
  promote v809 v812
  side rollback v809
  is_eq "v809 runs again" "$(runs)" "$(of v809)"

  echo "== $name: runs that stop halfway"
  fresh "$name"
  deploy_at v809
  touch "$S/build-fails"
  promote v809 v810
  is_eq "a failed build fails the run" "$code" 1
  rm "$S/build-fails"
  touch "$S/up-stops-after-api"
  promote v809 v810
  is_eq "half of it is up" "$(runs)" "sha256:api-v810 sha256:web-v809"
  rm "$S/up-stops-after-api"
  promote v809 v810
  side rollback v809
  is_eq "v809 runs again" "$(runs)" "$(of v809)"

  fresh "$name"
  deploy_at v809
  printf 'nodentity-%s-web' "$name" > "$S/tag-stops-at"
  promote v809 v810
  is_eq "a keep cut after one image fails and deploys nothing" "$code $(runs)" "137 $(of v809)"
  rm "$S/tag-stops-at"
  promote v809 v810
  is_eq "the next one completes the set" "$(kept v809)" "$(of v809)"

  echo "== $name: nothing or half of it ran at the first keep"
  fresh "$name"
  promote v809 v810
  is_eq "the first run goes on with nothing to keep" "$code" 0
  promote v809 v810
  is_eq "the second run goes on" "$code" 0
  is_eq "the new images are not kept as v809" "$(kept v809)" ""
  side rollback v809
  is_eq "the rollback fails" "$code" 1
  has "and says why" "$out" "kept, nothing changed"
  is_eq "and changes nothing" "$(runs)" "$(of v810)"
  fresh "$name"
  deploy_at v809
  rm "$S/run/$name-web"
  promote v809 v810
  promote v809 v810
  is_eq "only the old half is kept" "$(kept v809)" "sha256:api-v809"
  side rollback v809
  is_eq "so the rollback fails" "$code" 1

  echo "== $name: a step that failed goes again with a later version"
  fresh "$name"
  deploy_at v809
  touch "$S/build-fails"
  promote v809 v810
  rm "$S/build-fails"
  promote v810 v811
  is_eq "v810 is kept as what ran then" "$(kept v810)" "$(of v809)"
  promote v810 v811
  side rollback v810
  is_eq "and comes back" "$(runs)" "$(of v809)"

  echo "== $name: the live version sent again, once its step had failed"
  fresh "$name"
  deploy_at v809
  touch "$S/build-fails"
  promote v809 v810
  rm "$S/build-fails"
  promote v810 v810
  is_eq "v810's own code runs" "$(runs)" "$(of v810)"
  promote v810 v811
  promote v810 v811
  side rollback v810
  is_eq "going back to v810 brings v810, not the code before it" "$(runs)" "$(of v810)"

  fresh "$name"
  deploy_at v809
  touch "$S/build-fails"
  promote v809 v810
  rm "$S/build-fails"
  touch "$S/cut-after-web"
  promote v810 v810
  is_eq "a run killed right after the start is on v810" "$code $(runs)" "137 $(of v810)"
  rm "$S/cut-after-web"
  promote v810 v811
  side rollback v810
  is_eq "and v810 comes back" "$(runs)" "$(of v810)"

  fresh "$name"
  deploy_at v809
  touch "$S/build-fails"
  promote v809 v810
  rm "$S/build-fails"
  if [ "$name" = admin ]; then
    touch "$S/unhealthy" "$S/stopped-while-waiting"
    promote v810 v810
    is_eq "a run stopped while it waits fails" "$code" 143
    rm "$S/stopped-while-waiting"
    promote v810 v810
    is_eq "sent again, it does not keep the sick images" "$(kept v810)" "$(of v809)"
  fi
  if [ "$name" = admin ]; then touch "$S/unhealthy"; else touch "$S/up-stops-after-web"; fi
  promote v810 v810
  is_eq "a run whose new images do not work fails" "$code" 1
  promote v810 v810
  is_eq "sent again, it does not keep them over the working ones" "$(kept v810)" "$(of v809)"

  fresh "$name"
  deploy_at v809
  touch "$S/build-fails"
  promote v809 v810
  rm "$S/build-fails"
  touch "$S/list-fails"
  promote v810 v810
  rm "$S/list-fails"
  promote v810 v811
  side rollback v810
  is_eq "a deploy that worked counts, whatever comes after it" "$(runs)" "$(of v810)"

  echo "== $name: the old images come back up after a build that failed"
  for down in web "api web"; do
    fresh "$name"
    deploy_at v809
    mkdir "$S/down"
    for part in $down; do mv "$S/run/$name-$part" "$S/down/"; done
    touch "$S/build-fails"
    promote v809 v810
    mv "$S/down"/* "$S/run/"
    rm "$S/build-fails"
    promote v809 v810
    is_eq "$down was down, v809 is kept whole" "$(kept v809)" "$(of v809)"
    side rollback v809
    is_eq "and v809 runs again" "$(runs)" "$(of v809)"
  done

  echo "== $name: a build of a commit with no version"
  fresh "$name"
  deploy_at v809
  promote v809 v810
  side rollback v809
  gitq checkout -q --detach v810
  gitq commit -q --allow-empty -m untagged
  untagged="$(gitq rev-parse HEAD)"
  promote v809 "$untagged" new
  promote v809 "$untagged" new
  is_eq "sent twice, v809 stays kept" "$(kept v809)" "$(of v809)"
  mv "$R/.git" "$R/.gone"
  printf 'nogit\n' > "$S/code"
  side deploy
  is_eq "a folder without git still deploys" "$code $(runs)" "0 $(of nogit)"
  mv "$R/.gone" "$R/.git"

  echo "== $name: a hand fix after a rollback"
  fresh "$name"
  deploy_at v809
  promote v809 v810
  side rollback v809
  deploy_at v809 fixed
  promote v809 v811
  promote v809 v811
  side rollback v809
  is_eq "the rollback brings the fixed images" "$(runs)" "$(of fixed)"

  echo "== $name: a version from before this change in between"
  fresh "$name"
  deploy_at v809
  promote v809 v810
  side rollback v809
  for part in api web; do
    printf 'nodentity-%s-%s:latest sha256:%s-v808\n' "$name" "$part" "$part" > "$S/run/$name-$part"
  done
  promote v809 v811
  is_eq "what its script put up is not kept as v809" "$(kept v809)" "$(of v809)"
  rm -f "$R/.kept-$name"
  promote v809 v812
  is_eq "nor when the record is gone" "$(kept v809)" "$(of v809)"

  echo "== $name: docker or the disk in the way"
  fresh "$name"
  deploy_at v809
  touch "$S/ps-fails"
  at v810
  side keep v809
  is_eq "a keep that cannot see what runs fails" "$code" 1
  rm "$S/ps-fails"
  promote v809 v810
  touch "$S/images-fails"
  side keep v809
  is_eq "and so does one that cannot see what is kept" "$code" 1
  rm "$S/images-fails"
  is_eq "v809 stays kept" "$(kept v809)" "$(of v809)"
  side rollback v809
  rm -f "$R/.kept-$name"
  mkdir "$R/.kept-$name"
  touch "$R/.kept-$name/x"
  promote v809 v810
  is_eq "a record that cannot be written does not stop a deploy" "$code $(runs)" "0 $(of v810)"
  promote v809 v810
  is_eq "nor lose v809" "$(kept v809)" "$(of v809)"

  echo "== $name: a deploy that never answers"
  fresh "$name"
  deploy_at v809
  touch "$S/unhealthy"
  promote v809 v810
  rm "$S/unhealthy"
  promote v809 v810
  side rollback v809
  is_eq "v809 runs again" "$(runs)" "$(of v809)"
  is_eq "no image was removed" "$(grep -cE '^(rmi|image (rm|prune)|system|builder)( |$)' "$LOG")" 0
  is_eq "the checkout stays clean" "$(gitq status --porcelain)" ""
done

printf '\n%s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
