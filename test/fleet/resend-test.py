#!/usr/bin/env python3
import importlib.util
import json
import os
import shutil
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("reload_test", f"{HERE}/reload-test.py")
rig = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rig)

BODY = b'{"a":1}'
BIG = b"z" * 16000
HEALTH = b'{"ok":true,"build":"aaaaaaa"}'
UPGRADE = b"connection: Upgrade\r\nupgrade: websocket\r\nsec-websocket-version: 13\r\nsec-websocket-key: AAAAAAAAAAAAAAAAAAAAAA==\r\n"
GAP = 1
LEFT_OUT = 5

reached = {}
listeners = {}


def instance(conn):
    with conn:
        try:
            got = b""
            while b"\r\n\r\n" not in got:
                more = conn.recv(65536)
                if not more:
                    return
                got += more
            path = got.split()[1].decode()
            if path.startswith(("/api/try/", "/rt/")):
                reached[path] = reached.get(path, 0) + 1
                if reached[path] == 1 and "/cut-" in path:
                    time.sleep(0.05)
                    return
            if b"upgrade: websocket" in got.lower():
                conn.sendall(b"HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: websocket\r\nsec-websocket-accept: ICX+Yqv66kxgM0FcWaLWlFLwTAI=\r\n\r\n")
                conn.sendall(conn.recv(100))
                return
            conn.sendall(b"HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-type: application/json\r\ncontent-length: %d\r\n\r\n" % len(HEALTH) + HEALTH)
            conn.shutdown(socket.SHUT_WR)
            while conn.recv(65536):
                pass
        except OSError:
            pass


def listen(port):
    listener = socket.create_server(("127.0.0.1", port), backlog=100)
    listener.settimeout(0.1)
    listeners[port] = listener

    def accept():
        while True:
            try:
                conn, _ = listener.accept()
            except TimeoutError:
                continue
            except OSError:
                return
            conn.settimeout(20)
            threading.Thread(target=instance, args=(conn,), daemon=True).start()

    threading.Thread(target=accept, daemon=True).start()


def connect(protocol):
    tls = ssl._create_unverified_context()
    tls.set_alpn_protocols([protocol])
    conn = tls.wrap_socket(socket.create_connection(("127.0.0.1", rig.TLS_PORT), timeout=15), server_hostname="nodentity.xyz")
    assert conn.selected_alpn_protocol() == protocol
    return conn


def http1(method, headers=b"", body=b""):
    def ask(path):
        with connect("http/1.1") as conn:
            conn.sendall(f"{method} {path} HTTP/1.1\r\nhost: nodentity.xyz\r\ncookie: __Host-login=x\r\n".encode() + headers + b"\r\n" + body)
            first = conn.recv(4096).split()
            status = int(first[1]) if len(first) > 1 else 0
            if status == 101:
                conn.sendall(b"hello")
                assert conn.recv(100) == b"hello", "the socket carries nothing"
            return status

    return ask


def http2(method, parts=(), headers=b""):
    def ask(path):
        with connect("h2") as conn:
            head = rig.literal(b":method", method.encode()) + rig.literal(b":scheme", b"https") + rig.literal(b":authority", b"nodentity.xyz") + rig.literal(b":path", path.encode()) + rig.literal(b"cookie", b"__Host-login=x") + headers
            data = b"".join(rig.frame(0, i == len(parts) - 1, 1, part) for i, part in enumerate(parts))
            conn.sendall(b"PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n" + rig.frame(4, 0, 0, b"") + rig.frame(1, 4 if parts else 5, 1, head) + data)
            buf = b""
            while True:
                while len(buf) >= 9 and len(buf) >= 9 + int.from_bytes(buf[:3], "big"):
                    length = int.from_bytes(buf[:3], "big")
                    kind, payload = buf[3], buf[9:9 + length]
                    buf = buf[9 + length:]
                    if kind == 1:
                        return 200 if payload[:1] == b"\x88" else 503
                    if kind == 3:
                        return 0
                more = conn.recv(65536)
                if not more:
                    return 0
                buf += more

    return ask


LENGTH = b"content-length: %d\r\n" % len(BODY)
CHUNKED = b"transfer-encoding: chunked\r\n"
H2_LENGTH = rig.literal(b"content-length", b"%d" % len(BODY))
AGAIN = {
    "GET": http1("GET"),
    "GET, length 0": http1("GET", b"content-length: 0\r\n"),
    "GET, chunked and empty": http1("GET", CHUNKED, b"0\r\n\r\n"),
    "GET, HTTP/2": http2("GET"),
    "GET, HTTP/2, length 0": http2("GET", (), rig.literal(b"content-length", b"0")),
    "GET, HTTP/2, an empty frame": http2("GET", [b""]),
    "socket": http1("GET", UPGRADE),
}
ONCE = {
    "GET with a body": http1("GET", LENGTH, BODY),
    "GET with a chunked body": http1("GET", CHUNKED, b"%x\r\n%s\r\n0\r\n\r\n" % (len(BODY), BODY)),
    "GET with a body, HTTP/2": http2("GET", [BODY], H2_LENGTH),
    "GET with a body, HTTP/2, no length": http2("GET", [BODY]),
    "GET with a big body, HTTP/2, no length": http2("GET", [BIG] * 4),
    "POST": http1("POST", LENGTH, BODY),
    "POST without a body": http1("POST", b"content-length: 0\r\n"),
    "POST, HTTP/2, no length": http2("POST", [BODY]),
}


