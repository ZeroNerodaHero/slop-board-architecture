#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CADDY_IMAGE="${CADDY_IMAGE:-caddy:2-alpine}"
CADDY_BIN="${CADDY_BIN:-}"
NAME="admin-blog-html-$$"
PASS=0
FAIL=0
D="$(cd "$(mktemp -d)" && pwd -P)"
PIDS=()

cleanup() {
  for pid in ${PIDS[@]+"${PIDS[@]}"}; do kill "$pid" 2>/dev/null || true; done
  [ -n "$CADDY_BIN" ] || docker rm -f "$NAME-admin" "$NAME-blog" "$NAME-edge" >/dev/null 2>&1 || true
  rm -rf "${D:?}"
}
trap cleanup EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }

read -r ADMIN BLOG API HTTPS PLAIN VOICE < <(python3 -I -c '
import socket
held = [socket.create_server(("127.0.0.1", 0)) for _ in range(6)]
print(*[s.getsockname()[1] for s in held])')

start() {
  if [ -n "$CADDY_BIN" ]; then
    HOME="$D" ADMIN_UPSTREAM="127.0.0.1:$ADMIN" BLOG_UPSTREAM="127.0.0.1:$BLOG" \
      "$CADDY_BIN" run --config "$D/$1.caddy" --adapter caddyfile >"$D/$1.log" 2>&1 &
    PIDS+=("$!")
  else
    docker run -d --name "$NAME-$1" --network host -v "$D:$D:ro" \
      -e ADMIN_UPSTREAM="127.0.0.1:$ADMIN" -e BLOG_UPSTREAM="127.0.0.1:$BLOG" \
      "$CADDY_IMAGE" caddy run --config "$D/$1.caddy" --adapter caddyfile >/dev/null
  fi
}

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=nodentity.xyz" \
  -addext "subjectAltName=DNS:*.nodentity.xyz" \
  -keyout "$D/key.pem" -out "$D/cert.pem" >/dev/null 2>&1
chmod 755 "$D"
chmod 644 "$D/key.pem"

for app in admin blog; do
  mkdir -p "$D/$app/assets"
  cp -R "$ROOT/$app/web/public/." "$D/$app/"
  cp "$ROOT/$app/web/index.html" "$D/$app/index.html"
  seq 1 500 > "$D/$app/assets/index-test.js"
  port="$ADMIN"
  [ "$app" = admin ] || port="$BLOG"
  sed -e "s#^:8080 {#:$port {#" -e "s#root \* /srv#root * $D/$app#" -e "s#$app-api:4[78]00#127.0.0.1:$API#" \
    "$ROOT/$app/web/Caddyfile" > "$D/$app.caddy"
done
sed -e "s#:443 {#:$HTTPS {#" -e "s#^\(https://.*nodentity\.xyz\) {#\1:$HTTPS {#" \
  -e "s#^http:// {#http://:$PLAIN {#" -e "s#:8081 {#:$VOICE {#" -e "s#/certs/#$D/#g" -e "s#10\.66\.7\.2#127.0.0.1#g" \
  "$ROOT/frontend/Caddyfile.edge" > "$D/edge.caddy"
cat >> "$D/edge.caddy" <<STUB

http://:$API {
	header Cache-Control "private, no-store"
	header Content-Type "application/json"
	respond "{}"
}
STUB

start admin
start blog
start edge

ask() {
  local host="$1.nodentity.xyz"
  curl -sk --max-time 10 --resolve "$host:$HTTPS:127.0.0.1" -D "$D/head" -o "$D/body" "https://$host:$HTTPS$2" "${@:3}" || true
}
field() { tr -d '\r' < "$D/head" | grep -i "^$1:" | head -n 1 | sed 's/^[^:]*:[[:space:]]*//' || true; }
status() { head -n 1 "$D/head" | awk '{print $2}'; }

for app in admin blog; do
  for _ in $(seq 1 60); do
    ask "$app" /
    [ "$(status)" = 200 ] && break
    sleep 0.5
  done
done

check() {
  local app="$1" want="$2" path tag
  echo "== $app, asked the way Cloudflare asks"
  for path in / /some-page; do
    ask "$app" "$path" -H 'Accept-Encoding: br, gzip'
    is_eq "$app $path answers" "$(status)" 200
    is_eq "$app $path tells Cloudflare to add nothing" "$(field cache-control)" "$want"
    is_eq "$app $path is still compressed" "$(field content-encoding)" gzip
    if gzip -dc < "$D/body" 2>/dev/null | cmp -s - "$D/$app/index.html"; then ok "$app $path is the page itself"; else bad "$app $path is the page itself"; fi
    tag="$(field etag)"
    ask "$app" "$path" -H 'Accept-Encoding: br, gzip' -H "If-None-Match: $tag"
    is_eq "$app $path unchanged is a 304" "$(status)" 304
    is_eq "$app $path keeps no-transform on the 304" "$(field cache-control)" "$want"
    ask "$app" "$path"
    if [ -z "$(field content-encoding)" ] && cmp -s "$D/body" "$D/$app/index.html"; then ok "$app $path is plain when asked plain"; else bad "$app $path is plain when asked plain"; fi
  done
  case "$(field content-security-policy)" in
    '') bad "$app has a policy" ;;
    *cloudflareinsights*) bad "$app policy stays strict" ;;
    *) ok "$app policy stays strict" ;;
  esac
  ask "$app" /assets/index-test.js -H 'Accept-Encoding: br, gzip'
  is_eq "$app assets keep their year" "$(field cache-control)" 'public, max-age=31536000, immutable'
  is_eq "$app assets are compressed" "$(field content-encoding)" gzip
  ask "$app" /api/anything
  is_eq "$app api answers keep their own header" "$(field cache-control)" 'private, no-store'
}

check admin 'private, no-store, no-transform'
check blog 'public, max-age=0, s-maxage=60, no-transform'

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
