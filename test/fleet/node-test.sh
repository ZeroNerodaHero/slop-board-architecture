#!/usr/bin/env bash
# shellcheck disable=SC2016
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASS=0
FAIL=0
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
check() { local what="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$what"; else bad "$what"; fi; }
is_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }
refuse() { local what="$1"; shift; if "$@" >/dev/null 2>&1; then bad "$what"; else ok "$what"; fi; }

REAL_DOCKER="$(command -v docker || true)"
mkdir -p "$T/bin" "$T/node"
cat > "$T/bin/docker" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_LOG"
prev=""
envf=""
for a in "$@"; do
  if [ "$prev" = --env-file ]; then cp "$a" "$FAKE_ENV"; envf="$a"; fi
  prev="$a"
done
cname() { if [[ $1 =~ ^(api|chat|events)-([2-8])$ ]]; then echo "${BASH_REMATCH[1]}-node9-${BASH_REMATCH[2]}"; else echo "$1-node9"; fi; }
if [ -n "${FAKE_STATE:-}" ]; then
  S="$FAKE_STATE"
  case " $* " in
    *" up "*)
      tag="$(sed -n 's/^TAG=//p' "$envf")"; grace="$(sed -n 's/^DRAIN_GRACE=//p' "$envf")"
      printf 'env TAG=%s DRAIN_GRACE=%s\n' "$tag" "$grace" >> "$FAKE_LOG"
      if [[ " $* " == *" --force-recreate "* ]]; then
        n="${*: -1}"; c="$(cname "$n")"
        if [[ $tag == rollback-* ]]; then echo sha256:old > "$S/$c.image"; [ -e "$S/dead-$n" ] || rm -f "$S/unhealthy-$n"
        elif [ ! -e "$S/stale-$n" ]; then echo sha256:new > "$S/$c.image"; [ ! -e "$S/fail-$n" ] || touch "$S/unhealthy-$n"; fi
      fi
      exit 0 ;;
    " image inspect "*) echo sha256:new; exit 0 ;;
    " inspect "*)
      c="${*: -1}"; img="$(cat "$S/$c.image" 2>/dev/null || echo sha256:old)"
      case "$*" in
        *Config.Labels*) echo "$img h1" ;;
        *Config.Image*) echo "$img ghcr.io/o/nodentity-api:oldtag1" ;;
        *State.Status*) echo "running 0" ;;
        *"{{.Image}}"*) echo "$img" ;;
      esac
      exit 0 ;;
    " tag "*) exit 0 ;;
    " stop "*) [ ! -e "$S/slow-${*: -1}" ] || sleep 1; exit 0 ;;
    " rm "*) [ ! -e "$S/stuck-${*: -1}" ] || { echo "Error: device busy" >&2; exit 1; }; exit 0 ;;
  esac
fi
case " $* " in
  *" compose version "*) [ -z "${FAKE_NO_COMPOSE:-}" ] || exit 1; echo "Docker Compose version v2" ;;
  *" info "*) [ -z "${FAKE_NO_DAEMON:-}" ] || exit 1; echo 27 ;;
  *" config --services "*) printf '%s\n' api chat events agent agent-docker node-ctl ctl-docker database-replica redis-replica database redis s3 ;;
  *" config --no-interpolate "*) cat "$FAKE_CONFIG" ;;
  *" ps --all "*) for s in ${FAKE_PS:-}; do grep -qxF "rm -f $(cname "$s")" "$FAKE_LOG" && [ ! -e "${FAKE_STATE:-}/stuck-$(cname "$s")" ] && continue; printf '{"Service":"%s","Name":"%s","State":"running","Health":"healthy"}\n' "$s" "$(cname "$s")"; done ;;
  *" logs "*) echo "log line from the fake" ;;
  *" wait "*) echo "${FAKE_WAIT:-0}" ;;
esac
exit 0
SH
cat > "$T/bin/wg" <<'SH'
#!/usr/bin/env bash
printf 'peerkey\t%s\n' "$(( $(date +%s) - 7 ))"
SH
cat > "$T/bin/ss" <<'SH'
#!/usr/bin/env bash
[ -z "${FAKE_SS:-}" ] || printf '%s\n' "$FAKE_SS"
SH
chmod +x "$T/bin/docker" "$T/bin/wg" "$T/bin/ss"
cat > "$T/config.fake.json" <<'JSON'
{"name":"nodentity","services":{
"api":{"container_name":"api-${NODE_NAME:?}","image":"${IMAGES:-}nodentity-api:${TAG:-latest}","restart":"unless-stopped","stop_grace_period":"48s","environment":{"DATABASE_URL":"postgres://nodentity:${POSTGRES_PASSWORD:-}@${HUB_IP:?}:5432/nodentity","MACHINE_NAME":"${NODE_NAME:?}","PORT":"4000"},"ports":["${NODE_IP:?}:4000:4000"],"networks":{"default":null},"volumes":[{"type":"volume","source":"pages-data","target":"/srv","read_only":true}],"extra_hosts":["s3=${HUB_IP:?}"],"build":{"context":"."}},
"chat":{"container_name":"chat-${NODE_NAME:?}","image":"${IMAGES:-}nodentity-api:${TAG:-latest}","command":["chat"],"environment":{"PORT":"4100","REDIS_URL":"redis://${HUB_IP:?}:6379/0"},"ports":["${NODE_IP:?}:4100:4100"],"networks":{"default":null},"depends_on":{"api":{"condition":"service_healthy"}}},
"events":{"container_name":"events-${NODE_NAME:?}","image":"${IMAGES:-}nodentity-api:${TAG:-latest}","command":["events"],"environment":{"PORT":"4100"},"ports":["${NODE_IP:?}:4101:4100"],"networks":{"default":null}},
"agent":{"container_name":"agent-${NODE_NAME:?}","image":"${IMAGES:-}nodentity-api:${TAG:-latest}","environment":{"TIMINGS_FROM":"api=http://api:9300,chat=http://chat:9300","HEALTH_FROM":"chat=http://chat:4100/health","COUNTS_FROM":"events=http://events:4100/online,chat=http://chat:4100/online"},"networks":{"default":null,"agent-dock":null}}
}}
JSON
printf 'NODE_NAME=node9\nNODE_IP=10.66.0.9\nHUB_IP=10.66.0.1\nNODE_TRUSTED=no\nNODE_REPLICA=no\n' > "$T/node/pair.env"
printf 'secret\n' > "$T/node/node_secret"
printf 'opstoken\n' > "$T/node/ops_token"
mkdir -p "$T/node/secrets"
printf 'RATE_LIMITS=\n' > "$T/node/secrets/agent.env"

