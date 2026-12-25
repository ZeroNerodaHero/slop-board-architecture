#!/usr/bin/env bash
set -euo pipefail

MONITOR_RULE="app deploys never stop, restart or recreate the monitor: it is its own compose project (monitor/), and only ./scripts/deploy.sh stats touches it (docs/debugging.md)"

ENV_FILE=".env"
DEPLOYED_FILE=".deployed"
HEALTH_PATH="/api/health"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"
TCP_PORTS="80 443"
UDP_PORTS="7883"
MIN_RAM_MB=2048
BIG_RAM_MB=3500
SWAP_FILE="/swapfile"
SWAP_SIZE_MB=2048

say()  { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
warn() { printf '\nWARN: %s\n' "$*" >&2; }
die()  { printf '\nERROR: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

locks_deploys() {
  case "${1:-}:${2:-deploy}" in
    -h:*|--help:*|passwd:*|admin:status|admin:logs|admin:add|blog:status|blog:logs) return 1 ;;
  esac
  return 0
}
LOCK_WAIT=0
if [ "${1:-}" = --lock-wait ]; then
  [[ "${2:-}" =~ ^[0-9]{1,4}$ ]] || die "usage: ./scripts/deploy.sh --lock-wait <seconds> <command>"
  LOCK_WAIT="$2"
  shift 2
fi
if [ "${BASH_SOURCE[0]}" = "$0" ] && [ -z "${DEPLOY_LOCK_HELD:-}" ] && have flock && locks_deploys "$@"; then
  exec 9>"$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.deploy.lock"
  flock -w "$LOCK_WAIT" 9 || die "another deploy is running (.deploy.lock); try again when it ends"
  export DEPLOY_LOCK_HELD=1
fi

if [ "${1:-}" = blog ]; then
  shift
  exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/blog.sh" "$@"
fi
if [ "${1:-}" = admin ]; then
  shift
  exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/admin.sh" "$@"
fi

case "$(uname -s)" in
  Linux)  OS=linux ;;
  Darwin) OS=mac ;;
  *)      die "unsupported OS: $(uname -s)" ;;
esac

is_root()  { [ "$(id -u)" -eq 0 ]; }
can_root() { is_root || have sudo; }
as_root() {
  if is_root; then "$@"
  elif have sudo; then sudo "$@"
  else die "need root or sudo for: $*"
  fi
}

DOCKER=(docker)

is_ipv4() {
  local ip="$1" re='^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$' octet IFS='.'
  [[ $ip =~ $re ]] || return 1
  for octet in $ip; do
    [ "$octet" -le 255 ] || return 1
  done
}

