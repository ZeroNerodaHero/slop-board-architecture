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
def dead(name):
    return os.path.exists(os.path.join(state, "dead-" + name))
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
    for name in [a for a in args[args.index("--no-build") + 1:] if not a.startswith("-")]:
        with open(os.path.join(state, "up", name), "w") as f:
            f.write(os.environ["TAG"])
        if dead(name):
            os.unlink(os.path.join(state, "dead-" + name))
            say(f"started {name}")
elif args[0] == "compose" and "ps" in args:
    rows = [json.dumps({"Service": name.split("_")[-1], "Name": container(name), "State": "exited" if dead(name) else "running", "Health": "" if dead(name) else "healthy"}) for name in names()]
    path = os.path.join(state, "listings")
    left = open(path).read().split() if os.path.exists(path) else []
    if left:
        with open(path, "w") as f:
            f.write(" ".join(left if left[0].startswith("always-") else left[1:]))
    how = left[0].replace("always-", "") if left else "good"
    if how.startswith("dies-"):
        open(os.path.join(state, "dead-" + how[5:]), "w").close()
        how = "fails"
    if how != "good":
        say(f"listing {how}")
    if how == "fails":
        sys.exit("Error: timeout")
    elif how == "part":
        print(rows[0])
        sys.exit("Error: timeout")
    elif how == "cut":
        print("\n".join(rows)[:-20])
    elif how == "text":
        print("no answer from the daemon")
    elif how == "bytes":
        sys.stdout.buffer.write(b"\xff\xfe\n")
    elif how == "nameless":
        print("\n".join(json.dumps({"Name": "x", "State": "running"}) for _ in rows))
    elif how == "stateless":
        print("\n".join(json.dumps({"Service": json.loads(row)["Service"]}) for row in rows))
    elif how == "null":
        print("null")
    elif how == "array":
        print("[" + ",".join(rows) + "]")
    elif how == "noise":
        print("[notice] a new version is out")
        print("\n".join(rows))
    else:
        print("\n".join(rows))
elif args[0] == "compose" and "--services" in args:
    print("\n".join(["api", "chat", "events", "agent", "agent-docker", "node-ctl", "ctl-docker"]))
elif args[0] == "compose" and "--no-interpolate" in args:
    print(open(os.path.join(state, "config.json")).read())
elif args[0] == "image":
    print("sha256:" + os.environ["TAG"])
elif args[0] == "inspect" and os.path.exists(os.path.join(state, "inspect-fails")):
    sys.exit("Error: timeout")
elif args[0] == "inspect" and "State.Status" in args[2]:
    with open(os.path.join(state, "asked"), "a") as f:
        f.write(service(args[-1]) + "\n")
    print("exited 0" if dead(service(args[-1])) else "running 0")
elif args[0] == "inspect":
    with open(os.path.join(state, "up", service(args[-1]))) as f:
        image = f.read()
    print(f"sha256:{image} ghcr.io/o/nodentity-api:{image}" if "Config.Image" in args[2] else f"sha256:{image}")
'''

SS = r'''#!/usr/bin/env python3
import os, sys
state = os.environ["FAKE_STATE"]
path = os.path.join(state, "ss")
how = open(path).read() if os.path.exists(path) else "nothing"
if how == "fails":
    sys.exit("Cannot open netlink socket: Operation not permitted")