export SLOP_NODE_DIR="$T/node" SLOP_NODE_NO_SUDO=1 FAKE_LOG="$T/docker.log" FAKE_ENV="$T/env" SLOP_FLEET_PORT=1 FAKE_CONFIG="$T/config.fake.json"
export PATH="$T/bin:$PATH"
unset IMAGES TAG
node() { python3 -B "$ROOT/scripts/fleet/node.py" "$@"; }

paths=()
while IFS= read -r p; do paths+=("$p"); done < <(tr -d '\r' < "$ROOT/image-paths" | sed -E 's/[[:space:]]+$//' | grep -Ev '^[[:space:]]*(#|$)')
want_tag="$(git -C "$ROOT" log -1 --format=%h --abbrev=7 -- "${paths[@]}")"
owner="$(git -C "$ROOT" remote get-url origin | sed -E 's#^(https://github\.com/|git@github\.com:)([^/]+)/.*$#\2#' | tr '[:upper:]' '[:lower:]')"

echo "== images come from the registry, not docker hub"
out="$(node --status)"
check "status names the ghcr images and this checkout's image tag" sh -c "printf '%s' \"\$1\" | grep -qxF 'images ghcr.io/$owner/nodentity-<x>:$want_tag'" _ "$out"
check "status shows the tunnel handshake" sh -c "printf '%s' \"\$1\" | grep -q 'last handshake [0-9]*s ago'" _ "$out"
check "--start on a fresh node works" node --start
check "it starts agent, agent-docker, ctl-docker and node-ctl" grep -q 'up -d --no-deps --no-build agent agent-docker ctl-docker node-ctl$' "$T/docker.log"
check "without building anything" sh -c "! grep ' up ' '$T/docker.log' | grep -qv -- --no-build"
is_eq "compose gets the image registry" "$(awk -F= '$1 == "IMAGES" { print $2 }' "$T/env")" "ghcr.io/$owner/"
is_eq "and the image tag" "$(awk -F= '$1 == "TAG" { print $2 }' "$T/env")" "$want_tag"
is_eq "and what it runs is saved" "$(awk -F= '$1 == "NODE_SERVICES" { print $2 }' "$T/node/node.env")" "agent,agent-docker,ctl-docker,node-ctl"
is_eq "the registration node-ctl keeps sending is written beside it" "$(cat "$T/node/wanted/registration.json")" '{"services":["agent"]}'
check "readable only by root" sh -c "[ \"\$(stat -c %a '$T/node/wanted/registration.json' 2>/dev/null || stat -f %Lp '$T/node/wanted/registration.json')\" = 600 ]"
check "node-ctl mounts that directory read-only" python3 -B - "$ROOT/fleet/node.yml" <<'PY'
import re, sys
text = open(sys.argv[1]).read()
sys.exit(0 if re.search(r"source: \$\{NODE_DIR:-/etc/slop-node\}/wanted\n\s+target: /run/wanted\n\s+read_only: true\n\s+bind:\n\s+create_host_path: true\n", text) else 1)
PY

echo "== pinning the hub's tag"
check "--tag pins a tag" node --tag 54d0ff7
is_eq "the pin is saved" "$(awk -F= '$1 == "TAG" { print $2 }' "$T/node/node.env")" 54d0ff7
: > "$T/docker.log"
node --start >/dev/null 2>&1 || true
is_eq "and used" "$(awk -F= '$1 == "TAG" { print $2 }' "$T/env")" 54d0ff7
is_eq "TAG from the environment wins" "$(TAG=abc1234 node --status | awk '$1 == "images" { print $2 }')" "ghcr.io/$owner/nodentity-<x>:abc1234"
refuse "a tag that isn't a tag" node --tag 'x;rm -rf /'
check "--tag auto drops the pin" node --tag auto
refuse "so node.env has no TAG" grep -q '^TAG=' "$T/node/node.env"
check "--images pins a registry" node --images registry.example/me
is_eq "with the slash added" "$(node --status | awk '$1 == "images" { print $2 }')" "registry.example/me/nodentity-<x>:$want_tag"
node --images auto >/dev/null

echo "== docker problems are said plainly"
out="$(SLOP_DOCKER="$T/nope" node --start 2>&1 || true)"
check "no docker" sh -c "printf '%s' \"\$1\" | grep -q 'docker is not installed'" _ "$out"
out="$(FAKE_NO_COMPOSE=1 node --start 2>&1 || true)"
check "no compose plugin, with the debian package name" sh -c "printf '%s' \"\$1\" | grep -q 'debian: sudo apt-get install docker-compose'" _ "$out"
out="$(FAKE_NO_DAEMON=1 node --start 2>&1 || true)"
check "no daemon" sh -c "printf '%s' \"\$1\" | grep -q 'systemctl enable --now docker'" _ "$out"
refuse "and --start fails then" env FAKE_NO_DAEMON=1 python3 -B "$ROOT/scripts/fleet/node.py" --start