mem_mb() {
  if [ "$OS" = linux ]; then
    awk '/^MemTotal:/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0
  else
    echo $(( $(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1024 / 1024 ))
  fi
}

cpu_count() {
  if [ "$OS" = linux ]; then nproc 2>/dev/null || echo 1
  else sysctl -n hw.ncpu 2>/dev/null || echo 1
  fi
}

swap_mb() {
  [ "$OS" = linux ] || { echo 0; return 0; }
  awk '/^SwapTotal:/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0
}

env_file_value() {
  [ -f "$ENV_FILE" ] || return 0
  sed -n "s/^[[:space:]]*$1=//p" "$ENV_FILE" | tail -n 1 | tr -d "\"' \t\r"
}

set_env_key() {
  local key="$1" value="$2" tmp; tmp="$(mktemp)"
  [ -f "$ENV_FILE" ] || : > "$ENV_FILE"
  awk -v k="$key" -v v="$value" '
    $0 ~ "^[[:space:]]*" k "=" { if (!seen) { print k "=" v; seen = 1 }; next }
    { print }
    END { if (!seen) print k "=" v }
  ' "$ENV_FILE" > "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

image_name() { printf '%snodentity-%s:%s' "${IMAGES:-}" "$1" "${TAG:-latest}"; }
target_images() { local s; for s in $APP_IMAGE_SERVICES; do image_name "$s"; printf '\n'; done; }

lan_ip() {
  [ "$OS" = linux ] && have ip || return 0
  ip route get 1.1.1.1 2>/dev/null | awk '{for (i=1;i<=NF;i++) if ($i=="src") {print $(i+1); exit}}' || true
}

detect_ip() {
  DETECTED_IP=""; DETECTED_VIA=""
  local c="" iface
  if [ "$OS" = linux ]; then
    c="$(curl -fsS --max-time 3 https://api.ipify.org 2>/dev/null || true)"
    if is_ipv4 "$c"; then DETECTED_IP="$c"; DETECTED_VIA="public ip via api.ipify.org"; fi
    if [ -z "$DETECTED_IP" ]; then
      c="$(lan_ip)"
      if is_ipv4 "$c"; then DETECTED_IP="$c"; DETECTED_VIA="lan ip via ip route"; fi
    fi
    if [ -z "$DETECTED_IP" ]; then
      c="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
      if is_ipv4 "$c"; then DETECTED_IP="$c"; DETECTED_VIA="lan ip via hostname -I"; fi
    fi
  else
    for iface in en0 en1; do
      c="$(ipconfig getifaddr "$iface" 2>/dev/null || true)"
      if is_ipv4 "$c"; then DETECTED_IP="$c"; DETECTED_VIA="lan ip on $iface"; break; fi
    done
  fi
  if [ -z "$DETECTED_IP" ]; then DETECTED_IP="127.0.0.1"; DETECTED_VIA="fallback, nothing detected"; fi
}

pick_public_ip() {
  local from_file; from_file="$(env_file_value PUBLIC_IP)"
  if [ -n "${1:-}" ]; then
    PUBLIC_IP="$1"; IP_SOURCE="argument"
  elif [ -n "${PUBLIC_IP:-}" ]; then
    IP_SOURCE="PUBLIC_IP environment variable"
  elif [ -n "$from_file" ] && [ "$from_file" != "127.0.0.1" ]; then
    PUBLIC_IP="$from_file"; IP_SOURCE="existing $ENV_FILE"
  else
    detect_ip
    PUBLIC_IP="$DETECTED_IP"; IP_SOURCE="auto-detected: $DETECTED_VIA"
  fi
  is_ipv4 "$PUBLIC_IP" || die "PUBLIC_IP '$PUBLIC_IP' ($IP_SOURCE) is not an IPv4 address. Try: ./scripts/deploy.sh 1.2.3.4"
  export PUBLIC_IP
  say "PUBLIC_IP = $PUBLIC_IP   ($IP_SOURCE)"
  note "override:  ./scripts/deploy.sh 1.2.3.4     or     PUBLIC_IP=1.2.3.4 ./scripts/deploy.sh"
  note "testing on your own lan? use this machine's lan ip, not 127.0.0.1 and not the router's public ip."
  if [ "$PUBLIC_IP" = "127.0.0.1" ]; then
    warn "127.0.0.1 only works for a browser on this exact machine, and voice may not connect. prefer the lan ip."
  fi
  if [ "$IP_SOURCE" = "existing $ENV_FILE" ]; then
    detect_ip
    if [ "$DETECTED_IP" != "$PUBLIC_IP" ] && [ "$DETECTED_IP" != "127.0.0.1" ]; then
      warn "$ENV_FILE says $PUBLIC_IP but this machine looks like $DETECTED_IP ($DETECTED_VIA). ip changed? run: ./scripts/deploy.sh $DETECTED_IP"
    fi
  fi
  if [ "$OS" = linux ] && have ip && ! ip -4 -o addr 2>/dev/null | grep -q " $PUBLIC_IP/"; then
    local lan; lan="$(lan_ip)"
    if is_ipv4 "$lan" && [ "$lan" != "$PUBLIC_IP" ]; then
      warn "$PUBLIC_IP is not on any interface of this machine; its lan ip is $lan."
      note "cloud vm behind 1:1 nat (aws, gcp): $PUBLIC_IP is right, carry on."
      note "home or office lan: $PUBLIC_IP is the router. voice stays silent for everyone. switch with:  ./scripts/deploy.sh $lan"
    else
      note "$PUBLIC_IP is not on a local interface. fine on a cloud vm (1:1 nat). on a home lan use the lan ip."
    fi
  fi
}

wait_for_apt() {
  have fuser || return 0
  local n=0
  while as_root fuser /var/lib/dpkg/lock-frontend /var/lib/apt/lists/lock >/dev/null 2>&1; do
    if [ "$n" -eq 0 ]; then note "waiting for another apt/dpkg process to finish (first-boot updates?)"; fi
    n=$((n + 1))
    if [ "$n" -ge 60 ]; then warn "apt still locked after 5 minutes; trying anyway"; break; fi
    sleep 5
  done
}

apt_install() {
  wait_for_apt
  as_root apt-get -o DPkg::Lock::Timeout=300 update -qq
  as_root env DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=300 install -y -qq "$@"
}

ensure_curl() {
  if have curl; then return 0; fi
  [ "$OS" = linux ] || die "curl not found. Install it and re-run."
  say "curl not found, installing it"
  if   have apt-get; then apt_install curl ca-certificates
  elif have dnf;     then as_root dnf install -y curl
  elif have yum;     then as_root yum install -y curl
  else die "curl not found and no known package manager. Install curl and re-run."
  fi
}

ensure_docker() {
  if have docker; then return 0; fi
  if [ "$OS" = mac ]; then
    cat >&2 <<'EOF'

ERROR: docker not found. Install Docker Desktop for Mac, start it, then re-run ./scripts/deploy.sh
  https://docs.docker.com/desktop/setup/install/mac-install/
  or:  brew install --cask docker
EOF
    exit 1
  fi
  say "docker not found, installing with https://get.docker.com (needs root or sudo)"
  can_root || die "docker is not installed and there is no root/sudo to install it."
  if have apt-get; then wait_for_apt; fi
  curl -fsSL https://get.docker.com | as_root sh
  if have systemctl; then
    as_root systemctl enable --now docker || warn "could not enable docker via systemd; start it by hand"
  elif have service; then
    as_root service docker start || true
  fi
  if ! is_root; then
    as_root usermod -aG docker "$(id -un)"
    note "added $(id -un) to the 'docker' group. That takes effect after you log out and back in;"
    note "until then docker needs sudo (this script handles that for this run)."
  fi
}

pick_docker_cmd() {
  DOCKER=(docker)
  if docker info >/dev/null 2>&1; then
    check_credential_helper
    return 0
  fi
  if [ "$OS" = mac ]; then
    die "docker is installed but the daemon isn't reachable. Start Docker Desktop and re-run."
  fi
  if ! is_root && have sudo && sudo docker info >/dev/null 2>&1; then
    DOCKER=(sudo docker)
    note "using 'sudo docker' (your user can't reach /var/run/docker.sock yet; re-login fixes that)"
    keep_sudo_alive
    return 0
  fi
  die "can't reach the docker daemon. Is it running?   (systemctl status docker)"
}

check_credential_helper() {
  [ "$OS" = mac ] || return 0
  have docker-credential-desktop || return 0
  grep -q '"credsStore"' "${DOCKER_CONFIG:-$HOME/.docker}/config.json" 2>/dev/null || return 0
  if ! perl -e 'alarm 10; exec @ARGV' docker-credential-desktop list </dev/null >/dev/null 2>&1; then
    warn "docker-credential-desktop is not answering, so image pulls will hang."
    note "fix: restart Docker Desktop, answer its keychain prompt, or remove \"credsStore\" from ~/.docker/config.json"
    die "fix the credential helper and re-run"
  fi
}

keep_sudo_alive() {
  sudo -v || die "sudo is needed for docker"
  ( while kill -0 $$ 2>/dev/null; do sudo -n true 2>/dev/null; sleep 60; done ) 9>&- &
}

ensure_compose() {
  if "${DOCKER[@]}" compose version >/dev/null 2>&1; then return 0; fi
  if [ "$OS" = linux ] && have apt-get; then
    say "'docker compose' (v2 plugin) missing, installing docker-compose-plugin"
    apt_install docker-compose-plugin || apt_install docker-compose-v2 || true
  fi
  "${DOCKER[@]}" compose version >/dev/null 2>&1 \
    || die "'docker compose' v2 is not available (the old 'docker-compose' v1 won't do). See https://docs.docker.com/compose/install/linux/"
}

check_ports() {
  local p holders
  for p in $TCP_PORTS; do
    if [ "$OS" = mac ]; then
      holders="$(lsof -nP -iTCP:"$p" -sTCP:LISTEN 2>/dev/null | awk 'NR>1 {print $1}' | sort -u | tr '\n' ' ' || true)"
    else
      have ss || return 0
      holders="$(as_root ss -ltnpH "sport = :$p" 2>/dev/null | awk '$NF ~ /^users:/ {print $NF}' | sort -u | tr '\n' ' ' || true)"
    fi
    if [ -n "$holders" ] && ! printf '%s' "$holders" | grep -Eqi 'docker|com\.docke'; then
      die "port $p/tcp is already used by: $holders
  Stop it first, e.g.:  sudo systemctl disable --now nginx apache2"
    fi
  done
}

free_mb_here() { df -Pm . 2>/dev/null | awk 'NR==2 {print $4}' || echo 0; }

prune_hint() {
  local a rest=()
  for a in ${ORIGINAL_ARGS[@]+"${ORIGINAL_ARGS[@]}"}; do
    [ "$a" = --prune-deploy ] || rest+=("$a")
  done
  printf './scripts/deploy.sh --prune-deploy%s' "${rest[@]+ ${rest[*]}}"
}

where_the_disk_went() {
  [ "$OS" = linux ] || return 0
  printf '  where the disk is:\n' >&2
  as_root du -xsh /usr /opt /var/log /var/cache/apt /var/lib/docker /var/lib/containerd /home /tmp "$SWAP_FILE" 2>/dev/null | sort -rh | head -n 6 | sed 's/^/    /' >&2 || true
}

check_disk() {
  local free_mb need=4000 total
  free_mb="$(free_mb_here)"
  if [ "${IMAGES_MODE:-0}" = 1 ]; then
    if [ "${free_mb:-0}" -lt 1500 ]; then
      if [ "${PRUNE:-0}" = 1 ]; then
        where_the_disk_went
        die "only ${free_mb}MB free here, even after the prune; pulling the images needs about 1.5 GB. what is left is not docker's to drop: grow the disk, or see what fills it. a logging agent that cannot reach its api writes a gigabyte of stack traces a day (journalctl -b -p warning | tail)"
      fi
      die "only ${free_mb}MB free here; pulling the images needs about 1.5 GB. try: $(prune_hint)   (drops what docker and the system's logs can spare)"
    fi
    return 0
  fi
  total="$(mem_mb)"
  if [ "$OS" = linux ] && [ ! -e "$SWAP_FILE" ] && [ "${total:-0}" -lt "$MIN_RAM_MB" ] && [ "$(swap_mb)" -eq 0 ]; then
    need=$(( need + SWAP_SIZE_MB ))
  fi
  if [ "${free_mb:-0}" -lt "$need" ]; then
    if [ "${PRUNE:-0}" = 1 ]; then
      where_the_disk_went
      die "only ${free_mb}MB free here (${need}MB is the floor), even after the prune. the rust images need about 6-8GB to build. grow the disk, or see what fills it: docker system df -v; journalctl -b -p warning | tail"
    fi
    die "only ${free_mb}MB free here (${need}MB is the floor). the rust images need about 6-8GB to build.
  try:  $(prune_hint)   (drops docker's build cache, unused images and the system's spare logs first, usually several GB)
  or grow the disk."
  fi
  if [ "${free_mb:-0}" -lt 10000 ]; then
    warn "${free_mb}MB free is tight. the rust builds use about 6-8GB while compiling."
  fi
}

prune_for_deploy() {
  local before after old n
  before="$(free_mb_here)"
  say "giving the disk back what it can spare (--prune-deploy). ${before}MB free now"
  note "build cache:      $("${DOCKER[@]}" builder prune -af 2>&1 | tail -n 1 || echo "could not prune it")"
  note "untagged images:  $("${DOCKER[@]}" image prune -f 2>&1 | tail -n 1 || echo "could not prune them")"
  old="$(comm -23 <("${DOCKER[@]}" images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -v '<none>' | sort -u) \
                 <({ "${DOCKER[@]}" ps -a --format '{{.Image}}' 2>/dev/null; target_images; } | sort -u) || true)"
  if [ -n "$old" ]; then
    # shellcheck disable=SC2086
    old="$("${DOCKER[@]}" rmi $old 2>/dev/null | sed -n 's/^Untagged: //p' | grep -v '@sha256:' || true)"
    if [ -n "$old" ]; then
      note "unused images:    $(echo "$old" | wc -l | tr -d ' ') removed ($(echo "$old" | tr '\n' ' '))"
    else
      note "unused images:    none"
    fi
  fi
  if [ "$OS" = linux ]; then
    ! have journalctl || note "journal:          $(as_root journalctl --vacuum-size=100M 2>&1 | tail -n 1 || echo "could not vacuum it")"
    n="$(as_root find /var/log -xdev -type f \( -name '*.[0-9]' -o -name '*.gz' -o -name '*-20[0-9][0-9]-*' \) \
          -not -path '/var/log/journal/*' -not -name 'wtmp*' -not -name 'btmp*' -not -name 'lastlog*' -print -delete 2>/dev/null | wc -l | tr -d ' ')"
    note "rotated logs:     ${n:-0} removed"
    n="$(as_root find /var/log -xdev -type f -size +50M \
          -not -path '/var/log/journal/*' -not -name 'wtmp*' -not -name 'btmp*' -not -name 'lastlog*' -print -exec truncate -s 0 {} + 2>/dev/null | wc -l | tr -d ' ')"
    note "live logs:        ${n:-0} over 50MB cut to nothing"
    if have apt-get; then
      if as_root apt-get clean >/dev/null 2>&1; then note "apt cache:        cleared"; else note "apt cache:        could not clear it"; fi
    fi
  fi
  after="$(free_mb_here)"
  note "${after}MB free, $(( after - before ))MB back. the next build of every project compiles from scratch"
}

ensure_swap() {
  [ "$OS" = linux ] || return 0
  [ "${IMAGES_MODE:-0}" = 0 ] || return 0
  local total swap
  total="$(mem_mb)"
  swap="$(swap_mb)"
  if [ "${total:-0}" -ge "$MIN_RAM_MB" ] || [ "${swap:-0}" -gt 0 ]; then return 0; fi
  say "${total:-?}MB RAM and no swap. adding a ${SWAP_SIZE_MB}MB swapfile so the rust build doesn't get killed"
  if ! can_root; then warn "no root/sudo; skipping swap. The build may run out of memory."; return 0; fi
  local made=0
  if [ ! -e "$SWAP_FILE" ]; then
    as_root touch "$SWAP_FILE"
    as_root chattr +C "$SWAP_FILE" 2>/dev/null || true
    as_root dd if=/dev/zero of="$SWAP_FILE" bs=1M count="$SWAP_SIZE_MB" status=none
    as_root chmod 600 "$SWAP_FILE"
    as_root mkswap "$SWAP_FILE" >/dev/null
    made=1
  fi
  if as_root swapon "$SWAP_FILE" 2>/dev/null; then
    note "swap is on for this session only (not in /etc/fstab; gone after reboot)."
    note "remove it now with:  sudo swapoff $SWAP_FILE && sudo rm $SWAP_FILE"
  else
    if [ "$made" = 1 ] || [ "$(as_root dd if="$SWAP_FILE" bs=1 skip=$(( $(getconf PAGESIZE 2>/dev/null || echo 4096) - 10 )) count=10 2>/dev/null)" != SWAPSPACE2 ]; then
      warn "swapon $SWAP_FILE failed (container/VPS without swap support?); removed it. Continuing without swap."
      as_root rm -f "$SWAP_FILE"
    else
      warn "swapon $SWAP_FILE failed, and it is a swapfile that was already here (swapped off by hand?): left alone. Continuing without swap."
    fi
  fi
}

open_firewall() {
  local p ufw_out=""
  if [ "$OS" = linux ] && have ufw && can_root; then
    ufw_out="$(as_root ufw status 2>/dev/null || true)"
  fi
  case "$ufw_out" in
  "Status: active"*)
    say "ufw is active, adding the ports the site needs"
    for p in $TCP_PORTS; do as_root ufw allow "$p/tcp" >/dev/null; note "ufw allow $p/tcp"; done
    for p in $UDP_PORTS; do as_root ufw allow "$p/udp" >/dev/null; note "ufw allow $p/udp"; done
    note "(docker-published ports bypass ufw anyway; this keeps 'ufw status' honest, it is not what opens them)"
    ;;
  esac
  say "firewall reminder"
  note "If this is a cloud machine, the provider firewall must ALSO allow inbound:"
  note "  tcp ${TCP_PORTS// /, }     (the site)"
  note "  udp ${UDP_PORTS// /, }   (voice. without it the page loads but voice stays silent)"
  note "AWS: security group.  GCP: VPC firewall rule.  Hetzner / DigitalOcean / Vultr: the cloud firewall on the server."
}

write_env() {
  local tmp; tmp="$(mktemp)"
  if [ -f "$ENV_FILE" ]; then
    awk -v ip="$PUBLIC_IP" -v jobs="$CARGO_BUILD_JOBS" '
      /^[[:space:]]*PUBLIC_IP=/        { if (!seen_ip)   { print "PUBLIC_IP=" ip;          seen_ip = 1 };   next }
      /^[[:space:]]*CARGO_BUILD_JOBS=/ { if (!seen_jobs) { print "CARGO_BUILD_JOBS=" jobs; seen_jobs = 1 }; next }
      { print }
      END {
        if (!seen_ip)   print "PUBLIC_IP=" ip
        if (!seen_jobs) print "CARGO_BUILD_JOBS=" jobs
      }
    ' "$ENV_FILE" > "$tmp"
  else
    printf 'PUBLIC_IP=%s\nCARGO_BUILD_JOBS=%s\n' "$PUBLIC_IP" "$CARGO_BUILD_JOBS" > "$tmp"
  fi
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
  say "wrote PUBLIC_IP=$PUBLIC_IP and CARGO_BUILD_JOBS=$CARGO_BUILD_JOBS to $ENV_FILE"
  sync_env_keys
}

sync_env_keys() {
  [ -f .env.example ] && [ -f "$ENV_FILE" ] || return 0
  local tmp added; tmp="$(mktemp)"
  awk -v envfile="$ENV_FILE" '
    BEGIN {
      while ((getline l < envfile) > 0)
        if (l ~ /^[[:space:]]*[A-Za-z_][A-Za-z0-9_]*=/) { sub(/^[[:space:]]*/, "", l); sub(/=.*/, "", l); have[l] = 1 }
      close(envfile)
      have["PUBLIC_IP"] = 1; have["CARGO_BUILD_JOBS"] = 1   # write_env owns these two
    }
    /^[[:space:]]*$/ { block = ""; next }
    /^#/ { block = block $0 "\n"; next }
    /^[A-Za-z_][A-Za-z0-9_]*=/ {
      k = $0; sub(/=.*/, "", k)
      if (!(k in have)) { printf "\n%s%s\n", block, $0; have[k] = 1 }
      block = ""
    }
  ' .env.example > "$tmp"
  if [ -s "$tmp" ]; then
    added="$(grep -o '^[A-Za-z_][A-Za-z0-9_]*=' "$tmp" | tr -d '=' | tr '\n' ' ')"
    cat "$tmp" >> "$ENV_FILE"
    note "added to $ENV_FILE with their defaults (edit when you want): $added"
  fi
  rm -f "$tmp"
}

ensure_db_password() {
  local pw
  pw="$(env_file_value POSTGRES_PASSWORD)"
  [ -z "$pw" ] || return 0
  pw="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  set_env_key POSTGRES_PASSWORD "$pw"
  say "made a database password: POSTGRES_PASSWORD in $ENV_FILE"
}

refresh_env() {
  [ -f "$ENV_FILE" ] || return 0
  sync_env_keys
  pick_env_name
}

pick_env_name() {
  local in_file; in_file="$(env_file_value ENV_NAME)"
  if [ -n "$in_file" ]; then
    if [ -n "${ENV_NAME:-}" ] && [ "$ENV_NAME" != "$in_file" ]; then
      note "ENV_NAME=$ENV_NAME in the shell, but $ENV_FILE says $in_file and wins. edit the file to change it."
    fi
    ENV_NAME="$in_file"; export ENV_NAME
    return 0
  fi
  local via="ENV_NAME from the shell"
  if [ -z "${ENV_NAME:-}" ]; then
    ENV_NAME="$(hostname -s 2>/dev/null || uname -n 2>/dev/null || true)"
    ENV_NAME="$(printf '%s' "${ENV_NAME%%.*}" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9-' | cut -c1-32)"
    via="this machine's hostname"
  fi
  if [ -z "$ENV_NAME" ]; then
    warn "no hostname to use as ENV_NAME; the api will call this box 'unnamed'. set ENV_NAME in $ENV_FILE"
    return 0
  fi
  local tmp; tmp="$(mktemp)"
  if [ -f "$ENV_FILE" ]; then
    awk -v name="$ENV_NAME" '
      /^[[:space:]]*ENV_NAME=/ { if (!seen) { print "ENV_NAME=" name; seen = 1 }; next }
      { print }
      END { if (!seen) print "ENV_NAME=" name }
    ' "$ENV_FILE" > "$tmp"
  else
    printf 'ENV_NAME=%s\n' "$ENV_NAME" > "$tmp"
  fi
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
  export ENV_NAME
  say "wrote ENV_NAME=$ENV_NAME to $ENV_FILE ($via. prefer prod, dev, ...? edit that line)"
}

pick_build_jobs() {
  if [ -n "${CARGO_BUILD_JOBS:-}" ]; then export CARGO_BUILD_JOBS; return 0; fi
  local total cpus
  total="$(mem_mb)"
  cpus="$(cpu_count)"
  CARGO_BUILD_JOBS=$(( ${total:-0} / 1500 ))
  [ "$CARGO_BUILD_JOBS" -ge 1 ] || CARGO_BUILD_JOBS=1
  [ "$CARGO_BUILD_JOBS" -le "${cpus:-1}" ] || CARGO_BUILD_JOBS="$cpus"
  export CARGO_BUILD_JOBS
}

build_one() {
  if [ "${IMAGES_MODE:-0}" = 1 ]; then
    if "${DOCKER[@]}" image inspect "$(image_name "$1")" >/dev/null 2>&1; then
      note "$(image_name "$1") is here already"
      return 0
    fi
    ( [ -z "${PULL_PLATFORM:-}" ] || export DOCKER_DEFAULT_PLATFORM="$PULL_PLATFORM"; "${DOCKER[@]}" compose pull "$1" ) && return 0
    die "pulling $(image_name "$1") failed.
  'not found' / 'manifest unknown': nothing is pushed under tag $TAG yet. the github action builds it after a push to main
      (a few minutes: github.com/<you>/<repo>/actions), or ./scripts/ship.sh on the laptop pushes it. is the tag the commit you mean?
      (the tag is the last commit that touched api/ voice/ frontend/ Cargo.* .dockerignore or the workflow, not HEAD)
      a release by number works too, the action tags every image with its v<n>:  ./scripts/deploy.sh --images v12
      images sent with ./scripts/ship.sh --to are named by the tag it printed:  ./scripts/deploy.sh --images <that tag>
  'denied' / 'unauthorized': the package is private. make it public (github.com → your profile → Packages → nodentity-$1 →
      Package settings → Change visibility), or log this machine in:  gh auth token | ${DOCKER[*]} login ghcr.io -u <you> --password-stdin   (token with read:packages)
  have here:  $("${DOCKER[@]}" images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -E "^([^/]+/)*nodentity-$1:" | tr '\n' ' ' || true)
  or compile here instead:  ./scripts/deploy.sh --build ${ORIGINAL_ARGS[*]:-}"
  fi
  "${DOCKER[@]}" compose build --build-arg BUILD="${BUILD:-dev}" "$1" && return 0
  die "building $1 failed. 'signal: 9, SIGKILL' in the output means out of memory: add RAM or swap, or set CARGO_BUILD_JOBS=1."
}

UP_FLAGS=()

compose_up() {
  if [ "${IMAGES_MODE:-0}" = 1 ]; then
    say "getting the images (${IMAGES}nodentity-<x>:$TAG). nothing is built here"
  else
    say "building the images one at a time (first time: several minutes, CARGO_BUILD_JOBS=$CARGO_BUILD_JOBS, BUILD=$BUILD)"
  fi
  build_one pages
  ! voice_on || build_one voice
  build_one api
  if [ "${ROLL:-on}" != off ] && has_fleet && [ "$(read -r st _ <<< "$(container_state api)"; echo "$st")" = running ] \
     && [ "$(read -r st _ <<< "$(container_state fleet)"; echo "$st")" = running ]; then
    roll_app
  fi
  say "${DOCKER[*]} compose up -d ${UP_FLAGS[*]:-}"
  "${DOCKER[@]}" compose up -d ${UP_FLAGS[@]+"${UP_FLAGS[@]}"}
  up_voice
  sync_caddy
}

APP_IMAGE_SERVICES="pages api voice"

app_image_repos() {
  local s
  for s in $APP_IMAGE_SERVICES; do
    [ -z "${IMAGES:-}" ] || printf '%snodentity-%s\n' "$IMAGES" "$s"
    printf 'nodentity-%s\n' "$s"
  done | awk '!seen[$0]++'
}

is_app_repo() {
  case "$1" in
    ''|*postgres*|*redis*|*seaweed*|*caddy*|*openssl*) return 1 ;;
  esac
  app_image_repos | grep -qxF -- "$1"
}

