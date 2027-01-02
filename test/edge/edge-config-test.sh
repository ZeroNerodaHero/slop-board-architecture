#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CADDY_IMAGE="${CADDY_IMAGE:-caddy:2-alpine}"
NGINX_IMAGE="${NGINX_IMAGE:-$(grep -o 'nginx:[^[:space:]]*' "$ROOT/fleet/edge.yml" | head -n 1)}"
PYTHON_IMAGE="${PYTHON_IMAGE:-python:3.12-alpine}"
NET="edge-test-$$"
PASS=0
FAIL=0
D="$(mktemp -d)"

cleanup() {
  docker rm -f "$NET-senders" "$NET-api" "$NET-cache" "$NET-caddy" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  rm -rf "${D:?}"
}
trap cleanup EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }
isnt() { if [ "$2" != "$3" ]; then ok "$1"; else bad "$1 (got '$2')"; fi; }

mkdir -p "$D/certs" "$D/srv"
cp -R "$ROOT/frontend/public/." "$D/srv/"
printf '<!doctype html><html><head><title>nodentity</title></head></html>\n' > "$D/srv/index.html"
printf '<!doctype html><html><head>%s</head></html>\n' '[[og httpInclude (print "/api/og/head" .OriginalReq.URL.EscapedPath)]]' > "$D/srv/og-shell.html"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=nodentity.xyz" \
  -addext "subjectAltName=DNS:nodentity.xyz,DNS:*.nodentity.xyz" \
  -keyout "$D/certs/key.pem" -out "$D/certs/cert.pem" >/dev/null 2>&1
chmod 644 "$D/certs/key.pem"

echo "== the configs load"
for f in Caddyfile Caddyfile.edge; do
  if out="$(docker run --rm -v "$ROOT/frontend/$f:/etc/caddy/Caddyfile:ro" -v "$D/certs:/certs:ro" "$CADDY_IMAGE" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1)"; then
    ok "caddy validate $f"
  else
    printf '%s\n' "$out" | tail -n 5
    bad "caddy validate $f"
  fi
done
if out="$(docker run --rm -v "$ROOT/frontend/edge-cache:/etc/nginx/conf.d:ro" "$NGINX_IMAGE" nginx -t 2>&1)"; then
  ok "nginx -t frontend/edge-cache"
else
  printf '%s\n' "$out" | tail -n 5
  bad "nginx -t frontend/edge-cache"
fi

echo "== caddy, the edge cache and a fake api"
docker network create "$NET" >/dev/null
docker run -d --name "$NET-api" --network "$NET" \
  -v "$ROOT/test/edge:/t:ro" "$PYTHON_IMAGE" python -I /t/origin.py >/dev/null
NODE_IP="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$NET-api")"
docker run -d --name "$NET-cache" --network "$NET" --network-alias cache -p 127.0.0.1::8080 \
  -v "$ROOT/frontend/edge-cache:/etc/nginx/conf.d:ro" "$NGINX_IMAGE" >/dev/null
docker run -d --name "$NET-caddy" --network "$NET" --network-alias frontend -p 127.0.0.1::443 -e CORE_IP="$NODE_IP" \
  -v "$ROOT/frontend/Caddyfile.edge:/etc/caddy/Caddyfile:ro" -v "$D/certs:/certs:ro" \
  -v "$D/srv:/srv:ro" "$CADDY_IMAGE" >/dev/null

CADDY_PORT="$(docker port "$NET-caddy" 443/tcp | head -n 1 | sed 's/.*://')"
NGINX_PORT="$(docker port "$NET-cache" 8080/tcp | head -n 1 | sed 's/.*://')"
SITE="https://nodentity.xyz:$CADDY_PORT"

head_of() {
  curl -sk --max-time 20 --resolve "nodentity.xyz:$CADDY_PORT:127.0.0.1" -D - -o /dev/null "$@" | tr -d '\r'
}
field() { printf '%s\n' "$1" | grep -i "^$2:" | head -n 1 | sed 's/^[^:]*:[[:space:]]*//'; }
status() { printf '%s\n' "$1" | head -n 1 | awk '{print $2}'; }
edge() { field "$(head_of "$SITE$1" "${@:2}")" x-edge-cache; }

for _ in $(seq 1 60); do
  [ "$(status "$(head_of "$SITE/api/boards")")" = 200 ] && break
  sleep 1
done
is_eq "the chain answers" "$(status "$(head_of "$SITE/api/boards")")" 200

echo "== takedown: a taken-down picture leaves the edge within a minute"
pic_at="$(date +%s)"
is_eq "a picture is a miss first" "$(edge /api/chat-images/pic)" MISS
is_eq "then a hit" "$(edge /api/chat-images/pic)" HIT
is_eq "its thumb is its own entry" "$(edge '/api/chat-images/pic?thumb=160')" MISS
curl -sk --max-time 10 --resolve "nodentity.xyz:$CADDY_PORT:127.0.0.1" -X POST -o /dev/null "$SITE/api/_down/chat-images/pic"