echo "== the manager's view"
check "an untrusted node can't start api" sh -c "! python3 -B '$ROOT/scripts/fleet/node.py' --services api"
check "rows: containers, health, and why api is off" env FAKE_PS="agent node-ctl" python3 -B - "$ROOT/scripts/fleet" <<'PY'
import sys
sys.path.insert(0, sys.argv[1])
import node
n = node.Node()
rows = {r["svc"]: r for r in node.manager_rows(n, False, n.defined(), n.container_rows())}
assert rows["agent"]["container"] == "agent-node9" and rows["agent"]["state"] == "running healthy", rows["agent"]
assert rows["api"]["container"] == "api-node9" and rows["api"]["state"] == "off", rows["api"]
assert rows["api"]["why"] == "trusted nodes only", rows["api"]
assert rows["agent-docker"]["state"] == "not running", rows["agent-docker"]
assert "database" not in rows
assert n.logs("agent") == ["log line from the fake"]
PY
check "the hub view says what trusted means" python3 -B - "$ROOT/scripts/fleet" <<'PY'
import sys
sys.path.insert(0, sys.argv[1])
import node
n = node.Node()
lines = node.hub_lines(n, node.kv_lines("name=node9\nip=10.66.0.9\ntrusted=no\nreplica=no\npriority=10\nhub_priority=100\n"))
assert "priority 10" in lines[0] and "trusted no" in lines[0], lines
assert any("--trusted" in l for l in lines[1:]), lines
old = node.hub_lines(n, node.kv_lines("name=node9\nip=10.66.0.9\ntrusted=yes\nreplica=no\n"))
assert len(old) == 1 and "slop-fleet-hub priority node9" in old[0], old
PY
check "restart recreates only that service" sh -c ": > '$T/docker.log' && python3 -B '$ROOT/scripts/fleet/node.py' --start >/dev/null && python3 -B - '$ROOT/scripts/fleet' <<'PY'
import sys
sys.path.insert(0, sys.argv[1])
import node
node.Node().restart('node-ctl')
PY
grep -q 'up -d --no-deps --no-build --force-recreate node-ctl$' '$T/docker.log'"
refuse "restart refuses a service that isn't on" python3 -B -c "import sys; sys.path.insert(0, '$ROOT/scripts/fleet'); import node; node.Node().restart('api')"
check "--stop-all forgets the registration, so node-ctl doesn't bring a stopped node back" sh -c "python3 -B '$ROOT/scripts/fleet/node.py' --stop-all >/dev/null 2>&1; [ ! -e '$T/node/wanted/registration.json' ]"
check "and --start writes it again" sh -c "python3 -B '$ROOT/scripts/fleet/node.py' --start >/dev/null 2>&1; [ -s '$T/node/wanted/registration.json' ]"

echo "== a trusted node"
cp "$T/node/pair.env" "$T/pair.untrusted"
sed -i.bak 's/^NODE_TRUSTED=no$/NODE_TRUSTED=yes/' "$T/node/pair.env"
printf 'POSTGRES_PASSWORD=p\n' > "$T/node/secrets/api.env"
printf 'POSTGRES_PASSWORD=p\n' > "$T/node/secrets/chat.env"
: > "$T/docker.log"
check "a trusted node starts api and chat" node --services api,chat
check "they come up with the rest" grep -q 'up -d --no-deps --no-build agent agent-docker api chat ctl-docker node-ctl$' "$T/docker.log"
node --services agent >/dev/null 2>&1 || true
cp "$T/pair.untrusted" "$T/node/pair.env"

echo "== replicas: the extra instances' compose services"
replicas() { python3 -B "$ROOT/scripts/fleet/replicas.py" "$@"; }
printf 'POSTGRES_PASSWORD=plantedPW4c1d9e\nNODE_NAME=node9\nNODE_IP=10.66.0.9\nHUB_IP=10.66.0.1\n' > "$T/planted.env"
check "replicas.py writes the node's file" replicas --node --project-directory "$ROOT" -f "$ROOT/docker-compose.yml" -f "$ROOT/fleet/node.yml" --env-file "$T/planted.env" --out "$T/replicas.json" api=3 chat=2 events=2
check "names, ports, labels and INSTANCE on every instance" python3 -B - "$T/replicas.json" <<'PY2'
import json, sys
doc = json.load(open(sys.argv[1]))
svc = doc["services"]
assert doc["x-generated-by"] == "scripts/fleet/replicas.py", doc.get("x-generated-by")
made = sorted(k for k, v in svc.items() if "container_name" in v)
assert made == ["api-2", "api-3", "chat-2", "events-2"], made
want = {"api-2": ("api", 2, 4012, 4000), "api-3": ("api", 3, 4013, 4000), "chat-2": ("chat", 2, 4022, 4100), "events-2": ("events", 2, 4032, 4100)}
for name, (role, i, port, inner) in want.items():
    s = svc[name]
    assert s["container_name"] == f"{role}-${{NODE_NAME:?}}-{i}", s["container_name"]
    assert s["ports"] == [f"${{NODE_IP:?}}:{port}:{inner}"], s["ports"]
    assert s["labels"] == {"slop.role": role, "slop.instance": str(i)}, s["labels"]
    assert s["environment"]["INSTANCE"] == str(i)
    assert "depends_on" not in s and "build" not in s, s.keys()
for role in ("api", "chat", "events"):
    s = svc[role]
    assert s["labels"] == {"slop.role": role, "slop.instance": "1"} and s["environment"] == {"INSTANCE": "1"}, s
    assert "ports" not in s and "container_name" not in s and "image" not in s, s