container_image_ids() {
  local -a ids=()
  read -r -a ids <<< "$("${DOCKER[@]}" ps -q "$@" 2>/dev/null | tr '\n' ' ')" || true
  [ ${#ids[@]} -gt 0 ] || return 0
  "${DOCKER[@]}" inspect -f '{{.Image}}' "${ids[@]}" 2>/dev/null | sort -u || true
}

pick_stale_images() {
  awk -v anchors="$1" -v busy="$2" '
    BEGIN {
      n = split(anchors, a, " "); for (i = 1; i <= n; i++) anchor[a[i]] = 1
      n = split(busy, b, " "); for (i = 1; i <= n; i++) inuse[b[i]] = 1
    }
    NF >= 2 && !seen[$2]++ { id[++count] = $2 }
    END {
      last = 0
      for (i = 1; i <= count; i++) {
        if (id[i] in anchor) { keep[id[i]] = 1; if (i > 1) keep[id[i - 1]] = 1; last = i }
      }
      if (!last) { if (count >= 1) keep[id[count]] = 1; if (count >= 2) keep[id[count - 1]] = 1 }
      else for (i = last + 1; i <= count; i++) keep[id[i]] = 1
      for (i = 1; i <= count; i++) if (!(id[i] in keep) && !(id[i] in inuse)) print id[i]
    }'
}

PRUNE_REMOVED=0
PRUNE_FAILED=0

prune_app_repo() {
  local repo="$1" ids id rows target stale ref created
  ids="$("${DOCKER[@]}" images --no-trunc --format '{{.ID}} {{.Tag}}' "$repo" 2>/dev/null | awk '$2 != "<none>" {print $1}' | sort -u || true)"
  [ -n "$ids" ] || return 0
  rows="$(for id in $ids; do
    printf '%s %s\n' "$("${DOCKER[@]}" image inspect -f '{{.Created}}' "$id" 2>/dev/null || echo 0)" "$id"
  done | sort)"
  target="$("${DOCKER[@]}" image inspect -f '{{.Id}}' "$repo:${TAG:-latest}" 2>/dev/null || true)"
  stale="$(printf '%s\n' "$rows" | pick_stale_images "$2 $target" "$3")"
  if [ -z "$stale" ]; then note "$repo: nothing old beyond the one before what runs"; return 0; fi
  for id in $stale; do
    created="$(printf '%s\n' "$rows" | awk -v id="$id" '$2 == id {print $1; exit}')"
    for ref in $("${DOCKER[@]}" image inspect -f '{{range .RepoTags}}{{println .}}{{end}}' "$id" 2>/dev/null | grep -F -- "$repo:" || true); do
      [ "${ref%:*}" = "$repo" ] && is_app_repo "${ref%:*}" || continue
      if [ "${PRUNE_DRY_RUN:-0}" = 1 ]; then
        note "would remove $ref   (${id#sha256:} created $created)"
        PRUNE_REMOVED=$(( PRUNE_REMOVED + 1 ))
      elif "${DOCKER[@]}" rmi "$ref" >/dev/null 2>&1; then
        note "removed $ref   (created $created)"
        PRUNE_REMOVED=$(( PRUNE_REMOVED + 1 ))
      else
        note "kept $ref: docker rmi refused it (a container may still hold it)"
        PRUNE_FAILED=$(( PRUNE_FAILED + 1 ))
      fi
    done
  done
}

prune_old_images() {
  local repo running busy out n
  PRUNE_REMOVED=0; PRUNE_FAILED=0
  say "pruning old app images: per nodentity-<x> image, what runs and the one before it stay$([ "${PRUNE_DRY_RUN:-0}" != 1 ] || echo "   (PRUNE_DRY_RUN=1: nothing is removed)")"
  note "disk before:"
  df -h / 2>/dev/null | sed 's/^/      /' || true
  running="$(container_image_ids | tr '\n' ' ')"
  busy="$(container_image_ids -a | tr '\n' ' ')"
  while IFS= read -r repo; do
    is_app_repo "$repo" || continue
    prune_app_repo "$repo" "$running" "$busy"
  done < <(app_image_repos)
  if [ "${PRUNE_DRY_RUN:-0}" = 1 ]; then
    n="$("${DOCKER[@]}" images -q -f dangling=true 2>/dev/null | sort -u | wc -l | tr -d ' ')"
    note "would run: ${DOCKER[*]} image prune -f   (${n:-0} dangling image(s))"
    note "$PRUNE_REMOVED tag(s) would go"
  else
    out="$("${DOCKER[@]}" image prune -f 2>/dev/null | tail -n 1 || true)"
    note "dangling images: ${out:-nothing to remove}"
    note "$PRUNE_REMOVED old tag(s) removed$([ "$PRUNE_FAILED" = 0 ] || echo ", $PRUNE_FAILED refused and kept")"
  fi
  note "disk after:"
  df -h / 2>/dev/null | sed 's/^/      /' || true
}

post_deploy_prune() {
  if [ "${DEPLOY_PRUNE:-}" = later ]; then
    note "the image prune runs after the rest of this promote"
    return 0
  fi
  if [ "$1" -ne 1 ]; then
    say "skipping the image prune: the health check did not pass, so every image stays for a rollback"
    return 0
  fi
  prune_old_images || warn "the image prune stumbled; the deploy itself is fine"
}

container_state() {
  "${DOCKER[@]}" inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.RestartCount}} {{.State.ExitCode}}' "$1" 2>/dev/null \
    || echo "missing none 0 1"
}

wait_one_shot() {
  local status health restarts code n=0
  while :; do
    read -r status health restarts code <<< "$(container_state "$1")"
    case "$status" in running|created|restarting) ;; *) echo "$code"; return 0 ;; esac
    if [ "$n" -ge 60 ]; then echo running; return 0; fi
    sleep 2; n=$((n + 1))
  done
}

check_swapped() {
  local c status health restarts code base settled deadline
  say "checking the swapped containers"
  for c in "$@"; do
    deadline=$(( $(date +%s) + 60 )); base=""; settled=""
    while :; do
      read -r status health restarts code <<< "$(container_state "$c")"
      [ -n "$base" ] || base="$restarts"
      if [ "$status" = running ] && [ "$restarts" = "$base" ] && [ "$health" != unhealthy ]; then
        if [ "$health" = healthy ]; then note "$c: running, healthy"; break; fi
        if [ "$health" = none ]; then
          [ -n "$settled" ] || settled=$(( $(date +%s) + 5 ))
          if [ "$(date +%s)" -ge "$settled" ]; then note "$c: running"; break; fi
        fi
      elif [ "$status" != created ]; then
        swap_failed "$c" "$c is $status (health $health, $(( restarts - base )) restart(s) since the swap, exit code $code)"
      fi
      if [ "$(date +%s)" -ge "$deadline" ]; then swap_failed "$c" "$c is still $status / $health after 60s"; fi
      sleep 2
    done
  done
}

swap_failed() {
  printf '\n'
  "${DOCKER[@]}" compose logs --no-log-prefix --tail 30 "$1" 2>/dev/null || true
  die "redeploy failed: $2. above: the last 30 lines of its log. more: ${DOCKER[*]} compose logs $1"
}

redeploy_frontend() {
  build_one pages
  say "publishing the new pages (caddy keeps running)"
  "${DOCKER[@]}" compose up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} pages
  local code; code="$(wait_one_shot pages)"
  "${DOCKER[@]}" compose logs --no-log-prefix --tail 1 pages 2>/dev/null || true
  [ "$code" = 0 ] || swap_failed pages "publishing the pages failed (pages exit code: $code)"
  node_pages
}

node_pages() {
  is_edge || return 0
  if [ "$BUILD_MODE" = 1 ] || [ -z "${TAG:-}" ]; then
    note "the node's pages stay as they are: a local build has no tag it can pull"
    return 0
  fi
  local to dir
  to="$(env_file_value NODE_PAGES_SSH)"; to="${to:-thinkpad}"
  dir="$(env_file_value NODE_PAGES_DIR)"; dir="${dir:-STREAM/slop-stream-architecture}"
  local ref="$TAG" commit
  case "$TAG" in v*) ref="refs/tags/$TAG" ;; esac
  commit="$(git rev-parse -q --verify "$ref^{commit}" 2>/dev/null || true)"
  if [ -z "$commit" ]; then
    warn "$TAG is not in this checkout, so $to still has its old pages. git fetch --tags, then: ssh $to 'cd $dir && sudo ./scripts/slop-node --pages $TAG'"
    return 0
  fi
  say "publishing pages $TAG on $to too, for the html its api serves"
  local o=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=4)
  if ssh "${o[@]}" "$to" "cd $dir && bash -s -- $commit" < api/src/checkout-release.sh \
    && ssh "${o[@]}" "$to" "cd $dir && sudo ./scripts/slop-node --pages $TAG"; then
    return 0
  fi
  warn "$to still has its old pages, so its api serves an old bundle until: ssh $to 'cd $dir && sudo ./scripts/slop-node --pages $TAG'"
}

