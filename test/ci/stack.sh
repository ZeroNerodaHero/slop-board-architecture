#!/usr/bin/env bash
set -euo pipefail

if [ "${GITHUB_ACTIONS:-}" != true ]; then
  echo "this overwrites .env, so it only runs on github's machines" >&2
  exit 1
fi

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ip="$(hostname -I | awk '{print $1}')"
word() { openssl rand -hex 32; }

{
  echo "COMPOSE_FILE=docker-compose.yml:test/ci/ports.yml"
  echo "PUBLIC_IP=$ip"
  echo "ENV_NAME=ci"
  echo "BUILD=$BUILD"
  echo "POSTGRES_PASSWORD=$POSTGRES_PASSWORD"
  echo "OPS_TOKEN=$(word)"
  echo "VOICE_SECRET=$(word)"
  echo "BOARD_ANON_KEY=$(word)"
  echo "BOARD_POSTER_KEY=$(word)"
  if [ "$POOL" = shield ]; then
    for flag in KEYS DMS MEDIA GROUPS UNFURL PASSKEYS LINK; do echo "SHIELD_$flag=1"; done
    echo "SHIELD_TOKEN_KEY=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
  fi
} > .env

docker compose up --no-deps --exit-code-from certs certs
docker compose up --no-deps --no-build --exit-code-from pages pages
docker network connect --alias database nodentity_default "$POSTGRES_ID"
docker network connect --alias redis nodentity_default "$REDIS_ID"
docker compose up -d --no-deps --no-build --wait s3
docker compose up -d --no-deps --no-build --wait api
log="$(mktemp)"
if ! docker compose up -d --no-deps --no-build --wait chat events agent voice frontend 2>&1 | tee "$log"; then
  if grep -q 'address already in use' "$log"; then
    held="$(sudo ss -Hltnp '( sport = :80 or sport = :443 )' | awk '{ print $4, $6 }' | sort -u | paste -sd ',' -)"
    echo "port 80 or 443 is taken by: ${held:-something that no longer listens}"
    mkdir -p browser-results
    echo "the stack did not come up, its port was taken by ${held:-something that no longer listens}" > "browser-results/$SHARD.why"
  fi
  exit 1
fi
docker run -d --name voice-open --network host -e VOICE_DEV_OPEN=1 -e VOICE_UDP_PORT=7884 -e TIMINGS_PORT=9301 -e "PUBLIC_IP=$ip" nodentity-voice:latest
curl -ksS --fail --retry 20 --retry-delay 1 --retry-all-errors https://127.0.0.1/api/health
curl -sS --fail --retry 20 --retry-delay 1 --retry-all-errors http://127.0.0.1:7881/health
docker compose exec -T redis redis-cli ping
echo "OPS_TOKEN=$(sed -n 's/^OPS_TOKEN=//p' .env)" >> "$GITHUB_ENV"