assert svc["api-2"]["image"] == "${IMAGES:-}nodentity-api:${TAG:-latest}", svc["api-2"]["image"]
assert svc["chat-2"]["command"] == ["chat"], svc["chat-2"].get("command")
PY2
check "no hostname: anywhere, so each instance keeps docker's own (A18)" sh -c "! grep -q '\"hostname\"' '$T/replicas.json'"
check "no secret in it: the planted password isn't there" sh -c "! grep -q plantedPW4c1d9e '$T/replicas.json'"
check "the agent hears every instance" python3 -B - "$T/replicas.json" <<'PY2'
import json, sys
e = json.load(open(sys.argv[1]))["services"]["agent"]["environment"]
t, h, c = e["TIMINGS_FROM"].split(","), e["HEALTH_FROM"].split(","), e["COUNTS_FROM"].split(",")
assert "api-2=http://api-2:9300" in t and "api-3=http://api-3:9300" in t and "chat-2=http://chat-2:9300" in t and "events-2=http://events-2:9300" in t, t
assert t[0].startswith("api="), t
assert "chat-2=http://chat-2:4100/health" in h and "events-2=http://events-2:4100/health" in h and not any(x.startswith("api-2=") for x in h), h
assert c == ["events=http://events:4100/online", "chat=http://chat:4100/online", "chat-2=http://chat-2:4100/online", "events-2=http://events-2:4100/online"], c
PY2
check "one of each still labels instance 1 and leaves the agent alone" sh -c "python3 -B '$ROOT/scripts/fleet/replicas.py' --node --project-directory '$ROOT' -f '$ROOT/docker-compose.yml' -f '$ROOT/fleet/node.yml' --out '$T/replicas1.json' >/dev/null && python3 -B -c 'import json,sys; s=json.load(open(sys.argv[1]))[\"services\"]; sys.exit(0 if sorted(s) == [\"api\", \"chat\", \"events\"] else 1)' '$T/replicas1.json'"
replicas --project-directory "$ROOT" -f "$ROOT/docker-compose.yml" --out "$T/replicas-hub.json" api=2 >/dev/null
check "the hub's file publishes nothing" python3 -B - "$T/replicas-hub.json" <<'PY2'
import json, sys
s = json.load(open(sys.argv[1]))["services"]
a = s["api-2"]
sys.exit(0 if a["container_name"].endswith("-2") and "ports" not in a and a["labels"]["slop.instance"] == "2" else 1)
PY2
refuse "voice can't have replicas" replicas --out "$T/x.json" voice=2
refuse "nor 9 of anything" replicas --out "$T/x.json" api=9
refuse "nor 0" replicas --out "$T/x.json" api=0
refuse "nor a service that isn't one" replicas --out "$T/x.json" nope=2
check "the ports match fleet's port_of" python3 -B - "$ROOT/scripts/fleet" "$ROOT/api/src/fleet.rs" <<'PY2'
import re, sys
sys.path.insert(0, sys.argv[1])
import replicas
src = open(sys.argv[2]).read()
blocks = dict(re.findall(r'"(api|chat|events)" => (\d+),', src))
assert {k: int(v) for k, v in blocks.items()} == replicas.BLOCK, blocks
ports = [replicas.port_of(s, i) for s in replicas.REPLICABLE for i in range(2, 9)]
assert len(set(ports)) == len(ports) and min(ports) == 4012 and max(ports) == 4038, ports
assert [replicas.port_of(s, 1) for s in replicas.REPLICABLE] == [4000, 4100, 4101]
assert replicas.port_of("api", 9) is None and replicas.port_of("voice", 2) is None
PY2

check "a drain outlasts the failed checks caddy needs: the default grace, and the one --force sets" python3 -B - "$ROOT/scripts/fleet" "$ROOT/api/src" <<'PY2'
import re, sys
sys.path.insert(0, sys.argv[1])
import node
fleet = open(sys.argv[2] + "/fleet.rs").read()
active = re.search(r'fn health_checks\(.*?"active": \{(.*?)\}', fleet, re.S).group(1)
def num(key):
    return int(re.search(rf'"{key}": ([\d_]+)', active).group(1).replace("_", ""))
need = (num("interval") * num("fails") + num("timeout")) / 1e9
default = float(re.search(r"const DRAIN_GRACE: Duration = Duration::from_secs\((\d+)\);", open(sys.argv[2] + "/socket.rs").read()).group(1))
assert default >= need, f"DRAIN_GRACE {default} < {need}"
assert float(node.FORCE_GRACE) >= need, f"FORCE_GRACE {node.FORCE_GRACE} < {need}"
assert max(default, float(node.FORCE_GRACE)) + 10 <= node.STOP_SECS, "no room left to finish before docker kills it"
PY2

echo "== rolls: one instance at a time through fleet"
R="$T/rnode"
S="$T/rstate"
mkdir -p "$R/secrets" "$S"
printf 'NODE_NAME=node9\nNODE_IP=10.66.0.9\nHUB_IP=127.0.0.1\nNODE_TRUSTED=yes\nNODE_REPLICA=no\n' > "$R/pair.env"
printf 'secret\n' > "$R/node_secret"
printf 'opstoken\n' > "$R/ops_token"
for s in api chat events agent; do printf 'POSTGRES_PASSWORD=p\n' > "$R/secrets/$s.env"; done
cat > "$T/fakefleet.py" <<'PY2'
import json, os, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
state, log = sys.argv[1], sys.argv[2]
def note(line):
    with open(log, "a") as f:
        f.write(line + "\n")
def flag(name):
    return os.path.exists(os.path.join(state, name))
def take(name):
    p = os.path.join(state, name)
    try:
        n = int(open(p).read().strip() or 0)
    except (OSError, ValueError):
        return False
    if n <= 0:
        return False
    open(p, "w").write(str(n - 1))
    return True
class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass
    def send(self, code, body):
        b = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)
    def do_GET(self):
        parts = self.path.strip("/").split("/")
        if parts[0] == "health":
            name = parts[1] if parts[2] == "1" else f"{parts[1]}-{parts[2]}"
            if flag(f"unhealthy-{name}"):
                return self.send(503, {"ok": False})
            return self.send(200, {"ok": True, "build": "newbuild"})
        self.send(404, {})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("content-length") or 0)) or b"{}")
        if self.path == "/node/register":
            note("fleet register " + json.dumps(body, sort_keys=True, separators=(",", ":")))
            return self.send(200, {"ok": True, "services": body.get("services", []), "replicas": body.get("replicas", {})})
        if self.path == "/node/roll":
            name = body["service"] if body["i"] == 1 else f"{body['service']}-{body['i']}"
            note(f"fleet roll {body['phase']} {name} {body['k']}/{body['n']}")
            if body["phase"] in ("restarting", "removing"):
                if take("conflicts"):
                    return self.send(409, {"ok": False, "error": "api-3 on hub is draining"})
                return self.send(200, {"ok": True, "draining": True})
            if flag(f"unhealthy-{name}"):
                return self.send(409, {"ok": False, "healthy": False, "error": "not healthy within 15s"})
            return self.send(200, {"ok": True, "healthy": True, "build": "newbuild"})
        note("fleet " + self.path)
        self.send(200, {"ok": True})
srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
open(os.path.join(state, "port"), "w").write(str(srv.server_address[1]))
srv.serve_forever()
PY2
python3 -B "$T/fakefleet.py" "$S" "$T/rdocker.log" &
FLEET_PID=$!
trap '{ kill "$FLEET_PID" && wait "$FLEET_PID"; } 2>/dev/null || true; rm -rf "${T:?}"' EXIT
for _ in $(seq 1 50); do [ -s "$S/port" ] && break; sleep 0.1; done
FPORT="$(cat "$S/port")"
rnode() { SLOP_NODE_DIR="$R" SLOP_FLEET_PORT="$FPORT" FAKE_STATE="$S" FAKE_LOG="$T/rdocker.log" SLOP_ROLL_FILE="$T/roll.json" SLOP_NODE_HEALTH="http://127.0.0.1:$FPORT/health/{service}/{i}" SLOP_ROLL_TIMES="stop=0,drain_api=0,drain=0,ready=1.5,soak=0,wait=1,retry=0.2,done=1,poll=0.1" python3 -B "$ROOT/scripts/fleet/node.py" "$@"; }
flog() { grep -E '^(fleet roll|compose .* up .*--force-recreate|env TAG|tag sha|stop -t|rm -f)' "$T/rdocker.log" | sed -E 's/^compose .* (up -d .*)$/\1/' ; }

refuse "voice can't be given replicas" rnode --replicas voice=2
refuse "nor 9 api" rnode --replicas api=9
check "--replicas api=3 is saved" rnode --replicas api=3
is_eq "in node.env" "$(awk -F= '$1 == "REPLICAS" { print $2 "=" $3 }' "$R/node.env")" "api=3"
: > "$T/rdocker.log"
out="$(FAKE_SS='LISTEN 0 4096 10.66.0.9:4013 0.0.0.0:* users:(("nginx",pid=4242,fd=6))' rnode --services api,chat 2>&1 || true)"
check "a port already taken stops the start and names who has it" sh -c "printf '%s' \"\$1\" | grep -q 'api-3: 10.66.0.9:4013 is already taken by nginx (pid 4242)'" _ "$out"
refuse "and nothing was started" grep -q ' up ' "$T/rdocker.log"
: > "$T/rdocker.log"
check "a fresh start brings up every instance at once: nothing serves yet, so nothing drains" rnode --services api,chat
check "api, api-2, api-3 and chat in one up" grep -q 'up -d --no-deps --no-build agent agent-docker api api-2 api-3 chat ctl-docker node-ctl$' "$T/rdocker.log"
check "fleet hears the count" grep -qF 'fleet register {"replicas":{"api":3,"chat":1},"services":["agent","api","chat"]}' "$T/rdocker.log"
is_eq "and node-ctl's file says it too" "$(cat "$R/wanted/registration.json")" '{"services":["agent","api","chat"],"replicas":{"api":3,"chat":1}}'
check "the generated compose file is beside it and used" sh -c "grep -q '\"api-3\"' '$R/replicas.json' && grep -q -- '-f $R/replicas.json' '$T/rdocker.log'"
check "the manager shows each instance in the row format" env SLOP_NODE_DIR="$R" FAKE_STATE="$S" FAKE_PS="api api-2 api-3 chat agent" python3 -B - "$ROOT/scripts/fleet" <<'PY2'
import sys
sys.path.insert(0, sys.argv[1])
import node
n = node.Node()
rows = {r["svc"]: r for r in node.manager_rows(n, False, n.defined(), n.container_rows())}
assert rows["api"]["container"] == "api-node9", rows["api"]
assert rows["api #2"]["container"] == "api-node9-2" and rows["api #2"]["state"] == "running healthy" and rows["api #2"]["compose"] == "api-2", rows["api #2"]
assert rows["api #3"]["i"] == 3 and rows["api #3"]["base"] == "api", rows["api #3"]
assert "chat #2" not in rows
order = [r["svc"] for r in node.manager_rows(n, False, n.defined(), n.container_rows())]
assert order.index("api") + 1 == order.index("api #2") and order.index("api #2") + 1 == order.index("api #3"), order
PY2
check "status lists every instance" sh -c "SLOP_NODE_DIR='$R' FAKE_PS='api api-2 api-3' python3 -B '$ROOT/scripts/fleet/node.py' --status | grep -q '^  api-3 *running healthy'"

export FAKE_PS="agent agent-docker ctl-docker node-ctl api api-2 api-3 chat"
: > "$T/rdocker.log"
check "--roll api rolls the three instances" rnode --roll api
want="fleet roll restarting api 1/3
up -d --no-deps --no-build --force-recreate api
env TAG=$want_tag DRAIN_GRACE=
fleet roll done api 1/3
fleet roll restarting api-2 2/3
up -d --no-deps --no-build --force-recreate api-2
env TAG=$want_tag DRAIN_GRACE=
fleet roll done api-2 2/3
fleet roll restarting api-3 3/3
up -d --no-deps --no-build --force-recreate api-3
env TAG=$want_tag DRAIN_GRACE=
fleet roll done api-3 3/3"
is_eq "in order: restarting, recreate, ready, done, next" "$(flog)" "$want"
is_eq ".roll.json ends on the last instance, done" "$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(d["service"], d["k"], d["n"], d["phase"], d["instance"], d["machine"])' "$T/roll.json")" "api 3 3 done 3 node9"
echo sha256:new > "$S/chat-node9.image"
: > "$T/rdocker.log"
check "--start with every instance on the wanted image rolls nothing" rnode --start
refuse "no recreate" grep -q -- '--force-recreate' "$T/rdocker.log"
refuse "and no drain" grep -q 'fleet roll' "$T/rdocker.log"

echo sha256:old > "$S/api-node9-2.image"
: > "$T/rdocker.log"
check "--start rolls only the instance whose image moved" rnode --start
is_eq "api-2 alone" "$(flog | grep '^fleet roll')" "fleet roll restarting api-2 1/1
fleet roll done api-2 1/1"
check "the rest came up in the plain up, without the app instances" grep -q 'up -d --no-deps --no-build agent agent-docker ctl-docker node-ctl$' "$T/rdocker.log"

