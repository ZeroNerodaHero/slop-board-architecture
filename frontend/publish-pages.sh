#!/bin/sh
set -e
srv="${PAGES_SRV:-/srv}"
dist="${PAGES_DIST:-/dist}"
keep_releases="${PAGES_KEEP_RELEASES:-20}"
releases="$srv/.releases"
cd "$srv"
tmp="$(mktemp -d "$srv/.publish-XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
if [ ! -d "$releases" ]; then
  mkdir -p "$releases"
  if [ -d assets ]; then
    find assets -type f > "$releases/0-previous"
  fi
fi
cp -a "$dist"/. "$tmp"/
build="$(sed -n 's/.*"build":"\([^"]*\)".*/\1/p' "$dist/version.json" 2>/dev/null | tr -c 'A-Za-z0-9._\n-' '_')"
if [ -n "$build" ] && printf '%s' "${BUILD_VERSION:-}" | grep -Eqx 'v[1-9][0-9]{0,6}'; then
  printf '{"build":"%s","version":"%s"}\n' "$build" "$BUILD_VERSION" > "$tmp/version.json"
fi
files="$(cd "$tmp" && find . -type f -path './assets/*' && find . -type f ! -path './assets/*' ! -path ./index.html)"
printf '%s\n' "$files" | {
  dir=
  set --
  while read -r f; do
    [ -n "$f" ] || continue
    if [ "${f%/*}" != "$dir" ] || [ $# -ge 200 ]; then
      [ $# -eq 0 ] || mv -f "$@" "$dir/"
      set --
      dir="${f%/*}"
      mkdir -p "$dir"
    fi
    if [ -d "$f" ]; then
      mv -f "$tmp/$f" "$f"
    else
      set -- "$@" "$tmp/$f"
    fi
  done
  [ $# -eq 0 ] || mv -f "$@" "$dir/"
}
mv -f "$tmp/index.html" index.html
last="$(ls "$releases" | sed -n 's/^\([0-9][0-9]*\)-.*/\1/p' | sort -n | tail -1)"
seq=$(( ${last:-0} + 1 ))
(cd "$dist" && find assets -type f) > "$tmp/current"
cp "$tmp/current" "$releases/$seq-${build:-release}"
ls "$releases" | sort -t- -k1,1nr | awk -v keep="$keep_releases" 'NR > keep' | while read -r r; do
  rm -f "$releases/$r"
done
cat "$tmp/current" "$releases"/* | sort -u > "$tmp/keep"
blank="$(printf ' \t')"
find . -path "./${tmp##*/}" -prune -o -path ./.releases -prune -o -type f -print | sed 's#^\./##' | awk '
  FILENAME == ARGV[1] { if (index($0, "assets/") == 1) { keep[$0]; listed = 1 } next }
  index($0, "assets/") != 1 || (listed && !($0 in keep))
' "$tmp/keep" - | while IFS= read -r f; do
  case "$f" in
    [$blank]* | *[$blank] | -?*) ;;
    assets/*) printf '%s\0' "$f" ;;
    *) [ -e "$dist/$f" ] || printf '%s\0' "$f" ;;
  esac
done | xargs -0 rm -f
echo "pages published: $(find "$srv/assets" -type f | wc -l) assets, last $(ls "$releases" | wc -l) releases kept"
