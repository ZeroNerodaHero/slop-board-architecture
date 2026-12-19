#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
ENV_FILE="${ENV_FILE:-.env}"
PROJECT=admin
DB_CONTAINER="${ADMIN_DB_CONTAINER:-database}"
PORT="${ADMIN_PORT:-4600}"

say()  { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die()  { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ -f "$ENV_FILE" ] || die "no $ENV_FILE in $ROOT"
[ -f admin/docker-compose.yml ] || die "no admin/docker-compose.yml in $ROOT"

DOCKER=(docker)
docker info >/dev/null 2>&1 || DOCKER=(sudo -n docker)

env_value() { { grep -E "^$1=" "$ENV_FILE" || true; } | tail -n1 | cut -d= -f2-; }
compose() { "${DOCKER[@]}" compose -p "$PROJECT" --env-file "$ENV_FILE" -f admin/docker-compose.yml "$@"; }

bind_ip() {
  local ip
  ip="${ADMIN_BIND:-$(env_value ADMIN_BIND)}"
  if [ -z "$ip" ]; then
    ip="$(ip -4 -o addr show wg-slop 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n1)"
  fi
  [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "no tunnel address: set ADMIN_BIND in $ENV_FILE, or bring wg-slop up"
  [ "$ip" != 0.0.0.0 ] || die "ADMIN_BIND=0.0.0.0 would put admin on every address. use the tunnel address"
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

ensure_db_password() {
  ensure_secret ADMIN_DB_PASSWORD
  ensure_secret ADMIN_RW_DB_PASSWORD
}

check_login() {
  local key
  for key in ADMIN_LOGIN_USER ADMIN_LOGIN_PASSWORD; do
    if [ -z "$(env_value "$key")" ]; then
      say "warning: the password login stays closed until ADMIN_LOGIN_USER and ADMIN_LOGIN_PASSWORD are set in $ENV_FILE (docs/admin.md)"
      break
    fi
  done
  for key in ADMIN_GITHUB_CLIENT_ID ADMIN_GITHUB_CLIENT_SECRET ADMIN_GITHUB_ALLOWED_IDS; do
    if [ -z "$(env_value "$key")" ]; then
      say "warning: admin is read-only until ADMIN_GITHUB_CLIENT_ID, ADMIN_GITHUB_CLIENT_SECRET and ADMIN_GITHUB_ALLOWED_IDS are set in $ENV_FILE (docs/github-edit.md)"
      break
    fi
  done
  if [ "$(env_value OPS_TOKEN | tr -d "[:space:]\"'" | wc -c)" -lt 16 ]; then
    say "warning: the boards page says \"boards are not wired\" until OPS_TOKEN (16+ characters, the api's own) is set in $ENV_FILE (docs/admin.md, \"boards\")"
  fi
}

boards_wiring() {
  local said="" i
  for i in $(seq 1 25); do
    said="$(ADMIN_BIND="$1" compose logs --no-log-prefix admin-api 2>/dev/null | grep -o 'boards: .*' | tail -n1 || true)"
    [ -n "$said" ] && break
    sleep 1
  done
  note "${said:-boards: admin-api said nothing about the api yet, see ./scripts/deploy.sh admin logs}"
}

db_password() {
  local key="$1" pw
  pw="$(env_value "$key")"
  [[ "$pw" =~ ^[A-Za-z0-9]{16,128}$ ]] || die "$key in $ENV_FILE must be 16 to 128 letters or digits"
  printf '%s' "$pw"
}

ensure_role() {
  local pw rw
  pw="$(db_password ADMIN_DB_PASSWORD)"
  rw="$(db_password ADMIN_RW_DB_PASSWORD)"
  say "roles admin_ro (reads) and admin_rw (the group cap and admin accounts) on $DB_CONTAINER"
  "${DOCKER[@]}" exec -i "$DB_CONTAINER" psql -1 -q -X -v ON_ERROR_STOP=1 -U nodentity -d nodentity <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'admin_ro') THEN
    CREATE ROLE admin_ro LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'admin_rw') THEN
    CREATE ROLE admin_rw LOGIN;
  END IF;
END
\$\$;
ALTER ROLE admin_ro WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT CONNECTION LIMIT 8 PASSWORD '$pw';
ALTER ROLE admin_ro SET default_transaction_read_only = on;
ALTER ROLE admin_ro SET statement_timeout = '5s';
ALTER ROLE admin_rw WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT CONNECTION LIMIT 4 PASSWORD '$rw';
ALTER ROLE admin_rw SET statement_timeout = '5s';
GRANT CONNECT ON DATABASE nodentity TO admin_ro, admin_rw;
GRANT USAGE ON SCHEMA public TO admin_ro, admin_rw;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM admin_ro, admin_rw;
GRANT SELECT (id, name, created_at, bio, status, renamed_at, avatar_at, groups_cap) ON users TO admin_ro;
GRANT SELECT (name, title, tag, badge, color, created_at, public, adult_content, icon_at, tab_title) ON groups TO admin_ro;
GRANT SELECT (user_id, group_name, owner, joined_at, is_primary) ON memberships TO admin_ro;
GRANT SELECT (user_id, provider, email, display_name, created_at) ON oauth_identities TO admin_ro;
GRANT SELECT (user_id, last_seen) ON logins TO admin_ro;
GRANT SELECT (group_name, user_id, by_id, reason, banned_at) ON bans TO admin_ro;
GRANT SELECT (group_name, user_id, until, reason) ON timeouts TO admin_ro;
GRANT SELECT (user_id) ON chat_lines TO admin_ro;
GRANT SELECT (server, name, kind, created_at, position) ON channels TO admin_ro;
GRANT SELECT (id, group_name, name, created_by, created_at) ON group_emotes TO admin_ro;
GRANT SELECT (from_id, to_id) ON dms TO admin_ro;
GRANT SELECT (follower_id, followed_id, followed_at) ON follows TO admin_ro;
GRANT SELECT (id, group_name, name, color) ON roles TO admin_ro;
GRANT SELECT (user_id, role_id) ON role_members TO admin_ro;
GRANT SELECT (id, username, password_hash, generation, user_id, created_at, created_by, password_set_at, revoked_at, revoked_by, last_login_at, admin_level, stats_level) ON admin_accounts TO admin_ro;
GRANT SELECT ON group_ip_bans, ip_allow, ip_block_log, account_nets TO admin_ro;
GRANT SELECT ON boards, board_post_images, board_post_removals, site_news TO admin_ro;
GRANT SELECT (id, board_id, slug, subject, bump_limit, auto_archive, bumped_at, reply_count, bump_count, image_count, view_count, last_public_id, thumb_image_id, sticky, sunk, sunk_at, locked_at, archived_at, archive_reason, created_at) ON board_threads TO admin_ro;
GRANT SELECT (id, public_id, thread_id, is_op, as_account, image_id, audio_id, reply_to, created_at) ON board_posts TO admin_ro;
GRANT SELECT (id, kind, mime, name, bytes, sha256, s3_key, video_id, poster, width, height, pages, duration_ms, created_at, posted_at, claim_expires_at, post_id) ON board_post_files TO admin_ro;
GRANT SELECT (id, reason, expires_at, lifted_at, actor, created_at) ON board_bans TO admin_ro;
GRANT SELECT (id) ON users TO admin_rw;
GRANT UPDATE (groups_cap) ON users TO admin_rw;
GRANT SELECT (id, revoked_at, generation, admin_level, stats_level) ON admin_accounts TO admin_rw;
GRANT INSERT (id, username, password_hash, created_by, admin_level, stats_level) ON admin_accounts TO admin_rw;
GRANT UPDATE (password_hash, password_set_at, generation, revoked_at, revoked_by, last_login_at, admin_level, stats_level) ON admin_accounts TO admin_rw;
GRANT SELECT, INSERT, UPDATE ON ip_allow TO admin_rw;
GRANT SELECT (id, group_name, user_id, lifted_at) ON group_ip_bans TO admin_rw;
GRANT UPDATE (lifted_at, lifted_by) ON group_ip_bans TO admin_rw;
GRANT USAGE ON SEQUENCE ip_allow_id_seq TO admin_rw;
SQL
  note "admin_ro reads only what the admin site and the stats mod tab show; admin_rw sets users.groups_cap, accounts with their levels, the ip whitelist and ip ban lifts"
}

wait_healthy() {
  local ip="$1" n
  for n in $(seq 1 60); do
    if curl -fsS -m 3 "http://$ip:$PORT/api/health" >/dev/null 2>&1; then
      note "http://$ip:$PORT answers"
      return 0
    fi
    sleep 2
  done
  compose logs --tail 40 admin-api admin-web >&2 || true
  die "admin did not come up on http://$ip:$PORT"
}

voice_addr() {
  local v ip
  v="${ADMIN_VOICE_ADDR:-$(env_value ADMIN_VOICE_ADDR)}"
  if [ -z "$v" ]; then
    if "${DOCKER[@]}" ps --format '{{.Names}}' | grep -qx voice; then
      v="voice:7881"
    else
      ip="$(bind_ip)"
      v="$(env_value ADMIN_HUB_IP)"
      v="${v:-${ip%.*}.1}:7881"
    fi
  fi
  printf '%s' "$v"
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

rollback() {
  local ip voice
  has_rollback "$1" nodentity-admin-api nodentity-admin-web
  ip="$(bind_ip)"
  voice="$(voice_addr)"
  say "admin back to the images kept at $1"
  ADMIN_BIND="$ip" ADMIN_VOICE_ADDR="$voice" ADMIN_TAG="rollback-$1" compose up -d --no-build --remove-orphans
  wait_healthy "$ip"
  ADMIN_BIND="$ip" compose ps
}

deploy() {
  local ip voice
  ip="$(bind_ip)"
  voice="$(voice_addr)"
  note "site stats from voice $voice"
  ensure_db_password
  check_login
  ensure_role
  say "building and starting admin (compose project $PROJECT) on $ip:$PORT"
  ADMIN_BIND="$ip" ADMIN_VOICE_ADDR="$voice" ADMIN_TAG="$(git rev-parse --short HEAD)" compose up -d --build --remove-orphans
  wait_healthy "$ip"
  boards_wiring "$ip"
  ADMIN_BIND="$ip" compose ps
}

case "${1:-deploy}" in
  deploy) deploy ;;
  keep) keep_images "${2:-}" ;;
  rollback) rollback "${2:-}" ;;
  status) ADMIN_BIND="$(bind_ip)" compose ps ;;
  logs) ADMIN_BIND="$(bind_ip)" compose logs --tail "${2:-100}" ;;
  role) ensure_db_password; ensure_role ;;
  add) [ -n "${2:-}" ] || die "usage: ./scripts/deploy.sh admin add <name> [<admin level> <stats level>]"; ADMIN_BIND="$(bind_ip)" compose exec -T admin-api admin-api add "${@:2}" ;;
  *) die "usage: ./scripts/deploy.sh admin [deploy|keep v<n>|rollback v<n>|status|logs [n]|role|add <name> [<admin level> <stats level>]]" ;;
esac