echo 2 > "$S/conflicts"
: > "$T/rdocker.log"
out="$(rnode --roll api 2>&1)"
check "a 409 is asked again, then the roll goes on" sh -c "printf '%s' \"\$1\" | grep -c 'fleet says wait: api-3 on hub is draining' | grep -qx 2" _ "$out"
is_eq "and every instance was rolled" "$(flog | grep -c '^fleet roll done')" 3

echo 99 > "$S/conflicts"
: > "$T/rdocker.log"
refuse "a drain refused past the wait stops the roll" rnode --roll api
refuse "before anything restarted" grep -q -- '--force-recreate' "$T/rdocker.log"
rm -f "$S/conflicts"

for c in api-node9 api-node9-2 api-node9-3; do echo sha256:old > "$S/$c.image"; done
touch "$S/fail-api-2"
: > "$T/rdocker.log"
out="$(rnode --roll api 2>&1 || true)"
check "an instance that doesn't come back stops the roll" sh -c "printf '%s' \"\$1\" | grep -q 'roll stopped: api-2 didn.t come up'" _ "$out"
want="fleet roll restarting api 1/3
up -d --no-deps --no-build --force-recreate api
env TAG=$want_tag DRAIN_GRACE=
fleet roll done api 1/3
fleet roll restarting api-2 2/3
up -d --no-deps --no-build --force-recreate api-2
env TAG=$want_tag DRAIN_GRACE=
up -d --no-deps --no-build --force-recreate api-2
env TAG=rollback-old DRAIN_GRACE=
fleet roll rolled-back api-2 2/3"
is_eq "it goes back to the image id it ran before, tells fleet, and api-3 is never touched" "$(flog | grep -v '^tag ')" "$want"
check "the old image id is what it goes back to, not a tag" grep -q '^tag sha256:old ghcr.io/.*/nodentity-api:rollback-old$' "$T/rdocker.log"
is_eq "api-2 runs the old image again" "$(cat "$S/api-node9-2.image")" sha256:old
check "the last log lines of the failed instance are shown" sh -c "printf '%s' \"\$1\" | grep -q 'log line from the fake'" _ "$out"
is_eq "TAG is pinned back to the old tag" "$(awk -F= '$1 == "TAG" { print $2 }' "$R/node.env")" oldtag1
is_eq ".roll.json says rolled-back" "$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(d["phase"], d["instance"])' "$T/roll.json")" "rolled-back 2"
rm -f "$S/fail-api-2" "$S/unhealthy-api-2"
rnode --tag auto >/dev/null

for c in api-node9 api-node9-2 api-node9-3 chat-node9; do echo sha256:old > "$S/$c.image"; done
touch "$S/stale-api-3"
out="$(rnode --roll api,chat 2>&1)" && rc=0 || rc=$?
refuse "a roll that leaves an instance on the old image does not exit 0" test "$rc" = 0
check "and says which one" sh -c "printf '%s' \"\$1\" | grep -q 'not everything is on .*: api-3 still runs another image'" _ "$out"
rm -f "$S/stale-api-3"
check "the same roll that lands exits 0" rnode --roll api,chat

out="$(env SLOP_NODE_DIR="$R" SLOP_FLEET_PORT="$FPORT" FAKE_STATE="$S" FAKE_LOG="$T/rdocker.log" SLOP_ROLL_FILE="$T/roll.json" SLOP_NODE_HEALTH="http://127.0.0.1:$FPORT/health/{service}/{i}" SLOP_ROLL_TIMES="stop=0,drain_api=0,drain=0,ready=1.5,soak=0,wait=1,retry=0.2,done=1,poll=0.1" python3 -B - "$ROOT/scripts/fleet" 2>&1 <<'PY2'
import sys
sys.path.insert(0, sys.argv[1])
import node
n = node.Node()
real = n.restart
def restart(svc, **kw):
    if svc == "chat":
        raise KeyError("Name")
    return real(svc, **kw)
n.restart = restart
n.roll_services(["api", "chat"])
PY2
)" && rc=0 || rc=$?
refuse "a side by side roll whose thread crashes does not exit 0" test "$rc" = 0
check "and names the service and the error" sh -c "printf '%s' \"\$1\" | grep -q \"chat: KeyError: 'Name'\"" _ "$out"

: > "$T/rdocker.log"
out="$(SLOP_NODE_DIR="$R" SLOP_FLEET_PORT=1 FAKE_STATE="$S" FAKE_LOG="$T/rdocker.log" SLOP_ROLL_FILE="$T/roll.json" python3 -B "$ROOT/scripts/fleet/node.py" --roll api 2>&1 || true)"
check "fleet down: the roll stops before anything restarts" sh -c "printf '%s' \"\$1\" | grep -q \"fleet isn't answering on 127.0.0.1:1.*nothing was restarted\"" _ "$out"
refuse "no recreate" grep -q -- '--force-recreate' "$T/rdocker.log"
: > "$T/rdocker.log"
check "--force rolls without fleet" env SLOP_FLEET_PORT=1 SLOP_NODE_DIR="$R" FAKE_STATE="$S" FAKE_LOG="$T/rdocker.log" SLOP_ROLL_FILE="$T/roll.json" SLOP_NODE_HEALTH="http://127.0.0.1:$FPORT/health/{service}/{i}" SLOP_ROLL_TIMES="drain_api=0,drain=0,ready=1.5,soak=0,poll=0.1" python3 -B "$ROOT/scripts/fleet/node.py" --roll api --force
is_eq "and gives each new container 12s of grace for its own stop" "$(grep -c '^env TAG=.* DRAIN_GRACE=12$' "$T/rdocker.log")" 3

