KEPT_FILE=".kept-$PROJECT"

running_images() {
  local ids id line name
  ids="$("${DOCKER[@]}" ps -q --filter "label=com.docker.compose.project=$PROJECT" </dev/null)" || return 1
  for id in $ids; do
    line="$("${DOCKER[@]}" inspect -f '{{.Config.Image}} {{.Image}}' "$id" </dev/null)" || return 1
    name="${line% *}"
    case "$name" in nodentity-*) printf '%s %s\n' "${name%:*}" "${line##* }" ;; esac
  done | sort
}

read_kept() {
  kept="" own="" own_images=""
  { read -r kept own own_images < "$KEPT_FILE"; } 2>/dev/null || true
}

write_kept() {
  local images
  images="$(printf '%s' "$3" | tr ' \n' '=,')"
  { rm -f "$KEPT_FILE.tmp" && printf '%s %s %s\n' "${1:--}" "${2:--}" "${images:--}" > "$KEPT_FILE.tmp" && mv -f "$KEPT_FILE.tmp" "$KEPT_FILE"; } 2>/dev/null && return 0
  rm -f "$KEPT_FILE" 2>/dev/null || true
  say "could not write $KEPT_FILE, going on without it"
}

head_version() {
  local tags
  tags="$(git tag --points-at HEAD 2>/dev/null)" || { printf 'unknown'; return 0; }
  printf '%s\n' "$tags" | grep -E '^v[1-9][0-9]{0,6}$' | sort -V | tail -n1 || true
}

note_up() {
  local v="$1" ref id now="" kept own own_images
  shift
  for ref in "$@"; do
    id="$("${DOCKER[@]}" images -q --no-trunc "$ref" </dev/null)" || id=""
    now="$now${now:+$'\n'}${ref%:*} $id"
  done
  read_kept
  trap '[ "$?" = 0 ] || forget_up' EXIT
  trap 'exit 143' TERM
  trap 'exit 130' INT
  trap 'exit 129' HUP
  write_kept "${kept%\?}" "${v:-$own}" "$now"
}

up_done() { trap - EXIT TERM INT HUP; }

forget_up() {
  local kept own own_images
  read_kept
  write_kept "$kept" "" ""
}

keep_images() {
  local v="$1" now repo id have changed=0 kept own own_images
  [[ "$v" =~ ^v[1-9][0-9]{0,6}$ ]] || die "usage: keep v<n>   (the live version these images belong to)"
  now="$(running_images)" || die "docker did not say what $PROJECT runs, nothing kept"
  read_kept
  while read -r repo id; do
    [ -n "$repo" ] || continue
    have="$("${DOCKER[@]}" images -q --no-trunc "$repo:rollback-$v" </dev/null)" || die "docker did not say which images are kept, nothing changed"
    [ -z "$have" ] || [ "$have" = "$id" ] || changed=1
  done <<< "$now"
  if [ "$own" != "$v" ] || [ "$own_images" != "$(printf '%s' "$now" | tr ' \n' '=,')" ]; then
    if [ "$kept" = "$v" ] || [ "$changed" = 1 ]; then
      say "an earlier run from $v came first, so what $PROJECT runs now is not kept as $v"
      write_kept "$v" "" ""
      return 0
    fi
  fi
  [ -n "$now" ] || say "no $PROJECT containers running, nothing kept"
  while read -r repo id; do
    [ -n "$repo" ] || continue
    "${DOCKER[@]}" tag "$id" "$repo:rollback-$v" </dev/null
    say "kept $repo:rollback-$v"
  done <<< "$now"
  write_kept "$v?" "" ""
}

has_rollback() {
  local v="$1" image
  shift
  [[ "$v" =~ ^v[1-9][0-9]{0,6}$ ]] || die "usage: rollback v<n>"
  for image in "$@"; do
    "${DOCKER[@]}" image inspect "$image:rollback-$v" >/dev/null 2>&1 || die "no $image:rollback-$v kept, nothing changed"
  done
}