cf_purge_call() {
  local token="$1" zone="$2" body="$3" what="$4" out code errs
  out="$(printf 'header = "Authorization: Bearer %s"\n' "$token" \
    | curl -s --max-time 10 --config - -X POST -H 'Content-Type: application/json' --data "$body" \
      -w '\n%{http_code}' "https://api.cloudflare.com/client/v4/zones/$zone/purge_cache" 2>/dev/null)" || true
  code="${out##*$'\n'}"
  out="${out%$'\n'*}"
  if [ "$code" = 200 ] && grep -q '"success":[[:space:]]*true' <<< "$out"; then
    note "cloudflare: purged $what"
    return 0
  fi
  errs="$(sed -n 's/.*"errors":[[:space:]]*\[\([^]]*\)\].*/\1/p' <<< "$out" \
    | grep -o '"message":[[:space:]]*"[^"]*"' | sed 's/^"message":[[:space:]]*"//; s/"$//' | head -n 3 | paste -sd ';' - || true)"
  warn "cloudflare purge of $what failed (HTTP ${code:-000}${errs:+: $errs}). the edge keeps the old html until its s-maxage runs out (60s)"
}

purge_html_cache() {
  local token zone origin host
  token="$(env_file_value CF_PURGE_TOKEN)"
  zone="$(env_file_value CF_ZONE_ID)"
  origin="$(env_file_value PUBLIC_URL)"
  origin="${origin%/}"
  host="${origin#*://}"
  host="${host%%/*}"
  if [ -z "$token" ] || [ -z "$zone" ] || [ -z "$host" ]; then
    note "cloudflare html purge skipped (CF_PURGE_TOKEN, CF_ZONE_ID or PUBLIC_URL not set in $ENV_FILE)"
    return 0
  fi
  cf_purge_call "$token" "$zone" "{\"files\":[\"$origin/\",\"$origin/groups\",\"$origin/login\",\"$origin/signup\"]}" "the html shell"
  cf_purge_call "$token" "$zone" "{\"prefixes\":[\"$host/groups/\"]}" "$host/groups/"
}

reload_caddy() {
  local out n status
  for n in 1 2 3; do
    if out="$("${DOCKER[@]}" compose exec -T frontend caddy reload --config - --adapter caddyfile < "$(caddyfile)" 2>&1)"; then
      kick_fleet
      return 0
    fi
    [ "$n" -eq 3 ] || sleep 1
  done
  read -r status _ <<< "$(container_state frontend)"
  if [ "$status" = running ] \
     && ! "${DOCKER[@]}" compose exec -T frontend caddy validate --config - --adapter caddyfile < "$(caddyfile)" >/dev/null 2>&1; then
    printf '%s\n' "$out" >&2
    die "caddy rejected $(caddyfile) (its words above) and keeps the config it has. fix the file, then deploy again"
  fi
  printf '%s\n' "$out" >&2
  warn "caddy did not take the Caddyfile over a reload; recreating it instead (open websockets drop, browsers reconnect)"
  "${DOCKER[@]}" compose up -d --no-deps --force-recreate frontend
  kick_fleet
}

kick_fleet() {
  has_fleet || return 0
  local code
  code="$(fleet_post /hub/kick '{}')"
  [ "$code" = 200 ] || note "fleet did not take /hub/kick ($code); it puts the nodes back in caddy within 5 s"
}

caddy_stale() {
  local mounted
  mounted="$("${DOCKER[@]}" compose exec -T frontend cat /etc/caddy/Caddyfile 2>/dev/null)" || return 0
  [ "$mounted" != "$(cat "$(caddyfile)")" ]
}

sync_caddy() {
  local status out
  read -r status _ <<< "$(container_state frontend)"
  if [ "$status" != running ]; then
    note "caddy is $status, so there is no running config to bring up to $(caddyfile)"
    return 0
  fi
  if ! caddy_stale; then
    reload_caddy
    return 0
  fi
  if ! out="$("${DOCKER[@]}" compose exec -T frontend caddy validate --config - --adapter caddyfile < "$(caddyfile)" 2>&1)"; then
    printf '%s\n' "$out" >&2
    die "caddy rejected $(caddyfile) (its words above) and keeps the config it has. fix the file, then deploy again"
  fi
  say "$(caddyfile) changed since caddy started, recreating it (open websockets drop, browsers reconnect)"
  "${DOCKER[@]}" compose up -d --no-deps --force-recreate frontend
  kick_fleet
}

EDGE_CACHE_CONF=frontend/edge-cache/default.conf
EDGE_CACHE_LOADED=/run/edge-cache.loaded
CACHE_SWAPPED=0

cache_state() {
  "${DOCKER[@]}" compose exec -T cache sh -c '
    sha256sum /etc/nginx/conf.d/*
    for d in /proc/[0-9]*; do
      what="$(2>/dev/null tr "\0" " " < "$d/cmdline")" || continue
      case "$what" in
        *"is shutting down"*) ;;
        "nginx: worker process"*|"nginx: cache manager process"*) echo "nginx ${d#/proc/} $(2>/dev/null awk "{print \$22}" "$d/stat")" ;;
      esac
    done' 2>/dev/null | LC_ALL=C sort || true
}

cache_workers() { grep '^nginx ' <<< "$1" || true; }
cache_files() { grep -v '^nginx ' <<< "$1" || true; }

cache_loaded() {
  [ -n "$(cache_workers "$1")" ] || return 1
  [ "$("${DOCKER[@]}" compose exec -T cache cat "$EDGE_CACHE_LOADED" 2>/dev/null)" = "$1" ]
}

cache_took() {
  local old now="" n
  old="$(cache_workers "$1")"
  [ -n "$old" ] || return 1
  for n in $(seq 1 20); do
    now="$(cache_state)"
    if [ -n "$(cache_workers "$now")" ] && ! grep -qxF -- "$old" <<< "$now"; then
      if [ "$(cache_files "$now")" = "$(cache_files "$1")" ]; then
        printf '%s\n' "$now" | "${DOCKER[@]}" compose exec -T cache sh -c "cat > $EDGE_CACHE_LOADED" 2>/dev/null || true
      fi
      return 0
    fi
    sleep 0.5
  done
  return 1
}

cache_answers() {
  local n
  for n in $(seq 1 10); do
    if "${DOCKER[@]}" compose exec -T cache wget -q -T 3 -O /dev/null http://127.0.0.1:8080/edge-health >/dev/null 2>&1; then return 0; fi
    sleep 0.5
  done
  die "nginx runs $EDGE_CACHE_CONF but does not answer /edge-health on 8080, so signed-out reads fail. fix the file, then deploy again"
}

cache_as_composed() {
  local has wants
  has="$("${DOCKER[@]}" inspect -f '{{index .Config.Labels "com.docker.compose.config-hash"}}' cache 2>/dev/null || true)"
  wants="$("${DOCKER[@]}" compose config --hash cache 2>/dev/null | awk '$1 == "cache" {print $2}' || true)"
  [ -n "$has" ] && [ "$has" = "$wants" ]
}

cache_id() { "${DOCKER[@]}" inspect -f '{{.Id}}' cache 2>/dev/null || true; }

try_cache_conf() {
  local out
  if ! out="$("${DOCKER[@]}" compose run --rm --no-deps -T cache nginx -t 2>&1)"; then
    printf '%s\n' "$out" >&2
    die "nginx rejected $EDGE_CACHE_CONF (its words above). the edge cache keeps running the config it has. fix the file, then deploy again"
  fi
}

sync_cache() {
  local status mounted out state id now n
  read -r status _ <<< "$(container_state cache)"
  if [ "$status" = running ] \
     && mounted="$("${DOCKER[@]}" compose exec -T cache cat /etc/nginx/conf.d/default.conf 2>/dev/null)" \
     && [ "$mounted" = "$(cat "$EDGE_CACHE_CONF")" ]; then
    if ! cache_as_composed; then
      try_cache_conf
    elif ! out="$("${DOCKER[@]}" compose exec -T cache nginx -t 2>&1)"; then
      printf '%s\n' "$out" >&2
      die "nginx rejected $EDGE_CACHE_CONF (its words above) and keeps the config it has. fix the file, then deploy again"
    fi
    id="$(cache_id)"
    "${DOCKER[@]}" compose up -d --no-deps cache
    now="$(cache_id)"
    if [ -n "$id" ] && [ -n "$now" ] && [ "$now" != "$id" ]; then
      CACHE_SWAPPED=1
      say "the edge cache's container settings changed, so compose recreated it with $EDGE_CACHE_CONF"
      return 0
    fi
    for n in $(seq 1 10); do
      state="$(cache_state)"
      [ -z "$(cache_workers "$state")" ] || break
      sleep 0.5
    done
    if cache_loaded "$state"; then
      cache_answers
      note "the edge cache already runs $EDGE_CACHE_CONF"
      return 0
    fi
    "${DOCKER[@]}" compose exec -T cache nginx -s reload
    if cache_took "$state"; then
      cache_answers
      say "the edge cache reloaded $EDGE_CACHE_CONF"
      return 0
    fi
    status="running but did not take $EDGE_CACHE_CONF over a reload"
  elif [ "$status" = running ]; then
    status="running with an older $EDGE_CACHE_CONF mounted"
  fi
  try_cache_conf
  say "the edge cache is $status, recreating it (caddy retries its dials meanwhile)"
  "${DOCKER[@]}" compose up -d --no-deps --force-recreate cache
  CACHE_SWAPPED=1
}

APP_ROLE_SERVICES="api chat events"
REPLICAS_FILE=".replicas.json"
ROLL_FILE=".roll.json"
SURGE_MIN_MB=1536
STOP_SECS=48
ROLL_DRAIN_API="${ROLL_DRAIN_API:-3}"
ROLL_DRAIN="${ROLL_DRAIN:-3}"
ROLL_READY="${ROLL_READY:-90}"
ROLL_SOAK="${ROLL_SOAK:-3}"
ROLL_WAIT="${ROLL_WAIT:-120}"
ROLL_RETRY="${ROLL_RETRY:-5}"
ROLL_SETTLE="${ROLL_SETTLE:-5}"

compose_files() {
  local v="${COMPOSE_FILE:-$(env_file_value COMPOSE_FILE)}"
  printf '%s' "${v:-docker-compose.yml}" | tr ':' '\n' | grep -vx "$REPLICAS_FILE" | paste -sd ':' -
}

has_fleet() { [[ ":$(compose_files):" == *":fleet/hub.yml:"* ]]; }
is_edge() { [[ ":$(compose_files):" == *":fleet/edge.yml:"* ]]; }
caddyfile() { if is_edge; then echo frontend/Caddyfile.edge; else echo frontend/Caddyfile; fi; }

replicas_of() {
  local key v
  key="$(printf '%s' "$1" | tr '[:lower:]' '[:upper:]')_REPLICAS"
  v="${!key:-$(env_file_value "$key")}"
  v="${v:-1}"
  [[ "$v" =~ ^[1-8]$ ]] || die "$key in $ENV_FILE is '$v': 1 to 8 instances"
  echo "$v"
}

instance_name() { if [ "$2" = 1 ]; then echo "$1"; else echo "$1-$2"; fi; }

app_instances() {
  local s i
  for s in $APP_ROLE_SERVICES; do
    if has_fleet; then
      for i in $(seq 1 "$(replicas_of "$s")"); do instance_name "$s" "$i"; done
    else
      echo "$s"
    fi
  done | tr '\n' ' '
}

write_replicas() {
  local surge="${1:-}" s n f
  local -a counts=() files=()
  for s in $APP_ROLE_SERVICES; do
    n="$(replicas_of "$s")"
    if [ "$s" = "$surge" ] && [ "$n" = 1 ]; then n=2; fi
    counts+=("$s=$n")
  done
  while IFS= read -r f; do [ -z "$f" ] || files+=(-f "$f"); done < <(compose_files | tr ':' '\n')
  python3 scripts/fleet/replicas.py --docker "${DOCKER[*]}" --project-directory . "${files[@]}" --out "$REPLICAS_FILE" "${counts[@]}" >/dev/null \
    || die "scripts/fleet/replicas.py couldn't write $REPLICAS_FILE (its words above). nothing was changed. ROLL=off and all *_REPLICAS at 1 deploy without it"
  COMPOSE_FILE="$(compose_files):$REPLICAS_FILE"
  export COMPOSE_FILE
}

use_replicas() {
  local s any=0
  for s in $APP_ROLE_SERVICES; do [ "$(replicas_of "$s")" = 1 ] || any=1; done
  if ! has_fleet; then
    [ "$any" = 0 ] || die "*_REPLICAS above 1 in $ENV_FILE need fleet to route and drain them, and this hub has none (COMPOSE_FILE has no fleet/hub.yml). set them back to 1, or COMPOSE_FILE=docker-compose.yml:fleet/hub.yml"
    rm -f "$REPLICAS_FILE"
    return 0
  fi
  if ! have python3; then
    [ "$any" = 0 ] || die "*_REPLICAS above 1 need python3 here (scripts/fleet/replicas.py writes their compose services)"
    return 0
  fi
  write_replicas
}

fleet_url() {
  local ip
  ip="$(env_file_value HUB_WG_IP)"
  printf '%s' "${FLEET_URL:-http://${ip:-10.66.0.1}:4400}"
}

FLEET_REPLY="${TMPDIR:-/tmp}/slop-deploy-fleet.$$"

fleet_post() {
  local token code
  token="$(env_file_value OPS_TOKEN)"
  : > "$FLEET_REPLY"
  code="$(printf 'header = "Authorization: Bearer %s"\n' "$token" \
    | curl -s --max-time 30 --config - -X POST -H 'Content-Type: application/json' --data "$2" -o "$FLEET_REPLY" -w '%{http_code}' "$(fleet_url)$1" 2>/dev/null)" || true
  [[ "$code" =~ ^[1-5][0-9][0-9]$ ]] || code=000
  echo "$code"
}

hub_count() { fleet_post /hub/replicas "$(printf '{"service":"%s","n":%s}' "$1" "$2")"; }

fleet_reason() { sed -n 's/.*"error":[[:space:]]*"\([^"]*\)".*/\1/p' "$FLEET_REPLY" 2>/dev/null | head -n 1; }

write_roll() {
  local tmp
  tmp="$(mktemp "${ROLL_FILE}.XXXXXX" 2>/dev/null)" || return 0
  printf '{"machine":"hub","service":"%s","k":%s,"n":%s,"phase":"%s","instance":%s,"since":%s}\n' "$1" "$2" "$3" "$4" "$5" "$(date +%s)" > "$tmp"
  chmod 644 "$tmp"
  mv -f "$tmp" "$ROLL_FILE"
}

roll_body() {
  local from to
  from="$("${DOCKER[@]}" inspect -f '{{.Config.Image}}' "$(instance_name "$2" "$3")" 2>/dev/null || true)"
  from="${from##*:}"
  to="${TAG:-}"
  [[ "$from" =~ ^[A-Za-z0-9._-]{1,64}$ ]] || from=""
  [[ "$to" =~ ^[A-Za-z0-9._-]{1,64}$ ]] || to=""
  printf '{"roll":"%s","service":"%s","i":%s,"k":%s,"n":%s,"phase":"%s"%s%s}' "$1" "$2" "$3" "$4" "$5" "$6" \
    "${from:+,\"from\":\"$from\"}" "${to:+,\"to\":\"$to\"}"
}

fleet_down() {
  die "fleet isn't answering on $(fleet_url) ($1). nothing was restarted. ROLL=off ./scripts/deploy.sh ${ORIGINAL_ARGS[*]:-api} swaps all at once without it"
}

hub_drain() {
  local body="$1" once="${2:-}" code deadline
  deadline=$(( $(date +%s) + ROLL_WAIT ))
  while :; do
    code="$(fleet_post /hub/roll "$body")"
    case "$code" in
      200) return 0 ;;
      409)
        [ -z "$once" ] || return 1
        if [[ "$(fleet_reason)" == *"isn't registered"* ]] && [[ "$body" == *'"removing"'* ]]; then return 0; fi
        [ "$(date +%s)" -lt "$deadline" ] || die "fleet kept refusing the drain for ${ROLL_WAIT}s: $(fleet_reason). the instance wasn't restarted"
        note "fleet says wait: $(fleet_reason)"
        sleep "$ROLL_RETRY" ;;
      000) fleet_down "no answer" ;;
      401) die "fleet refused the hub's OPS_TOKEN on /hub/roll. nothing was restarted" ;;
      *) die "fleet refused the roll ($code $(fleet_reason)). nothing was restarted" ;;
    esac
  done
}