: > "$T/rdocker.log"
check "restart is a roll of one" env SLOP_NODE_DIR="$R" SLOP_FLEET_PORT="$FPORT" FAKE_STATE="$S" FAKE_LOG="$T/rdocker.log" SLOP_ROLL_FILE="$T/roll.json" SLOP_NODE_HEALTH="http://127.0.0.1:$FPORT/health/{service}/{i}" SLOP_ROLL_TIMES="drain_api=0,drain=0,ready=1.5,soak=0,poll=0.1" python3 -B - "$ROOT/scripts/fleet" <<'PY2'
import sys
sys.path.insert(0, sys.argv[1])
import node
node.Node().restart("api", 2)
PY2
is_eq "api-2 alone, 1/1" "$(flog | grep '^fleet roll')" "fleet roll restarting api-2 1/1
fleet roll done api-2 1/1"

: > "$T/rdocker.log"
check "--no-roll --start swaps the old way" rnode --no-roll --start
check "every instance in the one up" grep -q 'up -d --no-deps --no-build agent agent-docker api api-2 api-3 chat ctl-docker node-ctl$' "$T/rdocker.log"
refuse "with no fleet roll" grep -q 'fleet roll' "$T/rdocker.log"

: > "$T/rdocker.log"
check "--replicas api=1 --start" rnode --replicas api=1 --start
want="fleet roll removing api-3 1/2
stop -t 48 api-node9-3
rm -f api-node9-3
fleet roll removing api-2 2/2
stop -t 48 api-node9-2
rm -f api-node9-2"
is_eq "drains and removes 3, then 2" "$(flog | grep -v '^env ')" "$want"
check "then registers one" grep -qF 'fleet register {"replicas":{"api":1,"chat":1},"services":["agent","api","chat"]}' "$T/rdocker.log"
refuse "and the generated file has no api-2 any more" grep -q '"api-2"' "$R/replicas.json"
: > "$T/rdocker.log"
touch "$S/slow-api-node9-2"
check "dropping api" rnode --services chat
rm -f "$S/slow-api-node9-2"
is_eq "stops and removes every api instance there is, and only those" "$(grep -E '^(stop|rm) ' "$T/rdocker.log" | sort)" "rm -f api-node9
rm -f api-node9-2
rm -f api-node9-3
stop -t 48 api-node9
stop -t 48 api-node9-2
stop -t 48 api-node9-3"
is_eq "none waits as exited for a slower one" "$(grep -E '^(stop|rm) ' "$T/rdocker.log" | tail -n 1)" "rm -f api-node9-2"
is_eq "each is stopped before it is removed" "$(for c in api-node9 api-node9-2 api-node9-3; do grep -E "^(stop|rm) .* ?$c\$" "$T/rdocker.log" | cut -d' ' -f1; done | paste -sd ' ' -)" "stop rm stop rm stop rm"
refuse "compose is not left to stop the rest of the stack" grep -qE '^compose .* stop ' "$T/rdocker.log"
is_eq "after fleet stopped routing the service" "$(grep -E '^(fleet /node/deregister|stop )' "$T/rdocker.log" | head -n 1)" "fleet /node/deregister"

: > "$T/rdocker.log"
check "api comes back as a fresh start" env FAKE_PS="agent agent-docker ctl-docker node-ctl chat" bash -c "$(declare -f rnode); T='$T' R='$R' S='$S' FPORT='$FPORT' ROOT='$ROOT'; rnode --replicas api=3 --services api,chat"
check "with every instance in one up" grep -q 'up -d --no-deps --no-build agent agent-docker api api-2 api-3 ctl-docker node-ctl$' "$T/rdocker.log"

for c in api-node9 api-node9-2 api-node9-3; do echo sha256:old > "$S/$c.image"; done
touch "$S/fail-api-2" "$S/dead-api-2"
: > "$T/rdocker.log"
out="$(rnode --roll api 2>&1 || true)"
rm -f "$S/fail-api-2" "$S/dead-api-2" "$S/unhealthy-api-2"
check "an instance neither image brings up is stopped" sh -c "printf '%s' \"\$1\" | grep -q 'it is stopped and stays drained'" _ "$out"
check "by compose" grep -qE '^compose .* stop -t 48 api-2$' "$T/rdocker.log"
refuse "and its container stays, so stats says it is down" grep -q '^rm ' "$T/rdocker.log"

sed -i.bak 's/^NODE_SERVICES=.*/NODE_SERVICES=agent,agent-docker,api,chat,ctl-docker,events,node-ctl,redis-replica/' "$R/node.env"
: > "$T/rdocker.log"
touch "$S/stuck-events-node9"
out="$(rnode --services api 2>&1)"
rm -f "$S/stuck-events-node9"
is_eq "chat and events go the same way" "$(grep '^rm ' "$T/rdocker.log" | sort)" "rm -f chat-node9
rm -f events-node9"
check "a container docker can't remove is said" sh -c "printf '%s' \"\$1\" | grep -q \"couldn't remove events-node9: Error: device busy\"" _ "$out"
is_eq "a data service is only stopped" "$(grep -E '^compose .* stop ' "$T/rdocker.log" | sed 's/.* stop /stop /')" "stop -t 48 redis-replica"

: > "$T/rdocker.log"
check "--stop-all" rnode --stop-all
check "stops everything through compose" grep -qE '^compose .* stop -t 48 .*api api-2 api-3' "$T/rdocker.log"
refuse "and removes nothing" grep -q '^rm ' "$T/rdocker.log"
unset FAKE_PS

echo "== node compose file"
if [ -n "$REAL_DOCKER" ] && "$REAL_DOCKER" compose version >/dev/null 2>&1; then
  printf 'NODE_NAME=node9\nNODE_IP=10.66.0.9\nHUB_IP=10.66.0.1\nNODE_OPS_TOKEN=t\n' > "$T/compose.env"
  "$REAL_DOCKER" compose -p nodentity --project-directory "$ROOT" -f "$ROOT/docker-compose.yml" -f "$ROOT/fleet/node.yml" --env-file "$T/compose.env" config --format json > "$T/config.json"
  check "api finds s3 on the hub: s3 is the hub's container, and without it the node's api has no pictures" python3 -B - "$T/config.json" <<'PY2'
import json, sys
svc = json.load(open(sys.argv[1]))["services"]
hosts = svc["api"].get("extra_hosts") or []
if isinstance(hosts, dict):
    hosts = [f"{k}={v[0] if isinstance(v, list) else v}" for k, v in hosts.items()]