echo "== signed-out lists are cached for seconds"
r="$(head_of "$SITE/api/users/alice")"
is_eq "a profile is a miss first" "$(field "$r" x-edge-cache)" MISS
is_eq "and keeps the api's cache-control" "$(field "$r" cache-control)" "public, max-age=0, s-maxage=60"
r="$(head_of "$SITE/api/users/alice")"
is_eq "then a hit" "$(field "$r" x-edge-cache)" HIT
is_eq "the api saw one request" "$(field "$r" x-origin-hits)" 1
is_eq "the board list with a new query skips its kept copy" "$(edge /api/boards >/dev/null; edge '/api/boards?fresh=1')" MISS
is_eq "another profile is a miss" "$(edge /api/users/carol)" MISS
is_eq "the feed is cached" "$(edge /api/feed; edge /api/feed | tail -n 1)" "$(printf 'MISS\nHIT')"

echo "== signed-in requests never touch the cache"
r="$(head_of "$SITE/api/users/alice" -H 'Cookie: login=abc')"
is_eq "a login cookie skips nginx" "$(field "$r" x-edge-cache)" ""
is_eq "and reaches the node's api with no api container on the edge" "$(field "$r" x-origin-cookie)" 1
is_eq "a board_poster cookie skips nginx" "$(edge /api/users/alice -H 'Cookie: board_poster=abc')" ""
is_eq "an authorization header skips nginx" "$(edge /api/users/alice -H 'Authorization: Bearer x')" ""
direct() { curl -s --max-time 20 -D - -o /dev/null -H 'Host: nodentity.xyz' "http://127.0.0.1:$NGINX_PORT$1" "${@:2}" | tr -d '\r'; }
is_eq "nginx itself bypasses a login cookie" "$(field "$(direct /api/users/alice -H 'Cookie: theme=1; login=abc')" x-edge-cache)" BYPASS
is_eq "nginx itself bypasses a board_poster cookie" "$(field "$(direct /api/users/alice -H 'Cookie: board_poster=abc')" x-edge-cache)" BYPASS
is_eq "nginx itself bypasses an authorization header" "$(field "$(direct /api/users/alice -H 'Authorization: Bearer x')" x-edge-cache)" BYPASS
r="$(direct /api/users/alice -H 'Cookie: login=abc')"
isnt "a bypassed answer is not stored" "$(field "$(direct /api/users/alice -H 'Cookie: login=abc')" x-origin-hits)" "$(field "$r" x-origin-hits)"

echo "== nothing private, cookie-setting or max-age=0 is kept"
for p in /api/private /api/cookie /api/zero; do
  edge "$p" >/dev/null
  is_eq "$p is not a hit" "$(edge "$p")" MISS
done
is_eq "a 404 is not kept" "$(edge /api/nope; edge /api/nope | tail -n 1)" "$(printf 'MISS\nMISS')"

echo "== /api is compressed"
for enc in zstd gzip; do
  is_eq "$enc" "$(field "$(head_of "$SITE/api/boards" -H "Accept-Encoding: $enc")" content-encoding)" "$enc"
done
is_eq "a picture is not" "$(field "$(head_of "$SITE/api/chat-images/pic?thumb=160" -H 'Accept-Encoding: gzip')" content-encoding)" ""

echo "== site files"
is_eq "a versioned favicon is immutable" "$(field "$(head_of "$SITE/favicon.ico?v=3")" cache-control)" "public, max-age=31536000, immutable"
is_eq "a versioned app icon is immutable" "$(field "$(head_of "$SITE/icon-192.png?v=3")" cache-control)" "public, max-age=31536000, immutable"
is_eq "a bare favicon keeps an hour" "$(field "$(head_of "$SITE/favicon.ico")" cache-control)" "public, max-age=3600"
is_eq "robots.txt keeps an hour" "$(field "$(head_of "$SITE/robots.txt?v=3")" cache-control)" "public, max-age=3600"
is_eq "a sound keeps a day" "$(field "$(head_of "$SITE/sounds/glass.mp3")" cache-control)" "public, max-age=86400"
is_eq "a pdf font keeps a day" "$(field "$(head_of "$SITE/pdfjs-fonts/FoxitSerif.pfb")" cache-control)" "public, max-age=86400"