first, block = {"api": 4000, "chat": 4100, "events": 4101}, {"api": 4010, "chat": 4020, "events": 4030}
for name in sorted(os.listdir(os.path.join(state, "up"))) if how != "nothing" else []:
    svc, _, i = name.partition("-")
    if svc in first and (not i or i.isdigit()) and not os.path.exists(os.path.join(state, "dead-" + name)):
        port = block[svc] + int(i) if i else first[svc]
        print(f"LISTEN 0 4096 127.0.0.1:{port} 0.0.0.0:*" + (f' users:(("docker-proxy",pid=4242,fd=7))' if how == "names" else ""))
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
        self.put("bin/ss", SS)
        os.chmod(os.path.join(self.dir, "bin/ss"), 0o755)
        service = lambda s: {"container_name": f"{s}-${{NODE_NAME:?}}", "image": "x", "environment": {"PORT": "4100"}, "ports": ["127.0.0.1:4100:4100"], "networks": {"default": None}}
        self.put("state/config.json", json.dumps({"name": "nodentity", "services": {s: service(s) for s in (*APPS, "agent")}}))
        self.counts, self.leases, self.refuse_register, self.registers = {}, {}, 0, []
        self.out_at_once, self.first_left, self.lost, self.node_ctl = 0, False, 0, False
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), self.handler())
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.first = self.run("--services", ",".join(counts), "--replicas", ",".join(f"{s}={n}" for s, n in counts.items()))
        self.put("state/log", "")
        self.registers.clear()

    def put(self, path, text):
        with open(os.path.join(self.dir, path), "w") as f:
            f.write(text)

    def up(self):
        return {n for n in os.listdir(os.path.join(self.state, "up")) if n.split("-")[0] in APPS and n not in ("agent-docker",) and not os.path.exists(os.path.join(self.state, "dead-" + n))}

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

    def hear_node_ctl(self):
        if self.node_ctl and os.path.exists(os.path.join(self.node_dir, "wanted/registration.json")):
            with open(os.path.join(self.node_dir, "wanted/registration.json")) as f:
                body = json.load(f)
            if "services" in body:
                self.register(body)
                self.look()

    def deregister(self, body):
        self.counts = {s: n for s, n in self.counts.items() if s not in body["services"]}
        self.leases = {(s, i): 1 for s, i in self.leases if s in self.counts}
        self.say("deregistered " + ",".join(body["services"]))
        return 200, {"ok": True}

    def off(self, _):
        self.counts, self.leases = {}, {}
        return 200, {"ok": True}

    def forget(self, lost=0):
        self.counts, self.leases, self.lost = {}, {}, lost

    def roll(self, body):
        svc, i = body["service"], body["i"]
        name = instance(svc, i)
        if self.lost and i <= self.counts.get(svc, 0):
            self.lost -= 1
            return 409, {"error": "fleet lost its state and is still checking what runs"}
        if i > self.counts.get(svc, 0):
            return 409, {"error": f"{name} isn't registered on node9"}
        if (svc, i) not in self.leases:
            other = next((o for s, o in self.leases if s == svc), None)
            if other:
                return 409, {"error": f"{instance(svc, other)} on node9 is already draining: one drain per service"}
            if not {n for n in self.routed() if n.split("-")[0] == svc} - {name}:
                return 409, {"error": f"draining {name} on node9 would leave no healthy {svc}"}
            self.leases[(svc, i)] = 1
        if body["phase"] == "done":
            del self.leases[(svc, i)]
            self.say(f"done {name}")
            return 200, {"ok": True}
        self.say(f"drained {name}")
        return 200, {"ok": True, "draining": True}

    def handler(machine):
        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                self.answer(200, {"ok": True})

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                machine.hear_node_ctl()
                code, answer = {"/node/register": machine.register, "/node/roll": machine.roll, "/node/deregister": machine.deregister, "/node/off": machine.off}[self.path](body)
                if machine.counts:
                    machine.look()
                self.answer(code, answer)

            def answer(self, code, answer):
                raw = json.dumps(answer).encode()
                self.send_response(code)
                self.send_header("content-length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        return H

    def run(self, *args, tag="same"):
        return self.python(os.path.join(ROOT, "scripts/fleet/node.py"), *args, tag=tag)

    def restart_agent(self):
        return self.python("-c", "import sys; sys.path.insert(0, sys.argv[1]); import node; node.Node().restart('agent')", os.path.join(ROOT, "scripts/fleet"))

    def python(self, *args, tag="same"):
        env = {k: v for k, v in os.environ.items() if not k.startswith("SLOP_") and k not in ("TAG", "IMAGES")}
        env.update({
            "PATH": os.path.join(self.dir, "bin") + ":" + env["PATH"], "FAKE_STATE": self.state, "IMAGES": "ghcr.io/o/", "TAG": tag,
            "SLOP_NODE_DIR": self.node_dir, "SLOP_FLEET_PORT": str(self.server.server_address[1]), "SLOP_NODE_NO_SUDO": "1",
            "SLOP_ROLL_FILE": os.path.join(self.dir, "roll.json"), "no_proxy": "127.0.0.1",
            "SLOP_NODE_HEALTH": f"http://127.0.0.1:{self.server.server_address[1]}/{{service}}/{{i}}",
            "SLOP_ROLL_TIMES": "stop=0,drain_api=0,drain=0,ready=1,soak=0,wait=1,retry=0.2,done=1,poll=0.1,list=0",
        })
        return subprocess.run([sys.executable, "-B", *args], capture_output=True, text=True, env=env, timeout=60)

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


def drains(m):
    return [l for l in m.log() if l.startswith(("drained api", "gone api"))]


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
check("api-3 stays out without a drain and api-2 keeps its traffic", not m.leases and m.routed() == {"api", "api-2"}, m.leases)
check("fleet and node-ctl count two", m.counts == m.wanted() == {"api": 2}, m.wanted())
safe(m)
os.unlink(os.path.join(m.state, "stuck-api-3"))
r = m.run("--start")
check("once docker lets go, the same command finishes", r.returncode == 0 and m.up() == m.routed() == {"api"}, r.stdout + r.stderr)
safe(m)
m.close()

print("four apis become one, api-4 is stuck, and a deploy comes right after")
m = Machine({"api": 4})
m.put("state/stuck-api-4", "")
r = m.run("--replicas", "api=1", "--start")
check("the run stops before anything else is touched", r.returncode != 0 and "docker still has api-4" in r.stderr and m.log() == ["drained api-4", "registered api=3"], r.stdout + r.stderr)
check("api-4 stays out without a drain and the others serve", not m.leases and m.routed() == {"api", "api-2", "api-3"} and m.counts == m.wanted() == {"api": 3}, m.leases)
safe(m)
r = m.run("--roll", "api", tag="new")
check("the deploy passes", r.returncode == 0, r.stdout + r.stderr)
m.put("state/log", "")
r = m.run("--start", tag="new")
check("a second run while it is still stuck changes nothing", r.returncode != 0 and "docker still has api-4" in r.stderr and m.log() == [] and not m.leases and m.routed() == {"api", "api-2", "api-3"}, r.stdout + r.stderr)
m.out_at_once, m.first_left = 0, False
os.unlink(os.path.join(m.state, "stuck-api-4"))
r = m.run("--start", tag="new")
check("once docker lets go, the same command finishes", r.returncode == 0 and m.up() == m.routed() == {"api"}, r.stdout + r.stderr)
check("and drains the rest one at a time", drains(m) == ["gone api-4", "drained api-3", "gone api-3", "drained api-2", "gone api-2"], m.log())
safe(m)
m.close()

print("four apis become one, and api-3 in the middle is stuck")
m = Machine({"api": 4})
m.put("state/stuck-api-3", "")
r = m.run("--replicas", "api=1", "--start")
check("the run stops at api-3", r.returncode != 0 and m.log() == ["drained api-4", "gone api-4", "registered api=3", "drained api-3", "registered api=2"], m.log())
check("api-3 stays out without a drain and api-2 serves", not m.leases and m.routed() == {"api", "api-2"}, m.leases)
safe(m)
r = m.run("--roll", "api", tag="new")
check("a deploy right after it passes", r.returncode == 0, r.stdout + r.stderr)
m.out_at_once, m.first_left = 0, False
os.unlink(os.path.join(m.state, "stuck-api-3"))
r = m.run("--start", tag="new")
check("once docker lets go, the same command finishes", r.returncode == 0 and m.up() == m.routed() == {"api"}, r.stdout + r.stderr)
safe(m)
m.close()

print("api-4 is stuck, and fleet doesn't take the count without it")
m = Machine({"api": 4})
m.put("state/stuck-api-4", "")
m.refuse_register = 1
r = m.run("--replicas", "api=1", "--start")
check("the run stops and says so", r.returncode != 0 and "fleet didn't hear that api-4 is out" in r.stdout and "docker still has api-4" in r.stderr, r.stdout + r.stderr)
check("api-4 is still drained and node-ctl has three to send", m.leases.keys() == {("api", 4)} and m.routed() == {"api", "api-2", "api-3"} and m.wanted() == {"api": 3}, m.leases)
m.leases.clear()
r = m.run("--start")
check("after the drain ran out, a second run drains api-4 again and registers it away", r.returncode != 0 and m.log() == ["drained api-4", "drained api-4", "registered api=3"] and not m.leases and m.counts == {"api": 3}, m.log())
safe(m)
os.unlink(os.path.join(m.state, "stuck-api-4"))
r = m.run("--start")
check("once docker lets go, the same command finishes", r.returncode == 0 and m.up() == m.routed() == {"api"}, r.stdout + r.stderr)
safe(m)
m.close()

print("the last one to go is stuck")
m = Machine({"api": 4})
m.put("state/stuck-api-3", "")
r = m.run("--replicas", "api=2", "--start")
check("the run stops before anything else is touched", r.returncode != 0 and m.log() == ["drained api-4", "gone api-4", "registered api=3", "drained api-3", "registered api=2"], m.log())
check("and api-3 stays out without a drain", not m.leases and m.routed() == {"api", "api-2"}, m.leases)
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
check("only the container asked for is gone", m.log() == ["drained api-3", "gone z_api-3", "registered api=2"], m.log())
check("api-3 stays out without a drain", not m.leases and m.routed() == {"api", "api-2"}, m.leases)
r = m.run("--start")
check("the same command finishes", r.returncode == 0 and m.up() == m.routed() == {"api"}, r.stdout + r.stderr)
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

print("chat goes off and three apis become one, and node-ctl sends its file at every step")
m = Machine({"api": 3, "chat": 1})
m.node_ctl = True
r = m.run("--services", "api", "--replicas", "api=1")
check("the run ends well", r.returncode == 0 and m.up() == m.routed() == {"api"}, r.stdout + r.stderr)
check("each api is drained before it goes", drains(m) == ["drained api-3", "gone api-3", "drained api-2", "gone api-2"], m.log())
safe(m)
m.close()

print("the agent restarts between saving a lower count and applying it")
m = Machine({"api": 3})
m.run("--replicas", "api=1")
r = m.restart_agent()
check("all three still serve", r.returncode == 0 and m.counts == m.wanted() == {"api": 3} and m.routed() == {"api", "api-2", "api-3"}, m.counts)
r = m.run("--start")
check("and applying it drains each one", r.returncode == 0 and drains(m) == ["drained api-3", "gone api-3", "drained api-2", "gone api-2"], m.log())
safe(m)
m.close()

print("fleet has just lost its state")
m = Machine({"api": 3, "chat": 2})
m.forget(lost=1)
r = m.run("--replicas", "api=1", "--start")
check("the run ends well", r.returncode == 0 and m.up() == m.routed() == {"api", "chat", "chat-2"}, r.stdout + r.stderr)
check("each api is drained before it goes", drains(m) == ["drained api-3", "gone api-3", "drained api-2", "gone api-2"], m.log())
check("fleet hears the counts that still run", m.registers[0] == {"api": 3, "chat": 2}, m.registers)
safe(m)
m.close()

print("fleet lost its state and takes no registration")
m = Machine({"api": 3})
m.forget()
m.refuse_register = 1000
r = m.run("--replicas", "api=1", "--start")
check("the run stops and nothing is removed", r.returncode != 0 and m.up() == {"api", "api-2", "api-3"} and m.log() == [], r.stdout + r.stderr)
m.refuse_register = 0
r = m.run("--start")
check("the same command finishes later", r.returncode == 0 and m.up() == m.routed() == {"api"}, r.stdout + r.stderr)
safe(m)
m.close()

print("a node that was stopped as a whole starts again with fewer")
m = Machine({"api": 3, "chat": 1})
m.run("--stop-all")
m.put("state/log", "")
r = m.run("--services", "api", "--replicas", "api=1")
check("nothing serves, so nothing waits for a drain", r.returncode == 0 and m.up() == m.routed() == {"api"} and not any(l.startswith("drained") for l in m.log()), r.stdout + r.stderr)
m.close()

print("three apis become two on a new image, and docker can't remove api-3")
m = Machine({"api": 3})
m.put("state/stuck-api-3", "")
r = m.run("--replicas", "api=2", "--start", tag="new")
check("the run stops before it rolls the others", r.returncode != 0 and "docker still has api-3" in r.stderr and m.log() == ["drained api-3", "registered api=2"], r.stdout + r.stderr)
check("two serve and api-3 stays out", m.routed() == {"api", "api-2"} and m.counts == m.wanted() == {"api": 2}, m.routed())
check("no drain is left to hold up a deploy", not m.leases, m.leases)
safe(m)
r = m.run("--roll", "api", tag="new")
check("so a deploy right after it passes", r.returncode == 0, r.stdout + r.stderr)
m.out_at_once = 0
os.unlink(os.path.join(m.state, "stuck-api-3"))
r = m.run("--start", tag="newer")
check("once docker lets go, the same command finishes", r.returncode == 0 and m.up() == m.routed() == {"api", "api-2"}, r.stdout + r.stderr)
check("and both run the new image", m.log()[-4:] == ["drained api", "done api", "drained api-2", "done api-2"], m.log())
check("never two apis out at once", m.out_at_once == 1, m.out_at_once)
m.close()

print("four apis become three, api-4 is stuck, then three become one")
m = Machine({"api": 4})
m.put("state/stuck-api-4", "")
r = m.run("--replicas", "api=3", "--start")
check("the first run stops, and api-4 stays out without a drain", r.returncode != 0 and not m.leases and m.counts == m.wanted() == {"api": 3}, r.stdout + r.stderr)
r = m.run("--replicas", "api=1", "--start")
check("so does the second, and only the other three serve", r.returncode != 0 and m.routed() == {"api", "api-2", "api-3"} and all(c["api"] < 4 for c in m.registers), r.stdout + r.stderr)
safe(m)
os.unlink(os.path.join(m.state, "stuck-api-4"))
r = m.run("--start")
check("once docker lets go, the same command finishes", r.returncode == 0 and m.up() == m.routed() == {"api"}, r.stdout + r.stderr)
safe(m)
m.close()

print("a stuck api-4 that fleet had already let go")
m = Machine({"api": 3})
m.put("state/up/api-4", "same")
m.put("state/stuck-api-4", "")
r = m.run("--replicas", "api=1", "--start")
check("the run stops, and api-4 gets no traffic back", r.returncode != 0 and "stays without traffic" in r.stderr and m.log() == [] and m.routed() == {"api", "api-2", "api-3"}, r.stdout + r.stderr)
os.unlink(os.path.join(m.state, "stuck-api-4"))
r = m.run("--start")
check("once docker lets go, the same command finishes", r.returncode == 0 and m.up() == m.routed() == {"api"} and all(c["api"] < 4 for c in m.registers), m.registers)
safe(m)
m.close()

print("a stuck chat-3 stays out while the apis go")
m = Machine({"api": 3, "chat": 2})
m.put("state/up/chat-3", "same")
m.put("state/stuck-chat-3", "")
r = m.run("--replicas", "api=1", "--start")
check("chat-3 gets no traffic back", r.returncode != 0 and "docker still has chat-3" in r.stderr and m.registers and all(c["chat"] == 2 for c in m.registers), m.registers)
check("and the apis were drained", drains(m) == ["drained api-3", "gone api-3", "drained api-2", "gone api-2"], m.log())
safe(m)
m.close()

print("a higher count is deployed, then the agent restarts")
m = Machine({"api": 3})
m.run("--replicas", "api=5")
m.run("--roll", "api")
m.restart_agent()
check("fleet knows all five", m.counts == m.wanted() == {"api": 5}, m.counts)
r = m.run("--roll", "api", tag="new")
check("so the next deploy passes", r.returncode == 0, r.stdout + r.stderr)
m.close()

print("a run that turns chat off is cut off early, then the agent restarts")
m = Machine({"api": 1, "chat": 3})
m.put("node/wanted/registration.json", '{"services":["agent","api"],"replicas":{"api":1}}')
m.restart_agent()
check("chat keeps its three", m.counts == {"api": 1, "chat": 3}, m.counts)
m.close()

print("a registration file without services")
m = Machine({"api": 3, "chat": 1})
m.node_ctl = True
m.put("node/wanted/registration.json", "{}")
r = m.run("--services", "api")
check("the apis serve all along", r.returncode == 0 and all(c == {"api": 3} for c in m.registers), m.registers)
safe(m)
m.close()

print("chat is registered but not saved, and gets fewer")
m = Machine({"api": 1, "chat": 3})
with open(os.path.join(m.node_dir, "node.env")) as f:
    saved = f.read()
m.put("node/node.env", saved.replace(",chat,", ","))
r = m.run("--services", "api,chat", "--replicas", "chat=1")
check("each chat is drained before it goes", r.returncode == 0 and [l for l in m.log() if l.startswith(("drained", "gone"))] == ["drained chat-3", "gone chat-3", "drained chat-2", "gone chat-2"], m.log())
safe(m)
m.close()

print("docker doesn't list anything once, after a deploy wrote the lower count")
m = Machine({"api": 3})
m.run("--replicas", "api=1", "--roll", "api")
m.put("state/log", "")
m.put("state/listings", "fails")
r = m.run("--start")
check("the extras are still drained and removed", r.returncode == 0 and drains(m) == ["drained api-3", "gone api-3", "drained api-2", "gone api-2"], r.stdout + r.stderr)
check("one api serves", m.up() == m.routed() == {"api"}, m.up())
m.close()

print("api-2 is long gone but still registered, and the only api is down")
m = Machine({"api": 2})
m.run("--replicas", "api=1", "--roll", "api")
for name in ("api", "api-2"):
    os.unlink(os.path.join(m.state, "up", name))
r = m.run("--start")
check("the api is started without waiting for api-2", r.returncode == 0 and m.up() == m.routed() == {"api"} and m.counts == {"api": 1}, r.stdout + r.stderr)
m.close()

print("--force doesn't wait for a stuck one")
m = Machine({"api": 3})
m.put("state/stuck-api-3", "")
r = m.run("--replicas", "api=1", "--start", "--force")
check("the rest goes on", r.returncode == 0 and m.up() == {"api", "api-3"} and m.routed() == {"api"}, r.stdout + r.stderr)
m.close()

ROLLED = ["drained api", "done api", "drained api-2", "done api-2", "drained api-3", "done api-3"]
ONE_BY_ONE = "each api is drained and back before the next"


def one_out(m):
    check("never more than one out of traffic", m.out_at_once <= 1, m.out_at_once)


def rolled(m):
    return [l for l in m.log() if l.startswith(("drained", "done", "gone"))]


def images(m):
    out = {}
    for name in m.up():
        with open(os.path.join(m.state, "up", name)) as f:
            out[name] = f.read()
    return out


def listings(m, how):
    m.put("state/log", "")
    m.put("state/listings", how)


for ss in ("names", "ports", "fails", "nothing"):
    print(f"docker doesn't list the containers, and ss answers: {ss}")
    m = Machine({"api": 3})
    m.put("state/ss", ss)
    listings(m, "fails")
    r = m.run("--roll", "api", tag="new")
    check(f"first listing of a deploy: {ONE_BY_ONE}", r.returncode == 0 and rolled(m) == ROLLED, r.stdout + r.stderr + str(m.log()))
    check("and all three run the new image", set(images(m).values()) == {"new"}, images(m))
    listings(m, "good fails")
    r = m.run("--start", tag="newer")
    check(f"second listing of --start: {ONE_BY_ONE}", r.returncode == 0 and rolled(m) == ROLLED, r.stdout + r.stderr + str(m.log()))
    listings(m, "good good good good fails")
    r = m.run("--roll", "api", tag="newest")
    check("last listing of a deploy: a good roll is reported as good", r.returncode == 0 and rolled(m) == ROLLED and "listing fails" in m.log(), r.stdout + r.stderr + str(m.log()))
    one_out(m)
    before = images(m)
    listings(m, "always-fails")
    r = m.run("--roll", "api", tag="late")
    check("docker never answers a deploy: it stops, says why and touches nothing", r.returncode != 0 and "docker did not list the containers in 3 tries, so the roll of api did not start" in r.stderr and images(m) == before and m.log() == ["listing fails"] * 3, r.stdout + r.stderr + str(m.log()))
    listings(m, "always-fails")
    r = m.run("--start", tag="late")
    check("docker never answers --start: it stops, says why and touches nothing", r.returncode != 0 and "in 3 tries, so nothing was started, stopped or rolled" in r.stderr and images(m) == before and rolled(m) == [], r.stdout + r.stderr + str(m.log()))
    m.put("state/listings", "")
    r = m.run("--start", tag="late")
    check("the same command finishes once docker answers", r.returncode == 0 and set(images(m).values()) == {"late"}, r.stdout + r.stderr)
    one_out(m)
    m.close()

print("docker goes silent after a good roll")
m = Machine({"api": 3})
listings(m, "good good good good always-fails")
r = m.run("--roll", "api", tag="new")
check("the run says that the last check is missing, not that something is stale", r.returncode != 0 and "the roll finished" in r.stderr and "not there" not in r.stderr and rolled(m) == ROLLED, r.stdout + r.stderr + str(m.log()))
one_out(m)
m.close()

print("a lower count, and docker is silent from the start")
m = Machine({"api": 3})
listings(m, "always-fails")
r = m.run("--replicas", "api=2", "--start", tag="new")
check("the run stops before it drains or removes one", r.returncode != 0 and "stopped or rolled" in r.stderr and rolled(m) == [] and not m.leases and images(m) == {"api": "same", "api-2": "same", "api-3": "same"}, r.stdout + r.stderr)
m.close()

for ss in ("names", "fails"):
    print(f"docker goes silent after an api or a service was removed, and ss answers: {ss}")
    m = Machine({"api": 3})
    m.put("state/ss", ss)
    listings(m, "good good always-fails")
    r = m.run("--replicas", "api=2", "--start", tag="new")
    check("a lower count goes on with what docker said before, one by one", r.returncode == 0 and rolled(m) == ["drained api-3", "gone api-3", *ROLLED[:4]] and images(m) == {"api": "new", "api-2": "new"}, r.stdout + r.stderr + str(m.log()))
    check("no drain is left, and fleet and node-ctl count two", not m.leases and m.counts == m.wanted() == {"api": 2}, m.leases)
    m.put("state/listings", "")
    r = m.run("--roll", "api", tag="newer")
    check("so the next deploy passes", r.returncode == 0, r.stdout + r.stderr)
    one_out(m)
    m.close()
    m = Machine({"api": 2, "events": 1})
    m.put("state/ss", ss)
    listings(m, "good good good always-fails")
    r = m.run("--services", "api", tag="new")
    check("a service taken off is saved as off", r.returncode == 0 and m.up() == m.routed() == {"api", "api-2"}, r.stdout + r.stderr)
    m.put("state/listings", "")
    r = [m.run("--roll", "all", tag=t).returncode for t in ("newer", "newest")]
    check("so it stays off and the next deploys pass", r == [0, 0] and m.up() == {"api", "api-2"}, r)
    one_out(m)
    m.close()

print("three apis become one, and one listing fails or is cut short")
for how in ("fails", "part", "good fails", "good part", "good always-fails"):
    m = Machine({"api": 3})
    m.run("--replicas", "api=1", "--roll", "api")
    listings(m, how)
    r = m.run("--start")
    check(f"{how}: each is drained and removed before the next", r.returncode == 0 and drains(m) == ["drained api-3", "gone api-3", "drained api-2", "gone api-2"] and m.up() == m.routed() == {"api"}, r.stdout + r.stderr + str(m.log()))
    one_out(m)
    m.close()



def asked(m):
    path = os.path.join(m.state, "asked")
    return open(path).read().split() if os.path.exists(path) else []


for ss in ("names", "ports", "fails", "nothing"):
    print(f"an api dies while the second listing of --start fails, and ss answers: {ss}")
    for count, dies, tag, then in (
        (1, "api", "same", []),
        (2, "api-2", "same", []),
        (1, "api", "new", []),
        (2, "api-2", "new", ROLLED[:2]),
        (3, "api-3", "new", ROLLED[:4]),
    ):
        m = Machine({"api": count})
        m.put("state/ss", ss)
        listings(m, f"good dies-{dies} fails fails")
        r = m.run("--start", tag=tag)
        check(f"{dies} of {count}, {tag} image: it is started first, then the others roll", r.returncode == 0 and [l for l in m.log() if l.startswith(("started", "drained", "done", "gone"))] == [f"started {dies}", *then], r.stdout + r.stderr + str(m.log()))
        check("all serve the wanted image and no drain is left", images(m) == {instance("api", i): tag for i in range(1, count + 1)} and m.routed() == m.up() and not m.leases, images(m))
        m.close()
    m = Machine({"api": 3})
    m.put("state/ss", ss)
    m.put("state/inspect-fails", "")
    listings(m, "good dies-api-3 fails fails")
    r = m.run("--start", tag="new")
    check(f"docker inspect fails too: the first list counts, and {ONE_BY_ONE}", r.returncode == 0 and rolled(m) == ROLLED and m.log().index("started api-3") > m.log().index("drained api-3") and set(images(m).values()) == {"new"}, r.stdout + r.stderr + str(m.log()))
    one_out(m)
    m.close()

print("an api that died before a good second listing")
m = Machine({"api": 2})
listings(m, "dies-api-2")
r = m.run("--start")
check("is started, and docker inspect isn't asked what runs", r.returncode == 0 and "started api-2" in m.log() and m.up() == {"api", "api-2"} and asked(m) == [], r.stdout + r.stderr + str(asked(m)))
m.close()

print("an api dies after a lower count was applied, and docker stays silent")
m = Machine({"api": 3})
listings(m, "good good dies-api-2 always-fails")
r = m.run("--replicas", "api=2", "--start", tag="new")
check("it is started before the other one rolls", r.returncode == 0 and rolled(m) == ["drained api-3", "gone api-3", *ROLLED[:2]] and m.log().index("started api-2") < m.log().index("drained api") and images(m) == {"api": "new", "api-2": "new"}, r.stdout + r.stderr + str(m.log()))
check("no drain is left", not m.leases, m.leases)
m.close()

print("the waits between the tries")
m = Machine({"api": 1})
m.put("state/listings", "always-fails")
r = m.python("-c", "import os, sys; sys.path.insert(0, sys.argv[1]); del os.environ['SLOP_ROLL_TIMES']; import node; waits = []; node.time.sleep = waits.append; print(node.Node().fresh_rows({}), waits)", os.path.join(ROOT, "scripts/fleet"))
check("are one and three seconds", r.stdout.endswith("{} [1.0, 3.0]\n"), r.stdout + r.stderr)
m.close()

print("docker answers, but not with a readable list")
for how in ("part", "cut", "text", "bytes", "nameless", "stateless"):
    m = Machine({"api": 3})
    listings(m, f"{how} {how}")
    r = m.run("--roll", "api", tag="new")
    check(f"{how}, twice: {ONE_BY_ONE}", r.returncode == 0 and rolled(m) == ROLLED and m.log().count(f"listing {how}") == 2, r.stdout + r.stderr + str(m.log()))
    before = images(m)
    listings(m, f"always-{how}")
    r = m.run("--roll", "api", tag="late")
    check(f"{how}, every time: the run stops and touches nothing", r.returncode != 0 and "in 3 tries" in r.stderr and images(m) == before, r.stdout + r.stderr)
    one_out(m)
    m.close()

print("good answers are taken at the first try")
for how in ("array", "noise"):
    m = Machine({"api": 3})
    listings(m, f"always-{how}")
    r = m.run("--roll", "api", tag="new")
    check(f"{how}: {ONE_BY_ONE}", r.returncode == 0 and rolled(m) == ROLLED and m.log().count(f"listing {how}") == 5, r.stdout + r.stderr + str(m.log()))
    one_out(m)
    m.close()
for how in ("good", "null"):
    m = Machine({"api": 3})
    for name in os.listdir(os.path.join(m.state, "up")):
        os.unlink(os.path.join(m.state, "up", name))
    listings(m, f"good {how}")
    r = m.run("--start", tag="new")
    check(f"an empty answer ({how}) still means nothing runs, and all three start at once", r.returncode == 0 and images(m) == {"api": "new", "api-2": "new", "api-3": "new"} and rolled(m) == [] and "asking again" not in r.stdout, r.stdout + r.stderr + str(m.log()))
    m.close()

print("three services roll side by side and one listing fails")
m = Machine({"api": 2, "chat": 2, "events": 2})
listings(m, "fails")
r = m.run("--roll", "api,chat,events", tag="new")
check("every instance is drained", r.returncode == 0 and sorted(l for l in m.log() if l.startswith("drained")) == [f"drained {instance(s, i)}" for s in APPS for i in (1, 2)], r.stdout + r.stderr + str(m.log()))
one_out(m)
m.close()

print("a dry run doesn't need docker's answer")
m = Machine({"api": 3})
listings(m, "always-fails")
r = m.run("--start", "--dry-run", tag="new")
check("it prints its steps and ends well", r.returncode == 0 and "[dry-run]" in r.stdout and set(images(m).values()) == {"same"}, r.stdout + r.stderr)
m.close()

print(f"\n{passed} passed, {failed} failed")
sys.exit(failed > 0)
PY