sys.exit(0 if any(h.replace(":", "=", 1) == "s3=10.66.0.1" for h in hosts) else 1)
PY2
  check "node-ctl's healthcheck asks node-ctl on 4301, not the image's api check on 4000" python3 -B - "$T/config.json" <<'PY2'
import json, sys
svc = json.load(open(sys.argv[1]))["services"]
test = " ".join(svc["node-ctl"]["healthcheck"]["test"])
sys.exit(0 if "127.0.0.1/4301" in test and "/health" in test and "4000" not in test else 1)
PY2
  check "agent-docker has a healthcheck its acl allows" python3 -B - "$T/config.json" <<'PY2'
import json, sys
svc = json.load(open(sys.argv[1]))["services"]
test = " ".join(svc["agent-docker"]["healthcheck"]["test"])
sys.exit(0 if "127.0.0.1:2375/_ping" in test else 1)
PY2
  : > "$T/empty.env"
  "$REAL_DOCKER" compose -p nodentity --project-directory "$ROOT" -f "$ROOT/docker-compose.yml" --env-file "$T/empty.env" config --no-interpolate --format json > "$T/config-hubfile.json"
  check "an api gets 48s to stop, chat and events 40s, and nothing else changed its stop grace" python3 -B - "$T/config-hubfile.json" <<'PY2'
import json, sys
svc = json.load(open(sys.argv[1]))["services"]
graced = sorted(k for k, v in svc.items() if v.get("stop_grace_period"))
print(graced, [svc[k]["stop_grace_period"] for k in graced])
sys.exit(0 if {k: svc[k]["stop_grace_period"] for k in graced} == {"api": "48s", "chat": "40s", "events": "40s"} else 1)
PY2
  check "the _ping path is one the agent-docker acl lets through" grep -q '_ping' "$ROOT/fleet/agent-docker.cfg"
  python3 -B "$ROOT/scripts/fleet/replicas.py" --docker "$REAL_DOCKER" --node --project-directory "$ROOT" -f "$ROOT/docker-compose.yml" -f "$ROOT/fleet/node.yml" --env-file "$T/planted.env" --out "$T/replicas-real.json" api=3 chat=2 events=2 >/dev/null
  check "with a real compose: the generated file holds no secret" sh -c "! grep -q plantedPW4c1d9e '$T/replicas-real.json'"
  check "and compose takes it on top of the node's files" sh -c "'$REAL_DOCKER' compose -p nodentity --project-directory '$ROOT' -f '$ROOT/docker-compose.yml' -f '$ROOT/fleet/node.yml' -f '$T/replicas-real.json' --env-file '$T/compose.env' config --format json > '$T/config-replicas.json'"
  check "every container name is unique, every port on the tunnel address, no hostname" python3 -B - "$T/config-replicas.json" <<'PY2'
import json, sys
svc = json.load(open(sys.argv[1]))["services"]
names = [s.get("container_name") for s in svc.values() if s.get("container_name")]
assert len(names) == len(set(names)), names
want = {"api": 4000, "api-2": 4012, "api-3": 4013, "chat-2": 4022, "events-2": 4032}
for name, port in want.items():
    s = svc[name]
    pub = [(p.get("host_ip"), int(p["published"])) for p in s["ports"]]
    assert pub == [("10.66.0.9", port)], (name, pub)
    assert not s.get("hostname"), name
    assert s["labels"]["slop.instance"] == ("1" if name == "api" else name.split("-")[1]), (name, s["labels"])
assert svc["api-2"]["container_name"] == "api-node9-2" and svc["api-2"]["environment"]["INSTANCE"] == "2"
assert "api-2=http://api-2:9300" in svc["agent"]["environment"]["TIMINGS_FROM"]
PY2
else
  echo "  skip (no docker compose here)"
fi

echo "== --pages publishes the pages alone"
: > "$T/docker.log"
check "--pages v9 works" node --pages v9
check "one up of pages alone, recreated so it copies again" grep -q 'up -d --no-deps --no-build --force-recreate pages$' "$T/docker.log"
is_eq "at the tag asked for" "$(awk -F= '$1 == "TAG" { print $2 }' "$T/env")" "v9"
check "and waits for it" grep -q '^wait pages-node9$' "$T/docker.log"
refuse "nothing else is started" sh -c "grep ' up ' '$T/docker.log' | grep -qv ' pages$'"
refuse "and the tag isn't saved" grep -q '^TAG=v9' "$T/node/node.env"
refuse "a copy that fails says so" env FAKE_WAIT=1 python3 -B "$ROOT/scripts/fleet/node.py" --pages v9
refuse "a bad tag is refused" node --pages 'v9;x'
: > "$T/docker.log"
check "--pages alone uses this machine's tag" node --pages
is_eq "which is the saved one" "$(awk -F= '$1 == "TAG" { print $2 }' "$T/env")" "$want_tag"

echo "== scripts"
check "scripts/slop-node is executable" test -x "$ROOT/scripts/slop-node"
check "and opens node.py" sh -c "'$ROOT/scripts/slop-node' --help | grep -q -- '--tag'"
check "pair.sh has --whoami" sh -c "'$ROOT/scripts/pair.sh' --help | grep -q -- '--whoami'"
check "hub whoami says the node's priority" grep -q "printf 'name=%s.*priority=%s" "$ROOT/scripts/fleet/hub.sh"
check "and the hub's image tag and build" grep -q "printf 'hub_tag=%s.nhub_build=%s" "$ROOT/scripts/fleet/hub.sh"
check "pair.sh has --check" sh -c "'$ROOT/scripts/pair.sh' --help | grep -q -- '--check'"
for flag in --replicas --roll --no-roll --force --pages; do
  check "slop-node --help documents $flag" sh -c "'$ROOT/scripts/slop-node' --help | grep -q -- '$flag '"
done
check "pair.sh no longer asks apt for docker-compose-v2 alone" sh -c "! grep -q 'missing+=(docker-compose-v2)' '$ROOT/scripts/pair.sh'"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
