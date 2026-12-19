#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
ENV_FILE="${ENV_FILE:-.env}"
PROJECT=blog
DB_CONTAINER="${BLOG_DB_CONTAINER:-database}"
PORT="${BLOG_PORT:-4701}"

say()  { printf '\n==> %s\n' "$*"; }
die()  { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ -f "$ENV_FILE" ] || die "no $ENV_FILE in $ROOT"
[ -f blog/docker-compose.yml ] || die "no blog/docker-compose.yml in $ROOT"

DOCKER=(docker)
docker info >/dev/null 2>&1 || DOCKER=(sudo -n docker)

env_value() { { grep -E "^$1=" "$ENV_FILE" || true; } | tail -n1 | cut -d= -f2-; }
compose() { "${DOCKER[@]}" compose -p "$PROJECT" --env-file "$ENV_FILE" -f blog/docker-compose.yml "$@"; }

bind_ip() {
  local ip
  ip="${BLOG_BIND:-$(env_value BLOG_BIND)}"
  if [ -z "$ip" ]; then
    ip="$(ip -4 -o addr show wg-slop 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n1)"
  fi
  [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "no tunnel address: set BLOG_BIND in $ENV_FILE"
  [ "$ip" != 0.0.0.0 ] || die "BLOG_BIND=0.0.0.0 would put the blog on every address"
  printf '%s' "$ip"
}

ensure_secret() {
  local key="$1"
  if [ -z "$(env_value "$key")" ]; then
    local old
    old="$(umask)"
    umask 077
    printf '\n%s=%s\n' "$key" "$(openssl rand -hex 24)" >> "$ENV_FILE"
    umask "$old"
    say "made $key in $ENV_FILE (not shown)"
  fi
}

db_password() {
  local pw
  pw="$(env_value BLOG_DB_PASSWORD)"
  [[ "$pw" =~ ^[A-Za-z0-9]{16,128}$ ]] || die "BLOG_DB_PASSWORD must be 16 to 128 letters or digits"
  printf '%s' "$pw"
}

ensure_db() {
  local pw
  pw="$(db_password)"
  say "blog database and role on $DB_CONTAINER"
  "${DOCKER[@]}" exec -i "$DB_CONTAINER" psql -q -X -v ON_ERROR_STOP=1 -U nodentity -d postgres <<SQL
SELECT 'CREATE DATABASE blog' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'blog')\gexec
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'blog') THEN
    CREATE ROLE blog LOGIN;
  END IF;
END
\$\$;
ALTER ROLE blog WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '$pw';
GRANT ALL PRIVILEGES ON DATABASE blog TO blog;
SQL
  "${DOCKER[@]}" exec -i "$DB_CONTAINER" psql -q -X -v ON_ERROR_STOP=1 -U nodentity -d blog <<'SQL'
GRANT ALL ON SCHEMA public TO blog;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO blog;
SQL
}

keep_images() {
  local v="$1" id image repo n=0
  [[ "$v" =~ ^v[1-9][0-9]{0,6}$ ]] || die "usage: keep v<n>   (the live version these images belong to)"
  for id in $("${DOCKER[@]}" ps -q --filter "label=com.docker.compose.project=$PROJECT"); do
    image="$("${DOCKER[@]}" inspect -f '{{.Config.Image}}' "$id")"
    repo="${image%:*}"
    case "$repo" in nodentity-*) ;; *) continue ;; esac
    "${DOCKER[@]}" tag "$("${DOCKER[@]}" inspect -f '{{.Image}}' "$id")" "$repo:rollback-$v"
    say "kept $repo:rollback-$v"
    n=$((n + 1))
  done
  [ "$n" -gt 0 ] || say "no $PROJECT containers running, nothing kept"
}

has_rollback() {
  local v="$1" image
  shift
  [[ "$v" =~ ^v[1-9][0-9]{0,6}$ ]] || die "usage: rollback v<n>"
  for image in "$@"; do
    "${DOCKER[@]}" image inspect "$image:rollback-$v" >/dev/null 2>&1 || die "no $image:rollback-$v kept, nothing changed"
  done
}

cmd="${1:-deploy}"
case "$cmd" in
  deploy|rollback|status|logs) BLOG_BIND="${BLOG_BIND:-$(bind_ip)}"; export BLOG_BIND ;;
esac
case "$cmd" in
  deploy)
    ensure_secret BLOG_DB_PASSWORD
    ensure_secret BLOG_ADMIN_TOKEN
    ensure_db
    say "build and up blog on ${BLOG_BIND}:${PORT}"
    compose build
    compose up -d
    compose ps
    say "set BLOG_API_URL=http://blog-api:4800 and the same BLOG_ADMIN_TOKEN on admin-api"
    ;;
  keep) keep_images "${2:-}" ;;
  rollback)
    has_rollback "${2:-}" nodentity-blog-api nodentity-blog-web
    say "blog back to the images kept at $2"
    BLOG_TAG="rollback-$2" compose up -d --no-build
    compose ps
    ;;
  status) compose ps ;;
  logs) compose logs --tail="${2:-200}" ;;
  *)
    die "usage: ./scripts/deploy.sh blog [deploy|keep v<n>|rollback v<n>|status|logs]"
    ;;
esac