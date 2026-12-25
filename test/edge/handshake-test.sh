#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CADDY_IMAGE="${CADDY_IMAGE:-caddy:2-alpine}"
PYTHON_IMAGE="${PYTHON_IMAGE:-python:3.12-alpine}"
P="handshake-test-$$"
UPDATES=30
AWAY_MS=5
PASS=0
FAIL=0
D="$(mktemp -d)"
export CORE_IP=127.0.0.1 HUB_WG_IP=127.0.0.1 PUBLIC_IP=127.0.0.1

dc() {
  docker compose -p "$P" --env-file "$D/env" -f "$ROOT/docker-compose.yml" -f "$ROOT/fleet/hub.yml" \
    -f "$ROOT/fleet/edge.yml" -f "$D/test.yml" "$@"
}
cleanup() {
  dc rm -sf frontend >/dev/null 2>&1 || true
  docker network rm "${P}_default" "${P}_stats" >/dev/null 2>&1 || true
  docker volume ls -q --filter "label=com.docker.compose.project=$P" | xargs -r docker volume rm >/dev/null 2>&1 || true
  rm -rf "${D:?}"
}
trap cleanup EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
note() { printf '  --   %s\n' "$1"; }

settings() {
  printf 'services:\n  frontend:\n    image: %s\n    container_name: %s\n    ports: !override\n      - "127.0.0.1::443"\n    environment:\n      CORE_IP: 127.0.0.1\n' "$CADDY_IMAGE" "$P" > "$D/test.yml"
  [ -z "${1:-}" ] || printf '    sysctls:\n      net.ipv4.tcp_migrate_req: "%s"\n' "$1" >> "$D/test.yml"
}

start() {
  settings "${1:-}"
  dc up -d --no-deps --force-recreate frontend > "$D/up" 2>&1 || { cat "$D/up" >&2; exit 1; }
  PORT="$(docker port "$P" 443/tcp | head -n 1 | sed 's/.*://')"
  for _ in $(seq 1 100); do
    [ "$(curl -sk --max-time 1 -o /dev/null -w '%{http_code}' "https://127.0.0.1:$PORT/version.json")" = 200 ] && return 0
    sleep 0.2
  done
  docker logs --tail 5 "$P" >&2
  echo "caddy did not answer" >&2
  exit 1
}

handshakes() {
  timeout 60 python3 -I "$ROOT/test/edge/handshakes.py" during 127.0.0.1 "$PORT" "$AWAY_MS" \
    docker run --rm -v "${P}_caddy-admin:/admin" -v "$ROOT/test/edge:/t:ro" "$PYTHON_IMAGE" \
    python -I /t/handshakes.py updates /admin/admin.sock "$UPDATES" 0.2 > "$D/seen"
}
count() { python3 -I -c 'import json, sys; seen = json.load(open(sys.argv[1])); print(sum(n for what, n in seen.items() if what.startswith(tuple(sys.argv[2:]))))' "$D/seen" "$@"; }
requests() {
  for http in http/1.1 h2; do
    note "$http, $AWAY_MS ms away: lost $(count "$http lost") of $(count "$http lost" "$http ok") requests on used connections, $(count "$http first lost") of $(count "$http first") first requests on new ones"
  done
}

touch "$D/env"
docker pull -q "$PYTHON_IMAGE" >/dev/null
settings
dc up --no-start --no-deps frontend > "$D/up" 2>&1 || { cat "$D/up" >&2; exit 1; }
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=nodentity.xyz" -keyout "$D/key.pem" -out "$D/cert.pem" >/dev/null 2>&1
docker run --rm -v "$D:/from:ro" -v "${P}_certs-data:/certs" -v "${P}_pages-data:/srv" "$CADDY_IMAGE" \
  sh -c 'cp /from/*.pem /certs/ && chmod 644 /certs/*.pem && echo "{}" > /srv/version.json'

echo "== $UPDATES settings updates while clients open connections and use the ones they have"
start 0
handshakes
lost="$(count "new lost" "reopen lost")"
if [ "$lost" -gt 0 ]; then ok "with the kernel's default some connections do not open ($lost lost, $(count "new ok" "reopen ok") opened)"; else bad "every connection opened with the kernel's default, so this test shows nothing"; fi
requests

start
handshakes
lost="$(count "new lost" "reopen lost")"
if [ "$lost" = 0 ] && [ "$(count "new ok")" -gt 1000 ]; then ok "with fleet/edge.yml as it is every connection opens ($(count "new ok" "reopen ok") opened)"; else bad "with fleet/edge.yml as it is every connection opens ($(cat "$D/seen"))"; fi
requests
lost="$(count "h2 lost" "h2 first lost")"
if [ "$lost" = "$(count "h2 lost refused" "h2 first lost refused")" ] && [ "$(count "h2 ok")" -gt 500 ]; then ok "caddy tells an HTTP/2 client about every request it did not take ($lost)"; else bad "caddy tells an HTTP/2 client about every request it did not take ($(cat "$D/seen"))"; fi

printf '\n%s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
