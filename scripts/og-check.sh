#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "usage: scripts/og-check.sh <base-url> <path>..." >&2
  exit 2
fi

base="${1%/}"
shift

names=(Discordbot Twitterbot Slackbot TelegramBot facebookexternalhit)
bots=(
  "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)"
  "Twitterbot/1.0"
  "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)"
  "TelegramBot (like TwitterBot)"
  "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"
)

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

for path in "$@"; do
  case "$path" in /*) ;; *) path="/$path" ;; esac
  url="$base$path"
  echo "== $url"
  image=""
  for i in "${!bots[@]}"; do
    rm -f "$tmp/page"
    meta="$(curl -sS -o "$tmp/page" -A "${bots[$i]}" -w '%{http_code} %{time_total}s' "$url" || echo "fail")"
    echo "-- ${names[$i]} $meta"
    grep -oE '<title>[^<]*</title>|<meta (property|name)="(og:[^"]*|twitter:[^"]*|theme-color)" content="[^"]*">' "$tmp/page" | sed 's/^/   /' || true
    found="$(grep -oE '<meta property="og:image" content="[^"]*"' "$tmp/page" | head -1 | sed -E 's/.*content="([^"]*)"/\1/' | sed 's/&amp;/\&/g' || true)"
    if [ -n "$found" ]; then image="$found"; fi
  done
  if [ -z "$image" ]; then
    echo "-- no og:image"
    continue
  fi
  echo "-- image $image"
  rm -f "$tmp/image" "$tmp/headers"
  curl -sS -o "$tmp/image" -D "$tmp/headers" -A "${bots[0]}" -w '   status %{http_code}, %{time_total}s, %{size_download} bytes\n' "$image" || echo "   fail"
  grep -iE '^(content-type|cache-control|etag):' "$tmp/headers" | tr -d '\r' | sed 's/^/   /' || true
done