echo "== page heads"
page() { curl -sk --max-time 20 --resolve "nodentity.xyz:$CADDY_PORT:127.0.0.1" -D "$D/page.h" -o "$D/page.b" "$SITE$1"; tr -d '\r' < "$D/page.h"; }
r="$(page /)"
is_eq "a page with its head is shared for 60 s" "$(field "$r" cache-control)" "public, max-age=0, s-maxage=60, must-revalidate"
is_eq "and carries the og tags" "$(grep -c 'og:title' "$D/page.b")" 1
was="$(field "$(page /board/linux/why-debian-is)" cache-control)"
r="$(page /board/linux/why-debian-is/44)"
is_eq "a comment's own address answers like its thread" "$(field "$r" cache-control)" "$was"
is_eq "and carries the og tags" "$(grep -c 'og:title' "$D/page.b")" 1
is_eq "its head is kept by nginx" "$(field "$(direct /api/og/head/board/linux/why-debian-is/44)" x-edge-cache)" HIT
r="$(page /login)"
is_eq "a page whose head failed is not stored" "$(field "$r" cache-control)" "no-store"
is_eq "and has the plain title" "$(grep -c '<title>nodentity</title>' "$D/page.b")" 1
r="$(page /groups/nope)"
is_eq "a group page whose head failed is not stored" "$(field "$r" cache-control)" "no-store"
r="$(page /groups/busy)"
is_eq "a group page with its head is shared" "$(field "$r" cache-control)" "public, max-age=0, s-maxage=60, must-revalidate"
curl -sk --max-time 10 --resolve "nodentity.xyz:$CADDY_PORT:127.0.0.1" -X POST -o /dev/null "$SITE/api/_busy/og/head/groups/busy"
sleep 2
is_eq "a busy api's 429 leaves the head to nginx's last copy" "$(field "$(direct /api/og/head/groups/busy)" x-edge-cache)" STALE
r="$(page /groups/busy)"
is_eq "so the page keeps its og tags" "$(grep -c 'og:title' "$D/page.b")" 1
is_eq "and stays shared" "$(field "$r" cache-control)" "public, max-age=0, s-maxage=60, must-revalidate"

echo "== the api is told who asked, on a page head as on every other route"
OUTSIDE=198.51.100.7
OUTSIDE_V6=2001:db8::7
PRIVATE=10.77.7.7
CLOUDFLARE=173.245.48.9
VISITOR=203.0.113.5
RELAYED=104.28.1.1
docker run -d --name "$NET-senders" --network "container:$NET-caddy" --cap-add NET_ADMIN "$NGINX_IMAGE" \
  sh -c "for a in $OUTSIDE/32 $PRIVATE/32 $CLOUDFLARE/32 $OUTSIDE_V6/128; do ip addr add \$a dev lo || exit 1; done; touch /tmp/ready && exec sleep 600" >/dev/null
for _ in $(seq 1 40); do
  docker exec "$NET-senders" test -f /tmp/ready 2>/dev/null && break
  sleep 0.5
done
told() {
  local at=127.0.0.1
  case "$1" in *:*) at='[::1]' ;; esac
  docker exec "$NET-senders" curl -sk --max-time 20 --interface "$1" --resolve "nodentity.xyz:443:$at" "https://nodentity.xyz$2" "${@:3}" \
    | sed -n 's/.*<meta name="sender" content="\([^"]*\)">.*/\1/p'
}
for p in /sender /groups/sender /api/og/head/sender /api/sender; do
  is_eq "$p through cloudflare: the visitor" "$(told "$CLOUDFLARE" "$p" -H "CF-Connecting-IP: $VISITOR")" "$VISITOR"
  for from in "$OUTSIDE" "$OUTSIDE_V6" "$PRIVATE"; do
    is_eq "$p asked directly from $from: the sender" "$(told "$from" "$p")" "$from"
    is_eq "$p asked directly from $from with the header: the sender" "$(told "$from" "$p" -H "CF-Connecting-IP: $VISITOR")" "$from"
  done
done
for p in /sender /groups/sender /api/og/head/sender; do
  is_eq "$p through cloudflare from one of its own addresses: that address" "$(told "$CLOUDFLARE" "$p" -H "CF-Connecting-IP: $RELAYED")" "$RELAYED"
done

echo "== takedown: a gone profile is gone after the list ttl, and stays gone"
is_eq "a profile is a miss first" "$(edge /api/users/gone)" MISS
is_eq "then a hit" "$(edge /api/users/gone)" HIT
curl -sk --max-time 10 --resolve "nodentity.xyz:$CADDY_PORT:127.0.0.1" -X POST -o /dev/null "$SITE/api/_down/users/gone"
sleep 6
is_eq "after 6 s it is a 404" "$(status "$(head_of "$SITE/api/users/gone")")" 404
is_eq "and still a 404" "$(status "$(head_of "$SITE/api/users/gone")")" 404
r="$(head_of "$SITE/api/users/carol")"
is_eq "the edge drops a profile after 5 s though the api said 60" "$(field "$r" x-edge-cache)" EXPIRED
is_eq "and asks the api again" "$(field "$r" x-origin-hits)" 2

left=$((pic_at + 62 - $(date +%s)))
[ "$left" -le 0 ] || sleep "$left"
is_eq "the taken-down picture is a 404 after a minute" "$(status "$(head_of "$SITE/api/chat-images/pic")")" 404
is_eq "and its thumb" "$(status "$(head_of "$SITE/api/chat-images/pic?thumb=160")")" 404
is_eq "and stays a 404" "$(status "$(head_of "$SITE/api/chat-images/pic")")" 404

echo "== the node goes down"
docker stop -t 1 "$NET-api" >/dev/null
r="$(head_of "$SITE/api/users/carol")"
is_eq "a signed-out list still answers" "$(status "$r")" 200
is_eq "from the edge's last copy" "$(field "$r" x-edge-cache)" STALE

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