hub_done() {
  local code deadline
  deadline=$(( $(date +%s) + 60 ))
  while :; do
    code="$(fleet_post /hub/roll "$1")"
    case "$code" in
      200) return 0 ;;
      000|5*) [ "$(date +%s)" -lt "$deadline" ] || return 1; sleep "$ROLL_RETRY" ;;
      *) note "fleet: $(fleet_reason)"; return 1 ;;
    esac
  done
}

wait_instance() {
  local c="$1" status health restarts code base="" settled="" deadline
  deadline=$(( $(date +%s) + ROLL_READY ))
  while :; do
    read -r status health restarts code <<< "$(container_state "$c")"
    [ -n "$base" ] || base="$restarts"
    if [ "$status" = running ] && [ "$restarts" = "$base" ]; then
      [ "$health" != healthy ] || return 0
      [ "$health" != unhealthy ] || return 1
      if [ "$health" = none ]; then
        [ -n "$settled" ] || settled=$(( $(date +%s) + ROLL_SETTLE ))
        [ "$(date +%s)" -lt "$settled" ] || return 0
      fi
    elif [ "$status" != created ] && [ "$status" != restarting ]; then
      return 1
    fi
    [ "$(date +%s)" -lt "$deadline" ] || return 1
    sleep 1
  done
}

still_up() {
  local status health
  read -r status health _ <<< "$(container_state "$1")"
  [ "$status" = running ] && [ "$health" != unhealthy ]
}

recreate() {
  "${DOCKER[@]}" compose up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} --force-recreate "$@"
}

ROLL_FAILED=""
hub_roll_one() {
  local rid="$1" s="$2" i="$3" k="$4" n="$5" c old_id back body
  c="$(instance_name "$s" "$i")"
  old_id="$("${DOCKER[@]}" inspect -f '{{.Image}}' "$c" 2>/dev/null || true)"
  body="$(roll_body "$rid" "$s" "$i" "$k" "$n" restarting)"
  note "roll $s $k/$n restarting (instance $i)"
  write_roll "$s" "$k" "$n" restarting "$i"
  hub_drain "$body"
  if [ "$s" = api ]; then sleep "$ROLL_DRAIN_API"; else sleep "$ROLL_DRAIN"; fi
  if recreate "$c" && wait_instance "$c" && hub_done "${body/\"restarting\"/\"done\"}" && sleep "$ROLL_SOAK" && still_up "$c"; then
    write_roll "$s" "$k" "$n" done "$i"
    note "roll $s $k/$n done (instance $i)"
    return 0
  fi
  printf '\n'
  "${DOCKER[@]}" compose logs --no-log-prefix --tail 30 "$c" 2>/dev/null || true
  ROLL_FAILED="$c didn't come up on ${TAG:-the new image}"
  write_roll "$s" "$k" "$n" rolling-back "$i"
  if [ -n "$old_id" ]; then
    back="rollback-${old_id#sha256:}"
    back="${back:0:21}"
    "${DOCKER[@]}" tag "$old_id" "$(image_name api | sed "s/:[^:]*$/:$back/")"
    if TAG="$back" recreate "$c" && wait_instance "$c" && hub_done "${body/\"restarting\"/\"rolled-back\"}"; then
      write_roll "$s" "$k" "$n" rolled-back "$i"
      ROLL_FAILED="$ROLL_FAILED, so it went back to the image it ran before ($old_id) and the roll stopped. the other instances never left it"
      return 1
    fi
  fi
  "${DOCKER[@]}" stop -t "$STOP_SECS" "$c" >/dev/null 2>&1 || true
  write_roll "$s" "$k" "$n" failed "$i"
  ROLL_FAILED="$ROLL_FAILED, and not on the image before either: it is stopped and stays drained until its lease"
  return 1
}

free_mb() {
  if [ -n "${ROLL_FREE_MB:-}" ]; then echo "$ROLL_FREE_MB"; return 0; fi
  if [ "$OS" = linux ]; then awk '/^MemAvailable:/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0
  else mem_mb
  fi
}

remove_instance() {
  local rid="$1" s="$2" i="$3" k="$4" n="$5" c
  c="$(instance_name "$s" "$i")"
  note "removing $c ($k/$n)"
  write_roll "$s" "$k" "$n" removing "$i"
  hub_drain "$(roll_body "$rid" "$s" "$i" "$k" "$n" removing)"
  if [ "$s" = api ]; then sleep "$ROLL_DRAIN_API"; else sleep "$ROLL_DRAIN"; fi
  "${DOCKER[@]}" stop -t "$STOP_SECS" "$c" >/dev/null 2>&1 || true
  "${DOCKER[@]}" rm -f "$c" >/dev/null 2>&1 || true
}

surge_end() {
  remove_instance "$1" "$2" 2 1 1
  [ "$(hub_count "$2" 1)" = 200 ] || warn "fleet didn't take $2 back to 1 instance: it keeps checking $2-2 until it restarts"
  write_replicas
}

roll_service() {
  local s="$1" n i k rid c code status
  local -a fresh=() running=()
  n="$(replicas_of "$s")"
  rid="hub-$s-$(date +%s)"
  for i in $(seq 1 "$n"); do
    c="$(instance_name "$s" "$i")"
    read -r status _ <<< "$(container_state "$c")"
    if [ "$status" = running ]; then running+=("$i"); else fresh+=("$c"); fi
  done
  if [ ${#fresh[@]} -gt 0 ]; then
    say "starting ${fresh[*]}"
    "${DOCKER[@]}" compose up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} "${fresh[@]}"
    for c in "${fresh[@]}"; do wait_instance "$c" || swap_failed "$c" "$c didn't come up"; done
  fi
  [ ${#running[@]} -gt 0 ] || return 0
  say "rolling $s, one instance at a time (${#running[@]} of them)"
  if [ "$n" = 1 ] && ! hub_drain "$(roll_body "$rid" "$s" 1 1 1 restarting)" once; then
    if [ "$(free_mb)" -lt "$SURGE_MIN_MB" ]; then
      warn "only $(free_mb)MB free, under ${SURGE_MIN_MB}MB: no second $s for the roll. $s restarts in place, a few seconds without it"
      recreate "$s"
      return 0
    fi
    note "fleet won't drain the only $s ($(fleet_reason)): a second one carries it for the roll"
    code="$(hub_count "$s" 2)"
    if [ "$code" != 200 ]; then
      warn "fleet answered $code to /hub/replicas: $s restarts in place"
      recreate "$s"
      return 0
    fi
    write_replicas "$s"
    "${DOCKER[@]}" compose up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} "$s-2"
    if ! wait_instance "$s-2" || { [ "$s" = api ] && ! hub_done "$(roll_body "$rid" api 2 1 1 done)"; }; then
      "${DOCKER[@]}" compose logs --no-log-prefix --tail 30 "$s-2" 2>/dev/null || true
      "${DOCKER[@]}" rm -f "$s-2" >/dev/null 2>&1 || true
      hub_count "$s" 1 >/dev/null
      write_replicas
      die "the second $s didn't come up on ${TAG:-the new image} (its log above). nothing else was touched"
    fi
    if ! hub_roll_one "$rid" "$s" 1 1 1; then surge_end "$rid" "$s"; die "roll stopped: $ROLL_FAILED"; fi
    surge_end "$rid" "$s"
    return 0
  fi
  k=0
  for i in "${running[@]}"; do
    k=$((k + 1))
    hub_roll_one "$rid" "$s" "$i" "$k" "${#running[@]}" || die "roll stopped: $ROLL_FAILED"
  done
}

remove_extra() {
  local s n i c rid k
  for s in $APP_ROLE_SERVICES; do
    n="$(replicas_of "$s")"
    rid="hub-$s-$(date +%s)"
    k=0
    for i in 8 7 6 5 4 3 2; do
      [ "$i" -gt "$n" ] || continue
      c="$(instance_name "$s" "$i")"
      "${DOCKER[@]}" inspect "$c" >/dev/null 2>&1 || continue
      k=$((k + 1))
      remove_instance "$rid" "$s" "$i" "$k" "$k"
    done
  done
}

wait_fleet() {
  local deadline=$(( $(date +%s) + ${FLEET_WAIT:-60} ))
  while [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$(fleet_url)/health" 2>/dev/null || true)" != 200 ]; do
    [ "$(date +%s)" -lt "$deadline" ] || die "fleet didn't answer on $(fleet_url)/health within ${FLEET_WAIT:-60}s of its restart. nothing else was rolled. ROLL=off ./scripts/deploy.sh ${ORIGINAL_ARGS[*]:-api} swaps without it"
    sleep 1
  done
}

roll_app() {
  local code
  if [ "${ROLL:-on}" = off ] || ! has_fleet; then
    if [ "${ROLL:-on}" = off ]; then
      warn "ROLL=off: api, chat, events and agent are swapped all at once, with no drain"
    else
      warn "no fleet here (COMPOSE_FILE has no fleet/hub.yml), so nothing drains: api, chat, events and agent are swapped all at once"
    fi
    local -a apps=()
    read -r -a apps <<< "$(app_instances)"
    say "swapping the api, chat, events and agent containers"
    "${DOCKER[@]}" compose up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} "${apps[@]}" agent
    return 0
  fi
  if [ "${IMAGES_MODE:-0}" = 1 ] && [[ " ${TARGETS[*]:-} " != *" frontend "* ]]; then
    build_one pages
    image_current pages || redeploy_frontend
  fi
  say "bringing fleet up to the new image first, so it knows /hub/roll"
  "${DOCKER[@]}" compose up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} fleet
  wait_fleet
  sync_caddy
  code="$(fleet_post /hub/kick '{}')"
  [ "$code" = 200 ] || fleet_down "/hub/kick answered $code"
  remove_extra
  local s
  for s in $APP_ROLE_SERVICES; do roll_service "$s"; done
  say "swapping the agent"
  "${DOCKER[@]}" compose up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} agent
  rm -f "$FLEET_REPLY"
}

redeploy_api() {
  build_one api
  if is_edge; then
    say "edge: api runs on the data node, so only fleet and the agent take the new image here"
    sync_caddy
    "${DOCKER[@]}" compose up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} fleet agent
    wait_fleet
  else
    "${DOCKER[@]}" compose up -d --no-deps --no-recreate s3
    roll_app
  fi
}

image_current() {
  local running wanted
  running="$("${DOCKER[@]}" inspect -f '{{.Image}}' "$1" 2>/dev/null || true)"
  wanted="$("${DOCKER[@]}" image inspect -f '{{.Id}}' "$(image_name "$1")" 2>/dev/null || true)"
  [ -n "$running" ] && [ "$running" = "$wanted" ]
}

voice_on() { [ -n "$(env_file_value VOICE_SECRET)" ]; }

up_voice() {
  if ! voice_on; then note "voice is off (no VOICE_SECRET in $ENV_FILE), leaving it alone"; return 0; fi
  say "bringing voice up to its new image (a swap drops every voice call; pages rejoin)"
  "${DOCKER[@]}" compose --profile voice up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} voice
}