def judge():
    failures = []
    for n, (name, ask) in enumerate([*AGAIN.items(), *ONCE.items()]):
        path = f"/rt/cut-{n}" if name == "socket" else f"/api/try/cut-{n}"
        status = ask(path)
        time.sleep(GAP)
        times = reached.get(path, 0)
        served = status == (101 if name == "socket" else 200)
        print(f"{name}: cut off once, sent {times} times, answered {status}")
        if (times, served) != ((2, True) if name in AGAIN else (1, False)):
            failures.append(f"{name}: sent {times} times and answered {status}")
    time.sleep(LEFT_OUT)
    listeners[rig.API_PORTS[0]].close()
    time.sleep(0.5)
    slowest = 0
    for n in range(24):
        path, sent = f"/api/try/closed-{n}", time.time()
        status = (AGAIN["GET"], ONCE["POST"], ONCE["GET with a body"], ONCE["POST, HTTP/2, no length"])[n % 4](path)
        slowest = max(slowest, time.time() - sent)
        if (reached.get(path), status) != (1, 200):
            failures.append(f"{path}: one instance takes no connection, sent {reached.get(path)} times and answered {status}")
    print(f"one instance takes no connection: 24 asked, the slowest took {slowest:.2f} s")
    if slowest < 0.25:
        failures.append("nobody was sent to the closed instance, so this run proves nothing")
    return failures


def main():
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    assert rig.CADDY, "set CADDY_BIN"
    for port in rig.NODE_PORTS + [rig.FLEET_PORT, rig.TLS_PORT, rig.INNER_PORT, rig.PLAIN_PORT]:
        with socket.socket() as s:
            assert s.connect_ex(("127.0.0.1", port)) != 0, f"port {port} is taken"
    work = tempfile.mkdtemp(prefix="resend-")
    procs, failures = [], []
    try:
        for port in rig.NODE_PORTS:
            listen(port)
        os.makedirs(f"{work}/fleet/nodes/pc1")
        os.makedirs(f"{work}/data")
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", f"{work}/key.pem", "-out", f"{work}/cert.pem", "-days", "2", "-subj", "/CN=nodentity.xyz"], check=True, capture_output=True, timeout=60)
        with open(f"{work}/Caddyfile", "w") as f:
            f.write(rig.caddyfile(work))
        with open(f"{work}/fleet/registry.tsv", "w") as f:
            f.write("pc1\t127.0.0.1\tx\tyes\tx\tx\t10\n")
        for name, value in (("secret", rig.SECRET), ("ops_token", "t" * 32)):
            with open(f"{work}/fleet/nodes/pc1/{name}", "w") as f:
                f.write(value)
        sock = f"{work}/a.sock"
        env = {"PATH": os.environ["PATH"], "HOME": work}
        log = open(f"{work}/caddy.log", "w")
        procs.append(subprocess.Popen([rig.CADDY, "run", "--config", f"{work}/Caddyfile", "--adapter", "caddyfile"], stdout=log, stderr=log, env={**env, "CADDY_ADMIN": f"unix/{sock}"}))
        time.sleep(1.5)
        hub = {"FLEET_DIR": f"{work}/fleet", "DATA_DIR": f"{work}/data", "PORT": str(rig.FLEET_PORT), "CADDY_ADMIN_SOCKET": sock, "FLEET_SCALE_REALTIME": "1", "FLEET_HUB_HAS_SERVICES": "0", "MAINT_FLAG": f"{work}/down", "OPS_TOKEN": "o" * 32, "RUST_LOG": "info", "BUILD": "aaaaaaa", "HTTPS_PROXY": "http://127.0.0.1:9"}
        fleet_log = open(f"{work}/fleet.log", "w")
        procs.append(subprocess.Popen([rig.API, "fleet"], env={**env, **hub}, stdout=fleet_log, stderr=fleet_log))
        for _ in range(100):
            with socket.socket() as s:
                if s.connect_ex(("127.0.0.1", rig.FLEET_PORT)) == 0:
                    break
            time.sleep(0.2)
        status, text, _ = rig.sign.call(rig.FLEET_PORT, "/node/register", "pc1", rig.SECRET, {"services": ["api", "chat", "events"], "replicas": {"api": 3, "chat": 3, "events": 3}})
        assert status == 200, text
        for _ in range(60):
            time.sleep(1)
            servers = json.loads(rig.admin(sock, "GET"))
            routes = [r for ports in (rig.API_PORTS, rig.CHAT_PORTS, rig.EVENTS_PORTS) for r in rig.routes_to(ports, servers)]
            if len(routes) == 6 and all(len(r["upstreams"]) == 3 and "health_checks" in r for r in routes):
                break
        else:
            raise AssertionError("fleet never routed the three of each")
        procs[1].terminate()
        procs[1].wait()
        time.sleep(1)
        print("caddy", subprocess.run([rig.CADDY, "version"], capture_output=True, text=True, timeout=20).stdout.split()[0], routes[0]["load_balancing"])
        failures += judge()
    finally:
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
