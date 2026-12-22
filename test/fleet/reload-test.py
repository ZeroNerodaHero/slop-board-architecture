#!/usr/bin/env python3
import asyncio
import http.client
import json
import os
import random
import re
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "test/fleet"))
import sign

CADDY = os.environ.get("CADDY_BIN") or shutil.which("caddy")
API = os.environ.get("FLEET_BIN", f"{ROOT}/target/debug/api")
SINGLES = int(os.environ.get("SINGLES", "7"))
PAIRS = int(os.environ.get("PAIRS", "30"))
NODE_DELAY = 0.047
AFTER_TICK = [0.0, 0.005, 0.01]
CHECK_EVERY = 5.0
API_PORTS = [4000, 4012, 4013]
CHAT_PORTS = [4100, 4022, 4023]
EVENTS_PORTS = [4101, 4032, 4033]
NODE_PORTS = API_PORTS + CHAT_PORTS + EVENTS_PORTS + [4300]
FLEET_PORT, TLS_PORT, INNER_PORT, PLAIN_PORT = 24400, 28443, 28081, 28080
SECRET = "0123456789abcdef" * 4

checks = []
answers = []
failures = []
stop = threading.Event()


def fake_node(ready):
    async def serve(reader, writer):
        port = writer.get_extra_info("sockname")[1]
        try:
            while True:
                head = await reader.readuntil(b"\r\n\r\n")
                if port == API_PORTS[0] and b"GET /api/health " in head and b"Go-http-client" in head:
                    checks.append(time.time())
                await asyncio.sleep(NODE_DELAY)
                body = b'{"ok":true,"build":"aaaaaaa"}'
                writer.write(b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: %d\r\n\r\n" % len(body) + body)
                await writer.drain()
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        finally:
            writer.close()

    async def main():
        for port in NODE_PORTS:
            await asyncio.start_server(serve, "127.0.0.1", port)
        ready.set()
        await asyncio.Event().wait()

    asyncio.run(main())


def caddyfile(work):
    text = open(f"{ROOT}/frontend/Caddyfile.edge").read()
    for old, new in [
        ("/certs/", f"{work}/"),
        ("servers :443", f"servers :{TLS_PORT}"),
        ("servers :8081", f"servers :{INNER_PORT}"),
        ("\n:443 {", f"\n:{TLS_PORT} {{"),
        ("http://:8081 {", f"http://:{INNER_PORT} {{"),
        ("http:// {\n", f"http://:{PLAIN_PORT} {{\n"),
        ("10.66.7.2", "127.0.0.1"),
    ]:
        assert old in text, old
        text = text.replace(old, new)
    return re.sub(r"https://([a-z*]+\.nodentity\.xyz) \{", rf"https://\1:{TLS_PORT} {{", text)


class Admin(http.client.HTTPConnection):
    def __init__(self, path):
        super().__init__("localhost", timeout=10)
        self.path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(10)
        self.sock.connect(self.path)


def admin(sock, method, body=None):
    c = Admin(sock)
    c.request(method, "/config/apps/http/servers", body=body, headers={"content-type": "application/json"})
    r = c.getresponse()
    out = r.read()
    c.close()
    assert r.status == 200, (r.status, out[:200])
    return out


def routes_to(ports, value):
    if isinstance(value, dict):
        dials = [u.get("dial") for u in value.get("upstreams") or []]
        if value.get("handler") == "reverse_proxy" and dials and set(dials) <= {f"127.0.0.1:{p}" for p in ports}:
            yield value
        for child in value.values():
            yield from routes_to(ports, child)
    elif isinstance(value, list):
        for child in value:
            yield from routes_to(ports, child)


def literal(name, value):
    return b"\x00" + bytes([len(name)]) + name + bytes([len(value)]) + value


def frame(kind, flags, stream, payload):
    return len(payload).to_bytes(3, "big") + bytes([kind, flags]) + stream.to_bytes(4, "big") + payload


REQUEST = literal(b":method", b"GET") + literal(b":scheme", b"https") + literal(b":authority", b"nodentity.xyz") + literal(b":path", b"/api/dms") + literal(b"cookie", b"__Host-login=x")
TLS = ssl._create_unverified_context()
TLS.set_alpn_protocols(["h2"])


def visit(requests):
    raw = socket.create_connection(("127.0.0.1", TLS_PORT), timeout=8)
    time.sleep(0.01)
    conn = TLS.wrap_socket(raw, server_hostname="nodentity.xyz")
    time.sleep(0.01)
    conn.sendall(b"PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n" + frame(4, 0, 0, b""))
    buf = b""
    for n in range(requests):
        stream, sent = 2 * n + 1, time.time()
        status, size, ended, leaving = None, 0, False, False
        conn.sendall(frame(1, 5, stream, REQUEST))
        while not ended:
            got = conn.recv(65536)
            if not got:
                break
            buf += got
            while len(buf) >= 9 and len(buf) >= 9 + int.from_bytes(buf[:3], "big"):
                length = int.from_bytes(buf[:3], "big")
                kind, flags, sid, payload = buf[3], buf[4], int.from_bytes(buf[5:9], "big") & 0x7FFFFFFF, buf[9:9 + length]
                buf = buf[9 + length:]
                leaving |= kind == 7
                if sid == stream and kind == 1:
                    status = 200 if payload[:1] == b"\x88" else 503
                if sid == stream and kind == 0:
                    size += length
                ended |= sid == stream and kind in (0, 1) and bool(flags & 1)
        answers.append((sent, status, size, time.time() - sent))
        if leaving or not ended or stop.is_set():
            break
    conn.close()


def visitor(requests):
    while not stop.is_set():
        try:
            visit(requests)
        except OSError as e:
            answers.append((time.time(), f"closed: {e.strerror or type(e).__name__}", 0, 0))
        time.sleep(random.uniform(0, 0.02))


def two_configs(sock):
    now = json.loads(admin(sock, "GET"))
    turned = json.loads(json.dumps(now))
    for route in routes_to(API_PORTS, turned):
        route["upstreams"] = route["upstreams"][1:] + route["upstreams"][:1]
    return json.dumps(turned), json.dumps(now)


def single_reloads(sock):
    configs = two_configs(sock)
    seen = len(checks)
    while len(checks) == seen:
        time.sleep(0.002)
    time.sleep(0.02)
    for i in range(SINGLES):
        time.sleep(max(0, checks[-1] + CHECK_EVERY + AFTER_TICK[i % len(AFTER_TICK)] - time.time()))
        admin(sock, "PATCH", configs[i % 2])
        time.sleep(0.1)


def paired_reloads(sock):
    configs = two_configs(sock)
    for _ in range(PAIRS):
        for config in configs:
            admin(sock, "PATCH", config)
        time.sleep(0.3)


def cut_off(work):
    with open(f"{work}/caddy.log") as f:
        return sum("HTTP request failed" in line and "stopping apps" in line for line in f)


def judge(what, reloads, run, work, sock):
    since, before = time.time(), cut_off(work)
    run(sock)
    time.sleep(0.5)
    cut = cut_off(work) - before
    mine = [a for a in answers if a[0] >= since]
    down = [a for a in mine if a[1] == 503]
    print(f"{reloads} {what}: {cut} checks cut off, {len(mine)} requests, {len(down)} x 503 {dict(Counter(a[2] for a in down))}, answers {dict(Counter(str(a[1]) for a in mine))}")
    if down:
        print(f"  the 503s were answered in {min(a[3] for a in down) * 1000:.1f} to {max(a[3] for a in down) * 1000:.1f} ms")
        failures.append(f"{what}: {len(down)} visitors got a 503 while every api was healthy")
    if cut < 3 * reloads:
        failures.append(f"{what}: too few checks were cut off, so this run proves nothing")
    if not any(a[1] == 200 for a in mine):
        failures.append(f"{what}: nobody was served")


def main():
    assert CADDY, "set CADDY_BIN"
    for port in NODE_PORTS + [FLEET_PORT, TLS_PORT, INNER_PORT, PLAIN_PORT]:
        with socket.socket() as s:
            assert s.connect_ex(("127.0.0.1", port)) != 0, f"port {port} is taken"
    work = tempfile.mkdtemp(prefix="reload-")
    procs = []
    try:
        ready = threading.Event()
        threading.Thread(target=fake_node, args=(ready,), daemon=True).start()
        assert ready.wait(5), "the fake node didn't start"
        os.makedirs(f"{work}/fleet/nodes/pc1")
        os.makedirs(f"{work}/data")
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", f"{work}/key.pem", "-out", f"{work}/cert.pem", "-days", "2", "-subj", "/CN=nodentity.xyz"], check=True, capture_output=True)
        with open(f"{work}/Caddyfile", "w") as f:
            f.write(caddyfile(work))
        with open(f"{work}/fleet/registry.tsv", "w") as f:
            f.write("pc1\t127.0.0.1\tx\tyes\tx\tx\t10\n")
        for name, value in (("secret", SECRET), ("ops_token", "t" * 32)):
            with open(f"{work}/fleet/nodes/pc1/{name}", "w") as f:
                f.write(value)
        sock = f"{work}/a.sock"
        env = {"PATH": os.environ["PATH"], "HOME": work}
        log = open(f"{work}/caddy.log", "w")
        procs.append(subprocess.Popen([CADDY, "run", "--config", f"{work}/Caddyfile", "--adapter", "caddyfile"], stdout=log, stderr=log, env={**env, "CADDY_ADMIN": f"unix/{sock}"}))
        time.sleep(1.5)
        hub = {"FLEET_DIR": f"{work}/fleet", "DATA_DIR": f"{work}/data", "PORT": str(FLEET_PORT), "CADDY_ADMIN_SOCKET": sock, "FLEET_SCALE_REALTIME": "1", "FLEET_HUB_HAS_SERVICES": "0", "MAINT_FLAG": f"{work}/down", "OPS_TOKEN": "o" * 32, "RUST_LOG": "info", "BUILD": "aaaaaaa"}
        fleet_log = open(f"{work}/fleet.log", "w")
        procs.append(subprocess.Popen([API, "fleet"], env={**env, **hub}, stdout=fleet_log, stderr=fleet_log))
        for _ in range(100):
            with socket.socket() as s:
                if s.connect_ex(("127.0.0.1", FLEET_PORT)) == 0:
                    break
            time.sleep(0.2)
        status, text, _ = sign.call(FLEET_PORT, "/node/register", "pc1", SECRET, {"services": ["api", "chat", "events"], "replicas": {"api": 3, "chat": 3, "events": 3}})
        assert status == 200, text
        for _ in range(60):
            time.sleep(1)
            servers = json.loads(admin(sock, "GET"))
            routes = [r for ports in (API_PORTS, CHAT_PORTS, EVENTS_PORTS) for r in routes_to(ports, servers)]
            if len(routes) == 6 and all(len(r["upstreams"]) == 3 and "health_checks" in r for r in routes):
                break
        else:
            raise AssertionError("fleet never routed the three of each")
        time.sleep(1)
        print("caddy", subprocess.run([CADDY, "version"], capture_output=True, text=True).stdout.split()[0], "active checks", routes[0]["health_checks"]["active"])

        procs[1].terminate()
        procs[1].wait()
        for i in range(24):
            threading.Thread(target=visitor, args=(1 if i % 2 else 400,), daemon=True).start()
        judge("single reloads during a routine check", SINGLES, single_reloads, work, sock)
        judge("pairs of reloads back to back", PAIRS, paired_reloads, work, sock)
        stop.set()
        if os.path.exists(f"{work}/down"):
            failures.append("the maintenance flag was on")
    finally:
        stop.set()
        for p in reversed(procs):
            if p.poll() is None:
                p.terminate()
                p.wait()
        if os.environ.get("KEEP"):
            print("kept", work)
        else:
            shutil.rmtree(work, ignore_errors=True)
    for why in failures:
        print("FAIL", why)
    print("failed" if failures else "ok")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
