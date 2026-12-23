#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
python3 -B - "$ROOT" <<'PY'
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = sys.argv[1]
APPS = ("api", "chat", "events")
passed = failed = 0

DOCKER = r'''#!/usr/bin/env python3
import json, os, sys
state, args = os.environ["FAKE_STATE"], sys.argv[1:]
names = lambda: sorted(os.listdir(os.path.join(state, "up")))
def container(name):
    svc, _, i = name.partition("-")
    return f"{svc}-node9-{i}" if i.isdigit() else f"{name}-node9"
def service(c):
    return c.replace("-node9", "")
def say(line):
    with open(os.path.join(state, "log"), "a") as f:
        f.write(line + "\n")
if args[0] in ("stop", "rm"):
    name = service(args[-1])
    path = os.path.join(state, "up", name)
    if os.path.exists(os.path.join(state, f"stuck-{name}")):
        sys.exit("Error: device busy")
    if not os.path.exists(path):
        sys.exit(f"Error response from daemon: No such container: {args[-1]}")
    if args[0] == "rm":
        os.unlink(path)
        say(f"gone {name}")
elif args[0] == "compose" and "up" in args:
    for name in args[args.index("--no-build") + 1:]:
        open(os.path.join(state, "up", name), "w").close()
elif args[0] == "compose" and "ps" in args:
    for name in names():
        print(json.dumps({"Service": name.split("_")[-1], "Name": container(name), "State": "running", "Health": "healthy"}))
elif args[0] == "compose" and "--services" in args:
    print("\n".join(["api", "chat", "events", "agent", "agent-docker", "node-ctl", "ctl-docker"]))
elif args[0] == "compose" and "--no-interpolate" in args:
    print(open(os.path.join(state, "config.json")).read())
elif args[0] in ("image", "inspect"):
    print("sha256:same")
'''


def check(what, ok, got=""):
    global passed, failed
    passed, failed = passed + bool(ok), failed + (not ok)
    print(f"  {'ok  ' if ok else 'FAIL'} {what}{'' if ok else f' (got {got})'}")


def instance(svc, i):
    return svc if i == 1 else f"{svc}-{i}"