STATS_HOST="stats.nodentity.xyz"

stats_closed() { [ -z "$(env_file_value STATS_GITHUB_CLIENT_ID)" ] || [ -z "$(env_file_value STATS_GITHUB_CLIENT_SECRET)" ] || [ -z "$(env_file_value STATS_GITHUB_ALLOWED_IDS)" ]; }

stats_github_bad() {
  local k
  for k in STATS_GITHUB_CLIENT_ID STATS_GITHUB_CLIENT_SECRET; do
    [ -n "$(env_file_value "$k")" ] || { echo "$k is empty"; return 0; }
  done
  env_file_value STATS_GITHUB_ALLOWED_IDS | grep -Eqx '[0-9]+(,[0-9]+)*' && return 1
  echo "STATS_GITHUB_ALLOWED_IDS is not a comma list of numbers"
}

refuse_bad_stats() {
  local why
  why="$(stats_github_bad)" || return 0
  die "the monitor is not started: $why in $ENV_FILE. https://$STATS_HOST signs in with github only, so a bad setting locks everyone out and drops every sign-in (docs/github-edit.md)"
}

stats_sign_in() {
  if stats_closed; then echo "sign-in closed until STATS_GITHUB_* are set"
  else echo "github sign-in"
  fi
}

check_stats_env() {
  local k raw
  local k
  for k in STATS_PUBLIC STATS_BASIC_AUTH_USER STATS_BASIC_AUTH_HASH STATS_USER STATS_PASSWORD; do
    [ -z "$(env_file_value "$k")" ] || note "$k in $ENV_FILE is not read any more: https://$STATS_HOST signs in with github only. the line can go"
  done
  if stats_closed; then
    warn "sign-in to https://$STATS_HOST is closed until STATS_GITHUB_CLIENT_ID, STATS_GITHUB_CLIENT_SECRET and STATS_GITHUB_ALLOWED_IDS are set in $ENV_FILE (docs/github-edit.md)"
  fi
  return 0
}

MONITOR_PROJECT="monitor"
MONITOR_CONTAINER="monitor"
APP_STATS_NETWORK="nodentity_stats"

monitor_compose() {
  local -a profile=()
  [ -z "$(env_file_value STATS_HTTPS_PORT)" ] || profile=(--profile tls)
  "${DOCKER[@]}" compose -p "$MONITOR_PROJECT" --env-file "$ENV_FILE" -f monitor/docker-compose.yml -f monitor/beside-app.yml ${profile[@]+"${profile[@]}"} "$@"
}

monitor_line() {
  local started
  started="$("${DOCKER[@]}" inspect -f '{{.State.Status}} since {{.State.StartedAt}}' "$MONITOR_CONTAINER" 2>/dev/null || true)"
  if [ -n "$started" ]; then echo "$MONITOR_CONTAINER $started, compose project $MONITOR_PROJECT. left alone by app deploys; ./scripts/deploy.sh stats deploys it"; return 0; fi
  echo "not running here. ./scripts/deploy.sh stats starts it (its own compose project, $MONITOR_PROJECT)"
}

wait_monitor() {
  local status health n=0
  while :; do
    read -r status health _ <<< "$(container_state "$MONITOR_CONTAINER")"
    if [ "$status" = running ] && [ "$health" = healthy ]; then note "$MONITOR_CONTAINER: running, healthy"; return 0; fi
    if [ "$n" -ge 30 ]; then
      monitor_compose logs --no-log-prefix --tail 30 monitor 2>/dev/null || true
      die "the monitor is $status / $health after 60s. above: its last 30 log lines. the app was not touched"
    fi
    sleep 2; n=$((n + 1))
  done
}

deploy_monitor() {
  refuse_bad_stats
  "${DOCKER[@]}" network inspect "$APP_STATS_NETWORK" >/dev/null 2>&1 \
    || die "no docker network $APP_STATS_NETWORK, which caddy reaches the monitor over: the app stack has never been up on this box. ./scripts/deploy.sh first"
  local port; port="$(env_file_value STATS_HTTPS_PORT)"
  say "deploying the monitor, compose project $MONITOR_PROJECT (https://$STATS_HOST, $(stats_sign_in)$([ -z "$port" ] || echo "; its own caddy on port $port"))"
  monitor_compose up -d --no-build
  wait_monitor
  allow_slots_runner
  [ -z "$port" ] || note "https://$STATS_HOST:$port answers without the app's caddy. cloudflare reaches it with an origin rule for $STATS_HOST to port $port, and the firewall needs tcp $port open (docs/metrics.md)"
}

allow_slots_runner() {
  local url hostport host port net="${MONITOR_PROJECT}_default" subnet n
  url="$(env_file_value SLOTS_RUNNER_URL)"
  [ -n "$url" ] && [ "$OS" = linux ] && have ufw && can_root || return 0
  as_root ufw status 2>/dev/null | grep -q '^Status: active' || return 0
  hostport="${url#*://}"; hostport="${hostport%%/*}"
  host="${hostport%:*}"; port="${hostport##*:}"
  if ! [[ "$host" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || ! [[ "$port" =~ ^[0-9]+$ ]]; then
    warn "SLOTS_RUNNER_URL is not http://<ipv4>:<port>, so ufw was not changed for the slots runner"
    return 0
  fi
  for n in $(as_root ufw status numbered 2>/dev/null | sed -n 's/^\[ *\([0-9][0-9]*\)\].*# stats-to-slots-runner[[:space:]]*$/\1/p' | sort -rn); do
    as_root ufw --force delete "$n" >/dev/null || warn "ufw would not delete rule $n (stats-to-slots-runner)"
  done
  for subnet in $("${DOCKER[@]}" network inspect -f '{{range .IPAM.Config}}{{.Subnet}} {{end}}' "$net" 2>/dev/null); do
    [[ "$subnet" == *:* ]] && continue
    if as_root ufw allow proto tcp from "$subnet" to "$host" port "$port" comment stats-to-slots-runner >/dev/null; then
      note "ufw allow $subnet ($net) to $host:$port, the slots runner"
    else
      warn "ufw would not take: sudo ufw allow proto tcp from $subnet to $host port $port"
    fi
  done
}

redeploy_stats() {
  say "applying the stats settings from $ENV_FILE: caddy and the agent"
  "${DOCKER[@]}" compose up -d --no-deps ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} frontend agent
  sync_caddy
}

target_pulls() {
  local t s need=" "
  for t in ${TARGETS[@]+"${TARGETS[@]}"}; do
    case "$t" in
      frontend) s="pages" ;;
      api|stats) s="api" ;;
      voice) if voice_on; then s="voice"; else s=""; fi ;;
      compose) if voice_on; then s="$APP_IMAGE_SERVICES"; else s="pages api"; fi ;;
      *) s="" ;;
    esac
    for s in $s; do
      case "$need" in *" $s "*) ;; *) need="$need$s " ;; esac
    done
  done
  printf '%s' "$need" | xargs
}

pull_targets() {
  [ "${IMAGES_MODE:-0}" = 1 ] || return 0
  local need s; need="$(target_pulls)"
  [ -n "$need" ] || return 0
  say "pulling every image first, so nothing changes unless all are here: $need"
  local -a pids=()
  for s in $need; do build_one "$s" & pids+=("$!"); done
  local p failed=0
  for p in "${pids[@]}"; do wait "$p" || failed=1; done
  [ "$failed" = 0 ] || die "not every image could be pulled (above), nothing changed"
}

time_to_change() {
  [[ "${SLOT_STOP_AT:-}" =~ ^[1-9][0-9]{0,11}$ ]] || return 0
  [ $((SLOT_STOP_AT - $(date +%s))) -ge 300 ] || die "too little time left before the runner stops this run, nothing changed"
}

redeploy_targets() {
  local t voice=0
  for t in ${TARGETS[@]+"${TARGETS[@]}"}; do
    case "$t" in
      frontend) redeploy_frontend; sync_caddy; purge_html_cache ;;
      api) redeploy_api ;;
      voice) ! voice_on || build_one voice ;;
      stats) build_one api; deploy_monitor; redeploy_stats ;;
      caddy) say "Caddyfile changed, bringing caddy up to it"; sync_caddy ;;
      cache) ! is_edge || sync_cache ;;
      compose) say "docker-compose.yml changed, applying it"; "${DOCKER[@]}" compose up -d ${UP_FLAGS[@]+"${UP_FLAGS[@]}"} ;;
    esac
    case "$t" in voice|compose) voice=1 ;; esac
  done
  [ "$voice" = 0 ] || up_voice
}

swapped_containers() {
  local t out=""
  for t in ${TARGETS[@]+"${TARGETS[@]}"}; do
    if is_edge; then
      case "$t" in
        frontend|caddy) out="$out frontend" ;;
        cache) out="$out cache" ;;
        api) out="$out fleet agent" ;;
        stats) out="$out frontend agent" ;;
        compose) out="$out frontend fleet agent" ;;
      esac
    else
      case "$t" in
        frontend) out="$out frontend" ;;
        api) out="$out $(app_instances) agent" ;;
        stats) out="$out frontend agent" ;;
        caddy) out="$out frontend" ;;
        compose) out="$out frontend $(app_instances) database redis s3 agent" ;;
      esac
    fi
    case "$t" in voice|compose) ! voice_on || out="$out voice" ;; esac
  done
  printf '%s\n' $out | awk 'NF && !seen[$0]++' | tr '\n' ' '
}

pull_repo() {
  have git || die "git not found"
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "this folder is not a git checkout, nothing to pull"
  git rev-parse --abbrev-ref --symbolic-full-name '@{u}' >/dev/null 2>&1 \
    || die "this branch has no upstream to pull from. on your machine: git push -u origin <branch>"
  local head; head="$(git rev-parse HEAD)"
  OLD_HEAD="${DEPLOY_PULLED_FROM:-$(last_deployed "$head")}"
  say "git pull --ff-only"
  git pull --ff-only || die "pull failed. local edits in the way? see: git status"
  GIT_TERMINAL_PROMPT=0 git fetch --tags --quiet origin 2>/dev/null || note "could not fetch the tags; the release may read older than it is"
  TAGS_FETCHED=1
  NEW_HEAD="$(git rev-parse HEAD)"
  if [ "$head" = "$NEW_HEAD" ]; then note "already up to date"; else note "$(git log --oneline "$head..$NEW_HEAD" | wc -l | tr -d ' ') new commit(s)"; fi
  if [ "$OLD_HEAD" != "$head" ]; then
    note "the last run that ended well deployed $(git rev-parse --short "$OLD_HEAD"), not $(git rev-parse --short "$head"): what changed since then counts too"
  fi
}

last_deployed() {
  local d=""
  [ ! -f "$DEPLOYED_FILE" ] || d="$(tr -d '[:space:]' < "$DEPLOYED_FILE")"
  if [ -n "$d" ] && git merge-base --is-ancestor "$d" HEAD 2>/dev/null; then echo "$d"
  else
    [ -z "$d" ] || note "$DEPLOYED_FILE says $d, which is not on this branch; going by HEAD instead" >&2
    echo "$1"
  fi
}

record_deployed() {
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || return 0
  git rev-parse HEAD > "$DEPLOYED_FILE" 2>/dev/null || true
}

pick_release() {
  RELEASE=""
  if [[ "${TAG:-}" =~ ^v[0-9]+$ ]]; then RELEASE="$TAG"; export RELEASE; return 0; fi
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || return 0
  if [ "${TAGS_FETCHED:-0}" = 0 ] && git remote get-url origin >/dev/null 2>&1; then
    GIT_TERMINAL_PROMPT=0 git fetch --tags --quiet origin 2>/dev/null || true
  fi
  local n; n="$(git tag --merged HEAD --list 'v[0-9]*' 2>/dev/null | grep -E '^v[0-9]+$' | sed 's/^v//' | sort -n | tail -n 1 || true)"
  [ -n "$n" ] || return 0
  RELEASE="v$n"
  local ic; ic="$(image_commit)"
  if [ -n "$ic" ] && ! git merge-base --is-ancestor "$ic" "v$n" 2>/dev/null; then RELEASE="v$n+$ic"; fi
  export RELEASE
}

release_commit() {
  local c=""
  if [[ "$RELEASE" =~ ^v[0-9]+$ ]]; then
    c="$(git rev-parse -q --verify "refs/tags/$RELEASE^{commit}" 2>/dev/null || true)"
    if [ -z "$c" ] && git remote get-url origin >/dev/null 2>&1; then
      GIT_TERMINAL_PROMPT=0 git fetch --quiet origin "refs/tags/$RELEASE:refs/tags/$RELEASE" 2>/dev/null || true
      c="$(git rev-parse -q --verify "refs/tags/$RELEASE^{commit}" 2>/dev/null || true)"
    fi
    [ -n "$c" ] || note "tag $RELEASE is not here, so its row has no commit. git fetch --tags fixes that" >&2
  else
    c="$(git rev-parse HEAD 2>/dev/null || true)"
  fi
  printf '%s' "$c"
}

RECORD_TIMEOUT="${RECORD_TIMEOUT:-120}"

