#!/usr/bin/env python3
import asyncio
import importlib.util
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("reload_test", f"{HERE}/reload-test.py")
rig = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rig)

BREAK = float(os.environ.get("BREAK", "2"))
WATCH = 32
HEALED_WITHIN = 3
ROUTES = {"api": ("/api/dms", "POST"), "signed-out api": ("/api/feed", "GET"), "chat": ("/chat/x", "GET"), "events": ("/events", "GET")}

line = {"up": True}
answers = []
stop = threading.Event()


def fake_node(ready):
    listeners, visitors = [], set()

    async def serve(reader, writer):
        visitors.add(writer)
        try:
            while True:
                head = await reader.readuntil(b"\r\n\r\n")
                if b"POST " in head:
                    await reader.readexactly(2)
                writer.write(b'HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 29\r\n\r\n{"ok":true,"build":"aaaaaaa"}')
                await writer.drain()
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        finally:
            visitors.discard(writer)
            writer.close()

    async def main():
        while True:
            if line["up"] and not listeners:
                for port in rig.NODE_PORTS:
                    listeners.append(await asyncio.start_server(serve, "127.0.0.1", port))
                ready.set()
            if not line["up"] and listeners:
                for listener in listeners:
                    listener.close()
                listeners.clear()
                for writer in list(visitors):
                    writer.transport.abort()
            await asyncio.sleep(0.02)

    asyncio.run(main())


def ask(name):
    path, method = ROUTES[name]
    sent = time.time()
    try:
        with socket.create_connection(("127.0.0.1", rig.TLS_PORT), timeout=15) as raw, PLAIN.wrap_socket(raw, server_hostname="nodentity.xyz") as conn:
            cookie = "" if "out" in name else "cookie: __Host-login=x\r\n"
            body = "{}" if method == "POST" else ""
            conn.sendall(f"{method} {path} HTTP/1.1\r\nhost: nodentity.xyz\r\nconnection: close\r\n{cookie}content-length: {len(body)}\r\n\r\n{body}".encode())
            first = conn.recv(4096).split()
            answers.append((name, sent, first[1].decode() if len(first) > 1 else "cut off", time.time() - sent))
    except OSError as e:
        answers.append((name, sent, type(e).__name__, time.time() - sent))


def visitor(name):
    while not stop.is_set():
        threading.Thread(target=ask, args=(name,), daemon=True).start()
        time.sleep(0.25)


PLAIN = rig.ssl._create_unverified_context()


def main():
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    assert rig.CADDY, "set CADDY_BIN"
    for port in rig.NODE_PORTS + [rig.FLEET_PORT, rig.TLS_PORT, rig.INNER_PORT, rig.PLAIN_PORT]:
        with socket.socket() as s:
            assert s.connect_ex(("127.0.0.1", port)) != 0, f"port {port} is taken"
    work = tempfile.mkdtemp(prefix="short-break-")
    procs, failures = [], []
    try:
        ready = threading.Event()
        threading.Thread(target=fake_node, args=(ready,), daemon=True).start()
        assert ready.wait(5), "the fake node didn't start"
        os.makedirs(f"{work}/fleet/nodes/pc1")
        os.makedirs(f"{work}/data")
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", f"{work}/key.pem", "-out", f"{work}/cert.pem", "-days", "2", "-subj", "/CN=nodentity.xyz"], check=True, capture_output=True, timeout=60)
        with open(f"{work}/Caddyfile", "w") as f:
            f.write(rig.caddyfile(work).replace("cache:8080", f"127.0.0.1:{rig.INNER_PORT}"))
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
        time.sleep(1)
        print("caddy", subprocess.run([rig.CADDY, "version"], capture_output=True, text=True, timeout=20).stdout.split()[0], "passive checks", routes[0]["health_checks"]["passive"])
        for name in ROUTES:
            threading.Thread(target=visitor, args=(name,), daemon=True).start()
        time.sleep(3)
        gone = time.time()
        line["up"] = False
        time.sleep(BREAK)
        line["up"] = True
        back = time.time()
        time.sleep(WATCH)
        stop.set()
        time.sleep(4)
        for name in ROUTES:
            mine = [a for a in answers if a[0] == name]
            bad = [a for a in mine if a[2] != "200"]
            last = max((a[1] - back for a in bad), default=0)
            print(f"{name}: {len(mine)} asked, {len(bad)} failed, the last of them asked {max(last, 0):.1f} s after a break of {BREAK:g} s")
            if any(a[1] < gone for a in bad) or not mine:
                failures.append(f"{name}: failed before the break, so this run proves nothing")
            if not any(gone - 1 <= a[1] <= back and (a[2] != "200" or a[3] > 0.5) for a in mine):
                failures.append(f"{name}: nobody noticed the break, so this run proves nothing")
            if last > HEALED_WITHIN:
                failures.append(f"{name}: still refused {last:.1f} s after the line was back")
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