class Machine:
    def __init__(self, counts):
        self.dir = tempfile.mkdtemp()
        self.node_dir = os.path.join(self.dir, "node")
        self.state = os.path.join(self.dir, "state")
        for d in ("node/secrets", "node/wanted", "state/up", "bin"):
            os.makedirs(os.path.join(self.dir, d))
        self.put("node/pair.env", "NODE_NAME=node9\nNODE_IP=127.0.0.1\nHUB_IP=127.0.0.1\nNODE_TRUSTED=yes\nNODE_REPLICA=no\n")
        self.put("node/node_secret", "secret\n")
        self.put("node/ops_token", "token\n")
        for s in (*APPS, "agent"):
            self.put(f"node/secrets/{s}.env", "X=1\n")
        self.put("bin/docker", DOCKER)
        os.chmod(os.path.join(self.dir, "bin/docker"), 0o755)
        self.put("bin/ss", "#!/bin/sh\n")
        os.chmod(os.path.join(self.dir, "bin/ss"), 0o755)
        service = lambda s: {"container_name": f"{s}-${{NODE_NAME:?}}", "image": "x", "environment": {"PORT": "4100"}, "ports": ["127.0.0.1:4100:4100"], "networks": {"default": None}}
        self.put("state/config.json", json.dumps({"name": "nodentity", "services": {s: service(s) for s in (*APPS, "agent")}}))
        self.counts, self.leases, self.refuse_register, self.expire_after, self.registers = {}, {}, 0, 0, []
        self.out_at_once, self.first_left = 0, False
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), self.handler())
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.first = self.run("--services", ",".join(counts), "--replicas", ",".join(f"{s}={n}" for s, n in counts.items()))
        self.put("state/log", "")
        self.registers.clear()

    def put(self, path, text):
        with open(os.path.join(self.dir, path), "w") as f:
            f.write(text)

    def up(self):
        return {n for n in os.listdir(os.path.join(self.state, "up")) if n.split("-")[0] in APPS and n not in ("agent-docker",)}

    def routed(self):
        return {instance(s, i) for s, n in self.counts.items() for i in range(1, n + 1) if instance(s, i) in self.up() and (s, i) not in self.leases}

    def look(self):
        for s in self.counts:
            of = lambda names: {n for n in names if n.split("-")[0] == s}
            self.out_at_once = max(self.out_at_once, len(of(self.up()) - self.routed()))
            self.first_left = self.first_left or s not in self.routed()

    def say(self, line):
        with open(os.path.join(self.state, "log"), "a") as f:
            f.write(line + "\n")

    def register(self, body):
        if self.refuse_register:
            self.refuse_register -= 1
            return 503, {"error": "not now"}
        counts = {s: body.get("replicas", {}).get(s, 1) for s in body["services"] if s in APPS}
        self.leases = {(s, i): 1 for s, i in self.leases if i <= counts.get(s, 0)}
        self.counts = counts
        self.registers.append(counts)
        self.say("registered " + " ".join(f"{s}={n}" for s, n in sorted(counts.items())))
        return 200, {"ok": True}

    def roll(self, body):
        svc, i = body["service"], body["i"]
        name = instance(svc, i)
        if i > self.counts.get(svc, 0):
            return 409, {"error": f"{name} isn't registered on node9"}
        if (svc, i) not in self.leases:
            other = next((o for s, o in self.leases if s == svc), None)
            if other:
                self.expire_after -= 1
                if self.expire_after == 0:
                    self.leases.clear()
                return 409, {"error": f"{instance(svc, other)} on node9 is already draining: one drain per service"}
            if not {n for n in self.routed() if n.split("-")[0] == svc} - {name}:
                return 409, {"error": f"draining {name} on node9 would leave no healthy {svc}"}
            self.leases[(svc, i)] = 1
        self.say(f"drained {name}")
        return 200, {"ok": True, "draining": True}

    def handler(machine):
        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                code, answer = {"/node/register": machine.register, "/node/roll": machine.roll}[self.path](body)
                if machine.counts:
                    machine.look()
                raw = json.dumps(answer).encode()
                self.send_response(code)
                self.send_header("content-length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        return H

    def run(self, *args):
        env = {k: v for k, v in os.environ.items() if not k.startswith("SLOP_") and k not in ("TAG", "IMAGES")}
        env.update({
            "PATH": os.path.join(self.dir, "bin") + ":" + env["PATH"], "FAKE_STATE": self.state, "IMAGES": "ghcr.io/o/", "TAG": "same",
            "SLOP_NODE_DIR": self.node_dir, "SLOP_FLEET_PORT": str(self.server.server_address[1]), "SLOP_NODE_NO_SUDO": "1",
            "SLOP_ROLL_FILE": os.path.join(self.dir, "roll.json"), "no_proxy": "127.0.0.1",
            "SLOP_ROLL_TIMES": "stop=0,drain_api=0,drain=0,ready=1,soak=0,wait=1,retry=0.2,done=1,poll=0.1",
        })
        return subprocess.run([sys.executable, "-B", os.path.join(ROOT, "scripts/fleet/node.py"), *args], capture_output=True, text=True, env=env, timeout=60)

    def log(self):
        with open(os.path.join(self.state, "log")) as f:
            return f.read().split("\n")[:-1]

    def wanted(self):
        with open(os.path.join(self.node_dir, "wanted/registration.json")) as f:
            return json.load(f)["replicas"]

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        shutil.rmtree(self.dir)


def safe(m):
    check("never more than one out of traffic while it still runs", m.out_at_once <= 1, m.out_at_once)
    check("and the first one always serves", not m.first_left)


print("three apis become one")
m = Machine({"api": 3})
check("three run and are routed", m.first.returncode == 0 and m.routed() == {"api", "api-2", "api-3"}, m.first.stdout + m.first.stderr)
r = m.run("--replicas", "api=1", "--start")
check("the run ends well", r.returncode == 0, r.stdout + r.stderr)
check("each is drained, removed and forgotten before the next", m.log() == ["drained api-3", "gone api-3", "registered api=2", "drained api-2", "gone api-2", "registered api=1"], m.log())
check("one api is left, and it serves", m.up() == m.routed() == {"api"}, m.up())
check("no drain is left behind", not m.leases, m.leases)
safe(m)
m.close()

print("eight apis become two, three chats become one, in one go")
m = Machine({"api": 8, "chat": 3})
r = m.run("--replicas", "api=2,chat=1", "--start")
check("the run ends well", r.returncode == 0, r.stdout + r.stderr)
check("two apis and one chat are left, all serving", m.up() == m.routed() == {"api", "api-2", "chat"}, m.up())
check("chat keeps its three while the apis go", all(c["chat"] == 3 for c in m.registers if c["api"] > 2), m.registers)
check("and the apis keep their two while the chats go", all(c["api"] == 2 for c in m.registers if c["chat"] < 3), m.registers)
safe(m)
m.close()

print("one less needs no extra step")
m = Machine({"api": 3})
r = m.run("--replicas", "api=2", "--start")
check("only the usual registration at the end", r.returncode == 0 and m.log() == ["drained api-3", "gone api-3", "registered api=2"], m.log())
safe(m)
m.close()

print("an api docker can't remove holds up the rest")
m = Machine({"api": 3})
m.put("state/stuck-api-3", "")
r = m.run("--replicas", "api=1", "--start")
check("the run stops and says why", r.returncode != 0 and "docker still has api-3" in r.stderr, r.stdout + r.stderr)
check("api-3 keeps its drain and api-2 its traffic", m.leases.keys() == {("api", 3)} and m.routed() == {"api", "api-2"}, m.leases)
check("fleet and node-ctl still count three", m.counts == m.wanted() == {"api": 3}, m.wanted())
safe(m)
os.unlink(os.path.join(m.state, "stuck-api-3"))
r = m.run("--start")
check("once docker lets go, the same command finishes", r.returncode == 0 and m.up() == m.routed() == {"api"}, r.stdout + r.stderr)
safe(m)
m.close()

print("the stuck one's drain runs out before the next try")
m = Machine({"api": 4})
m.put("state/stuck-api-4", "")
m.run("--replicas", "api=1", "--start")
m.expire_after = 2
r = m.run("--start")
check("the run stops with api-2 still serving", r.returncode != 0 and "api-2" in m.routed() and {"api", "api-2", "api-4"} <= m.up(), r.stdout + r.stderr)
check("fleet still counts the one that is stuck", m.counts == m.wanted() == {"api": 4}, m.counts)
safe(m)
m.close()

print("the last one to go is stuck")
m = Machine({"api": 4})
m.put("state/stuck-api-3", "")
r = m.run("--replicas", "api=2", "--start")
check("the run stops before anything else is touched", r.returncode != 0 and m.log() == ["drained api-4", "gone api-4", "registered api=3", "drained api-3"], m.log())
check("and api-3 keeps its drain", m.leases.keys() == {("api", 3)} and m.routed() == {"api", "api-2"}, m.leases)
safe(m)
os.unlink(os.path.join(m.state, "stuck-api-3"))
r = m.run("--start")
check("once docker lets go, the same command finishes", r.returncode == 0 and m.up() == m.routed() == {"api", "api-2"}, r.stdout + r.stderr)
m.close()

print("two containers for one api, and docker lists the leftover last")
m = Machine({"api": 3})
m.put("state/up/z_api-3", "")
r = m.run("--replicas", "api=1", "--start")
check("the run stops while api-3 still runs", r.returncode != 0 and m.up() == {"api", "api-2", "api-3"} and "api-2" in m.routed(), r.stdout + r.stderr)
check("only the container asked for is gone", m.log() == ["drained api-3", "gone z_api-3"], m.log())
safe(m)
m.close()

print("chat serves, but the run that added it was cut off before it was saved")
m = Machine({"api": 3, "chat": 2})
with open(os.path.join(m.node_dir, "node.env")) as f:
    saved = f.read()
m.put("node/node.env", saved.replace(",chat,", ","))
r = m.run("--services", "api,chat", "--replicas", "api=1,chat=2")
check("the run ends well", r.returncode == 0 and m.up() == m.routed() == {"api", "chat", "chat-2"}, r.stdout + r.stderr)
check("chat stays registered all along", ",chat," in saved and all(c.get("chat") == 2 for c in m.registers), m.registers)
safe(m)
m.close()

print("fleet doesn't take the lower count")
m = Machine({"api": 3})
m.refuse_register = 1
r = m.run("--replicas", "api=1", "--start")
check("api-2 is left alone", r.returncode != 0 and m.up() == {"api", "api-2"} and "api-2" in m.routed(), r.stdout + r.stderr)
check("node-ctl has the lower count to send", m.wanted() == {"api": 2}, m.wanted())
r = m.run("--start")
check("and the same command finishes", r.returncode == 0 and m.up() == m.routed() == {"api"}, r.stdout + r.stderr)
safe(m)
m.close()

print("a run that stopped halfway before this fix")
m = Machine({"api": 3})
os.unlink(os.path.join(m.state, "up", "api-3"))
r = m.run("--replicas", "api=1", "--start")
check("is finished by the same command", r.returncode == 0 and m.up() == m.routed() == {"api"}, r.stdout + r.stderr)
safe(m)
m.close()

print(f"\n{passed} passed, {failed} failed")
sys.exit(failed > 0)
PY