record_release() {
  if [ -z "${RELEASE:-}" ]; then
    note "no release to record: no v<n> tag reaches HEAD (the action makes one per push to main it builds). /api/health says \"version\": null"
    return 0
  fi
  local commit out svc=api subject by applied code=0
  local -a limit=()
  commit="$(release_commit)"
  subject=""
  [ -z "$commit" ] || subject="$(git log -1 --format=%s "$commit" 2>/dev/null || true)"
  by="${SLOP_DEPLOYER:-$(git config user.name 2>/dev/null || true)}"
  by="${by:-${SUDO_USER:-${USER:-$(id -un 2>/dev/null || true)}}}"
  if is_edge; then svc=fleet; fi
  ! have timeout || limit=(timeout "$RECORD_TIMEOUT")
  out="$(${limit[@]+"${limit[@]}"} "${DOCKER[@]}" compose exec -T -e RUST_LOG=warn,api::schema=info -e DEPLOY_SUBJECT="$subject" -e DEPLOYED_BY="$by" "$svc" api release "$RELEASE" "$commit" 2>&1)" || code=$?
  applied="$(printf '%s\n' "$out" | sed -n 's/^.*\] migration \([A-Za-z0-9._-]*\) applied$/\1/p' | paste -sd ' ' -)"
  if [ -n "$applied" ]; then
    note "migrations applied by the release step: $applied"
  elif [ "$code" = 0 ]; then
    note "migrations applied by the release step: none"
  fi
  if [ "$code" = 0 ]; then
    case "$out" in
      *"already recorded"*) note "release $RELEASE ${commit:0:8} is already the newest row: nothing added" ;;
      *) note "release $RELEASE ${commit:0:8} recorded: what /api/health says under \"version\"" ;;
    esac
    return 0
  fi
  [ "$code" != 124 ] || out="no answer in ${RECORD_TIMEOUT}s: postgres did not answer, or a migration is still running"
  {
    printf '\n################################################################\n'
    printf 'WARN: RELEASE %s WAS NOT RECORDED. the deploy itself is fine and stays.\n' "$RELEASE"
    printf 'why: %s\n' "$(printf '%s' "${out:-no output, exit $code}" | tail -n 3 | tr '\n' ' ')"
    printf '/api/health, the stats main box and the deploy log keep the release before.\n'
    printf 'record it by hand here:  ./scripts/deploy.sh release %s\n' "$RELEASE"
    printf '################################################################\n'
  } >&2
  return 1
}

record_only() {
  pick_docker_cmd
  RELEASE="$RECORD_ARG"
  local svc=api; if is_edge; then svc=fleet; fi
  [ -n "$("${DOCKER[@]}" compose ps -q "$svc" 2>/dev/null)" ] || die "the $svc container is not up here, so nothing can record. run this on the box that runs it"
  record_release
}

reexec_if_updated() {
  [ -z "${DEPLOY_REEXEC:-}" ] || return 0
  [ -n "$(git diff --name-only "$OLD_HEAD" "$NEW_HEAD" -- scripts/deploy.sh)" ] || return 0
  say "deploy.sh itself changed in the pull, continuing with the new one"
  DEPLOY_REEXEC=1 DEPLOY_PULLED_FROM="$OLD_HEAD" exec bash ./scripts/deploy.sh ${ORIGINAL_ARGS[@]+"${ORIGINAL_ARGS[@]}"}
}

changed_services() {
  git diff --name-only "$1" "$2" | while IFS= read -r f; do
    case "$f" in
      Cargo.toml|Cargo.lock|.dockerignore) printf 'api\nvoice\n' ;;
      frontend/.dockerignore) echo frontend ;;
      api/*) echo api ;;
      voice/*) echo voice ;;
      frontend/Caddyfile|frontend/Caddyfile.edge|frontend/maintenance.html) echo caddy ;;
      frontend/edge-cache/*) echo cache ;;
      frontend/*) echo frontend ;;
      docker-compose.yml) echo compose ;;
      monitor/*) echo monitor ;;
    esac
  done | sort -u
}

cache_only() {
  pick_docker_cmd
  if ! is_edge; then
    note "no edge cache here (COMPOSE_FILE has no fleet/edge.yml)"
    return 0
  fi
  time_to_change
  sync_cache
  [ "$CACHE_SWAPPED" = 0 ] || check_swapped cache
}

passwd_account() {
  pick_docker_cmd
  [ -n "$("${DOCKER[@]}" compose ps -q api 2>/dev/null)" ] || die "the api container is not up. ./scripts/deploy.sh first"
  "${DOCKER[@]}" compose exec -T -e RUST_LOG=warn api api passwd "$1"
}

usage() {
  local B="" N=""
  if [ -t 1 ]; then
    B="$(tput bold 2>/dev/null || printf '\033[1m')"
    N="$(tput sgr0 2>/dev/null || printf '\033[0m')"
  fi
  cat <<EOF
${B}usage:${N} ./scripts/deploy.sh [--pull] [--prune-deploy] [--build | --images [TAG]] [PUBLIC_IP] [frontend|api|voice|stats ...]
       ./scripts/deploy.sh passwd <name>
       ./scripts/deploy.sh prune
       ./scripts/deploy.sh cache                       the edge cache only: nginx takes its settings file, if it runs another one
       ./scripts/deploy.sh release v<n>                the deploy log only: one row for the live release, none if it is already the newest
       ./scripts/deploy.sh admin [deploy|status|logs|role]   the admin site, its own compose project (docs/admin.md)

${B}what to deploy${N}
  ${B}(nothing named)${N}           full deploy: machine setup, every image, docker compose up
  ${B}frontend api voice${N}
                            just these: get (or build) their image, swap their containers (chat, events
                            and agent move with api), then check them: running and healthy, or exit non-zero
  ${B}stats${N}                     the monitor's deploy, and the only one that touches it: bring the monitor (compose
                            project monitor) to the api image and STATS_* from .env, then caddy and the agent
                            (open websockets drop when caddy is recreated, browsers reconnect).
                            https://stats.nodentity.xyz (docs/metrics.md)
  ${B}PUBLIC_IP${N}                 use this ip (full deploy only). otherwise: \$PUBLIC_IP > .env > auto-detect

${B}where the images come from${N}
  by default nothing is compiled here. the three images come from the registry the git remote implies
  (github.com/<you>/… → ghcr.io/<you>/; IMAGES= in .env or the environment to say otherwise), tagged
  with the last commit that touched what they are built from (./image-paths: api/ voice/ frontend/
  Cargo.* …; docs and this script do not count): what the github action pushes, and what ./scripts/ship.sh
  tags with. an image already here under that name (./scripts/ship.sh --to sent it) is used as is. no 4 GB
  floor, no swapfile: a 1 GB box runs it.
  ${B}--images [TAG]${N}            the default, with a tag of your choosing: a release (v12; the action tags every
                            image with its v<n>), or the one ./scripts/ship.sh --to printed
  ${B}--build${N}                   compile the images here instead: an hour on a small machine, 4 GB of ram,
                            8 GB of disk. for a laptop with uncommitted changes, or a box with no registry

${B}flags${N}
  ${B}--pull${N}                    git pull --ff-only first. with no services named, redeploy what changed
                            since the last run that ended well (.deployed), so a --pull that
                            failed halfway is retried whole by the next one
  ${B}--prune-deploy${N}            first give the disk back what it can spare, then deploy as asked:
                            docker's build cache (every project's on this machine; each comes
                            back on its next build), untagged images, images no container has,
                            the journal's archives, rotated logs, live logs past 50MB (cut to
                            nothing) and apt's cache. for the box that says "only 2664MB free".
                            volumes, containers and the swapfile stay; so do the lines since boot

${B}other${N}
  ${B}passwd <name>${N}             print a new random password for that account. the only reset there is
  ${B}prune${N}                     check health, then drop old nodentity-<x> image tags (keeps what runs and the
                            one before it) and dangling images. every deploy that redeploys does this
                            after its health check. PRUNE_DRY_RUN=1 only prints what would go
  ${B}-h, --help${N}                this

${B}notes${N}
  api with fleet (COMPOSE_FILE=docker-compose.yml:fleet/hub.yml in .env) rolls: pages, fleet, then api, chat,
  events one instance at a time (fleet drains it, it comes back on the new image, fleet sees it healthy,
  then the next; a lone instance gets a second one beside it for its turn), then the agent. one that doesn't come
  back goes back to the image it ran before and the deploy stops. API_REPLICAS CHAT_REPLICAS EVENTS_REPLICAS
  in .env (1 to 8, default 1) run more on this box, and need fleet. ROLL=off ./scripts/deploy.sh api
  swaps them all at once. docs/rolling-deploys.md
  voice = the voice channels: the nodentity-voice image under the compose profile voice, media on udp 7883. on only
  with VOICE_SECRET in .env (docs/voice.md); without it voice is skipped. a full deploy, voice, or a changed
  docker-compose.yml brings it to the new image, which drops every voice call.
  stats = https://stats.nodentity.xyz, the monitor page behind github sign-in (STATS_GITHUB_* in .env; unset,
  sign-in is closed): the api image as its own compose project, monitor
  (monitor/docker-compose.yml + monitor/beside-app.yml). every /api/monitor* answer needs the session cookie.
  the agent (the box's own numbers, /api/metrics) runs on every box.
  $MONITOR_RULE.
  new knobs from .env.example are appended to .env with their defaults on every run
  (also a --pull that finds nothing to redeploy). passwd touches nothing.
  every run that ends well records its release (the highest v<n> tag reaching HEAD, the action's
  number for that push) in the database; /api/health says it under "version".
EOF
}

parse_args() {
  IP_ARG=""; PULL=0; PRUNE=0; IMAGES_MODE=0; BUILD_MODE=0; TAG="${TAG:-}"; TARGETS=(); PASSWD_NAME=""; PRUNE_ONLY=0; CACHE_ONLY=0; RECORD_ONLY=0; RECORD_ARG=""
  local a want_name=0 want_tag=0 want_release=0
  for a in "$@"; do
    if [ "$want_name" = 1 ]; then PASSWD_NAME="$a"; want_name=0; continue; fi
    if [ "$want_release" = 1 ]; then RECORD_ARG="$a"; want_release=0; continue; fi
    if [ "$want_tag" = 1 ]; then
      want_tag=0
      case "$a" in
        -*|frontend|api|voice|stats|pages|chat|events|agent|passwd|prune|cache|release) ;;
        *) if ! is_ipv4 "$a" && [[ "$a" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$ ]]; then TAG="$a"; continue; fi ;;
      esac
    fi
    case "$a" in
      -h|--help) usage; exit 0 ;;
      --pull) PULL=1 ;;
      --prune-deploy) PRUNE=1 ;;
      --images) IMAGES_MODE=1; want_tag=1 ;;
      --images=*) IMAGES_MODE=1; TAG="${a#--images=}" ;;
      --build) BUILD_MODE=1 ;;
      passwd) want_name=1 ;;
      prune) PRUNE_ONLY=1 ;;
      cache) CACHE_ONLY=1 ;;
      release) RECORD_ONLY=1; want_release=1 ;;
      frontend|api|voice|stats) TARGETS+=("$a") ;;
      pages) TARGETS+=("frontend") ;;
      chat|events|agent) TARGETS+=("api") ;;
      *)
        if is_ipv4 "$a"; then IP_ARG="$a"
        else die "don't know what '$a' is. services are: frontend api voice stats. see ./scripts/deploy.sh --help"
        fi ;;
    esac
  done
  if [ "$want_name" = 1 ]; then die "usage: ./scripts/deploy.sh passwd <name>"; fi
  if [ "$RECORD_ONLY" = 1 ]; then
    [[ "$RECORD_ARG" =~ ^v[1-9][0-9]{0,6}$ ]] || die "usage: ./scripts/deploy.sh release v<n>   (the release that is live, like v826)"
    if [ "$PULL" = 1 ] || [ "$PRUNE" = 1 ] || [ "$IMAGES_MODE" = 1 ] || [ "$BUILD_MODE" = 1 ] || [ -n "$IP_ARG" ] || [ ${#TARGETS[@]} -gt 0 ] || [ -n "$PASSWD_NAME" ] || [ "$PRUNE_ONLY" = 1 ]; then
      die "release goes alone: ./scripts/deploy.sh release $RECORD_ARG"
    fi
  fi
  if [ -n "$PASSWD_NAME" ] && { [ "$PULL" = 1 ] || [ "$PRUNE" = 1 ] || [ "$IMAGES_MODE" = 1 ] || [ "$BUILD_MODE" = 1 ] || [ -n "$IP_ARG" ] || [ ${#TARGETS[@]} -gt 0 ]; }; then
    die "passwd goes alone: ./scripts/deploy.sh passwd $PASSWD_NAME"
  fi
  if [ "$PRUNE_ONLY" = 1 ] && { [ "$PULL" = 1 ] || [ "$PRUNE" = 1 ] || [ "$IMAGES_MODE" = 1 ] || [ "$BUILD_MODE" = 1 ] || [ -n "$IP_ARG" ] || [ ${#TARGETS[@]} -gt 0 ] || [ -n "$PASSWD_NAME" ]; }; then
    die "prune goes alone: ./scripts/deploy.sh prune"
  fi
  if [ "$CACHE_ONLY" = 1 ] && [ $# -ne 1 ]; then die "cache goes alone: ./scripts/deploy.sh cache"; fi
  if [ "$IMAGES_MODE" = 1 ] && [ "$BUILD_MODE" = 1 ]; then die "--images and --build: pick one"; fi
  if [ -n "$IP_ARG" ] && [ ${#TARGETS[@]} -gt 0 ]; then
    die "changing the ip touches the cert, caddy and voice. run a full deploy: ./scripts/deploy.sh $IP_ARG"
  fi
}

load_public_ip_from_env() {
  PUBLIC_IP="${PUBLIC_IP:-$(env_file_value PUBLIC_IP)}"
  is_ipv4 "${PUBLIC_IP:-}" || die "no PUBLIC_IP in $ENV_FILE. run a full deploy first: ./scripts/deploy.sh"
  export PUBLIC_IP
}

decide_mode() {
  [ "$BUILD_MODE" = 1 ] || IMAGES_MODE=1
}

registry_from_remote() {
  local url owner
  url="$(git remote get-url origin 2>/dev/null || true)"
  owner="$(printf '%s' "$url" | sed -E 's#^(https://github\.com/|git@github\.com:)([^/]+)/.*$#\2#' | tr '[:upper:]' '[:lower:]')"
  [ -n "$owner" ] && [ "$owner" != "$(printf '%s' "$url" | tr '[:upper:]' '[:lower:]')" ] || return 1
  printf 'ghcr.io/%s/' "$owner"
}

IMAGE_PATHSPECS=()
load_image_paths() {
  [ ${#IMAGE_PATHSPECS[@]} -eq 0 ] || return 0
  local p
  while IFS= read -r p; do IMAGE_PATHSPECS+=("$p"); done < <(tr -d '\r' < image-paths 2>/dev/null | sed -E 's/[[:space:]]+$//' | grep -Ev '^[[:space:]]*(#|$)' || true)
}

image_commit() {
  load_image_paths
  [ ${#IMAGE_PATHSPECS[@]} -gt 0 ] || return 0
  git log -1 --format=%h --abbrev=7 -- "${IMAGE_PATHSPECS[@]}" 2>/dev/null || true
}

images_dirty() {
  load_image_paths
  [ ${#IMAGE_PATHSPECS[@]} -gt 0 ] && [ -n "$(git status --porcelain -- "${IMAGE_PATHSPECS[@]}" 2>/dev/null)" ]
}

is_shallow() { [ "$(git rev-parse --is-shallow-repository 2>/dev/null)" = true ]; }

resolve_images() {
  [ -z "${IMAGES_RESOLVED:-}" ] || return 0
  IMAGES="${IMAGES:-$(env_file_value IMAGES)}"
  if [ -z "$IMAGES" ]; then
    IMAGES="$(registry_from_remote || true)"
    [ -n "$IMAGES" ] || die "cannot tell where the images live: the git remote is not on github. put IMAGES=<registry>/<owner>/ in $ENV_FILE, or build here:  ./scripts/deploy.sh --build ${ORIGINAL_ARGS[*]:-}"
  fi
  IMAGES="${IMAGES%/}/"
  if [ -z "$TAG" ]; then
    ! is_shallow || die "this is a shallow checkout, so the commit the images are named after cannot be found. once:  git fetch --unshallow"
    TAG="$(image_commit)"
    [ -n "$TAG" ] || die "cannot tell which images: not a git checkout. name them:  ./scripts/deploy.sh --images <tag>"
    ! images_dirty || warn "api/ voice/ frontend/ or Cargo.* have uncommitted edits: the images for $TAG are the commit's, not this tree's. ./scripts/deploy.sh --build compiles this tree"
  fi
  PULL_PLATFORM=""
  case "$(uname -m)" in
    x86_64|amd64) ;;
    *) PULL_PLATFORM=linux/amd64
       note "this machine is $(uname -m); the images are linux/amd64 and will run under emulation. ./scripts/deploy.sh --build makes native ones" ;;
  esac
  export IMAGES TAG
  UP_FLAGS=(--no-build)
  IMAGES_RESOLVED=1
}

setup_images_mode() {
  resolve_images
  set_env_key IMAGES "$IMAGES"
  set_env_key TAG "$TAG"
  say "images: ${IMAGES}nodentity-<x>:$TAG   (nothing is built here; ./scripts/deploy.sh --build would. written to $ENV_FILE for a compose by hand)"
}

setup_build_mode() {
  export IMAGES="" TAG=""
}

http_code() { curl -k -s -o /dev/null -w '%{http_code}' --max-time 5 "$1" 2>/dev/null || true; }

wait_for_health() {
  local url="https://${PUBLIC_IP}${HEALTH_PATH}" local_url="https://127.0.0.1${HEALTH_PATH}"
  local deadline code local_code
  say "waiting up to ${HEALTH_TIMEOUT}s for ${url} to answer 200"
  deadline=$(( $(date +%s) + HEALTH_TIMEOUT ))
  local started; started="$(date +%s)"
  while :; do
    code="$(http_code "$url")"
    if [ "$code" = "200" ]; then printf '\n'; note "healthy: HTTP 200 from $url"; return 0; fi
    if [ $(( $(date +%s) - started )) -ge 30 ] && [ "$(http_code "$local_url")" = "200" ]; then break; fi
    if [ "$(date +%s)" -ge "$deadline" ]; then break; fi
    printf '.'
    sleep 3
  done
  printf '\n'
  local_code="$(http_code "$local_url")"
  if [ "$local_code" = "200" ]; then
    warn "the stack answers on 127.0.0.1 but not on ${PUBLIC_IP} from this machine (last: HTTP ${code})."
    note "Normal on clouds that NAT the public ip (AWS/GCP). Try it from your browser; if that fails,"
    note "check the cloud firewall and that PUBLIC_IP is right (./scripts/deploy.sh <ip> to change it)."
    note "On a home lan this means PUBLIC_IP is the router's wan ip: the pages load, but voice stays"
    note "silent for everyone on the lan. Use the lan ip instead: ./scripts/deploy.sh <lan ip>"
    return 0
  fi
  warn "no 200 from ${url} after ${HEALTH_TIMEOUT}s (last: HTTP ${code}; 000 = no connection)."
  note "look at:  ${DOCKER[*]} compose logs api frontend certs"
  return 1
}

show_result() {
  local ok="$1"
  say "containers"
  "${DOCKER[@]}" compose ps || true
  cat <<EOF

########################################################################
#
#   OPEN IN A BROWSER:   https://${PUBLIC_IP}/
#
########################################################################

  The cert is self-signed, so the browser warns. Click "Advanced" ->
  "Proceed to ${PUBLIC_IP} (unsafe)". Microphone only works on https, so this
  warning is expected. The site works after you proceed.

  Logs:         ${DOCKER[*]} compose logs -f api
  Health:       https://${PUBLIC_IP}/api/health     errors from the pages: https://${PUBLIC_IP}/admin  (ADMIN_NAMES in .env)
  Stats:        https://$STATS_HOST   $(stats_sign_in) (STATS_GITHUB_* in .env)
  Env name:     ${ENV_NAME:-unnamed}       (ENV_NAME in .env; in every health answer and stored error)   release: ${RELEASE:-none}   build: ${BUILD:-dev}
  Accounts:     optional, https://${PUBLIC_IP}/signup     forgot one: ./scripts/deploy.sh passwd <name>
  Monitor:      $(monitor_line)
  Stop:         ${DOCKER[*]} compose down        (add -v to also drop every volume: database, s3, certs; the monitor keeps running and reports the box down)
  Change ip:    ./scripts/deploy.sh 1.2.3.4
  Update:       ./scripts/deploy.sh --pull               (or: ./scripts/deploy.sh api)
EOF
  if [ "$ok" -ne 1 ]; then
    printf '\n  NOTE: the health check did not pass; the url above may not work yet. Check the logs first.\n'
  fi
}

full_deploy() {
  ensure_curl
  pick_public_ip "$IP_ARG"
  ensure_docker
  pick_docker_cmd
  ensure_compose
  check_ports
  [ "$IMAGES_MODE" = 0 ] || resolve_images
  [ "$PRUNE" = 0 ] || prune_for_deploy
  check_disk
  ensure_swap
  pick_build_jobs
  open_firewall
  write_env
  pick_env_name
  ensure_db_password
  check_stats_env
  if [ "$IMAGES_MODE" = 1 ]; then setup_images_mode; else setup_build_mode; fi
  use_replicas
  compose_up
  purge_html_cache
  local ok=1
  wait_for_health || ok=0
  post_deploy_prune "$ok"
  show_result "$ok"
  if [ "$ok" -eq 1 ]; then record_deployed; record_release || true; fi
  [ "$ok" -eq 1 ]
}

partial_deploy() {
  ensure_curl
  load_public_ip_from_env
  pick_docker_cmd
  ensure_compose
  [ "$IMAGES_MODE" = 0 ] || resolve_images
  [ "$PRUNE" = 0 ] || prune_for_deploy
  check_disk
  ensure_swap
  pick_build_jobs
  time_to_change
  refresh_env
  ensure_db_password
  check_stats_env
  case " ${TARGETS[*]-} " in *" stats "*) refuse_bad_stats ;; esac
  pull_targets
  time_to_change
  if [ "$IMAGES_MODE" = 1 ]; then setup_images_mode; else setup_build_mode; fi
  use_replicas
  say "redeploying: ${TARGETS[*]}   (PUBLIC_IP=$PUBLIC_IP from $ENV_FILE, $([ "$IMAGES_MODE" = 1 ] && echo "images $IMAGES tag $TAG" || echo "building, BUILD=$BUILD"))"
  redeploy_targets
  local -a swapped=(); read -r -a swapped <<< "$(swapped_containers)" || true
  [ ${#swapped[@]} -eq 0 ] || check_swapped "${swapped[@]}"
  local ok=1
  wait_for_health || ok=0
  post_deploy_prune "$ok"
  say "containers"
  "${DOCKER[@]}" compose ps || true
  note "monitor: $(monitor_line)"
  if [ "$ok" -eq 1 ]; then record_deployed; record_release || true; note "done. https://${PUBLIC_IP}/   (release ${RELEASE:-none}, build $BUILD)"; fi
  [ "$ok" -eq 1 ]
}

prune_only() {
  ensure_curl
  load_public_ip_from_env
  pick_docker_cmd
  IMAGES="${IMAGES:-$(env_file_value IMAGES)}"
  [ -z "$IMAGES" ] || IMAGES="${IMAGES%/}/"
  TAG="${TAG:-$(env_file_value TAG)}"
  local ok=1
  wait_for_health || ok=0
  post_deploy_prune "$ok"
  [ "$ok" -eq 1 ]
}

pick_build() {
  if [ -n "${BUILD:-}" ]; then export BUILD; return 0; fi
  BUILD="$(image_commit)"
  BUILD="${BUILD:-dev}"
  if [ "$BUILD" != dev ] && images_dirty; then
    BUILD="$BUILD-dirty"
  fi
  export BUILD
}

main() {
  cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  [ -f docker-compose.yml ] || die "docker-compose.yml not found in the repo root"
  ORIGINAL_ARGS=("$@")
  parse_args "$@"
  decide_mode

  if [ -n "$PASSWD_NAME" ]; then
    passwd_account "$PASSWD_NAME"
    exit 0
  fi

  if [ "$PRUNE_ONLY" = 1 ]; then
    prune_only
    exit $?
  fi

  if [ "$CACHE_ONLY" = 1 ]; then
    cache_only
    exit $?
  fi

  if [ "$RECORD_ONLY" = 1 ]; then
    record_only
    exit $?
  fi

  if [ "$PULL" = 1 ]; then
    pull_repo
    reexec_if_updated
    if [ ${#TARGETS[@]} -eq 0 ] && [ "$IMAGES_MODE" = 0 ]; then
      if [ "$OLD_HEAD" = "$NEW_HEAD" ]; then
        say "nothing changed since the last deploy, nothing to redeploy"
        refresh_env
        [ "$PRUNE" = 0 ] || { pick_docker_cmd; prune_for_deploy; }
        exit 0
      fi
      local changed svc
      changed="$(changed_services "$OLD_HEAD" "$NEW_HEAD")"
      if grep -qx -e monitor -e api <<< "$changed"; then
        note "the monitor keeps its image and config through this: ./scripts/deploy.sh stats moves it, when you choose"
      fi
      for svc in frontend api voice caddy cache compose; do
        if grep -qx "$svc" <<< "$changed"; then TARGETS+=("$svc"); fi
      done
      if [ ${#TARGETS[@]} -eq 0 ]; then
        say "$(git rev-parse --short "$OLD_HEAD") -> $(git rev-parse --short "$NEW_HEAD") changed no service files (docs only?), nothing to redeploy"
        refresh_env
        if [ -f "$DEPLOYED_FILE" ] && [ "$(tr -d '[:space:]' < "$DEPLOYED_FILE")" = "$OLD_HEAD" ]; then record_deployed; fi
        [ "$PRUNE" = 0 ] || { pick_docker_cmd; prune_for_deploy; }
        exit 0
      fi
      note "changed: ${TARGETS[*]}"
    fi
  fi

  pick_build
  pick_release
  if [ ${#TARGETS[@]} -gt 0 ]; then
    partial_deploy
  else
    full_deploy
  fi
}

main "$@"; exit $?
