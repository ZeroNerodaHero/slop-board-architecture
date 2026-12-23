import http.client
import json
import multiprocessing as mp
import socket
import ssl
import struct
import subprocess
import sys
import threading
import time
from collections import Counter

SERVERS = "/config/apps/http/servers"
PROCESSES, THREADS = 4, 8
SLOW = 0.8


class Admin(http.client.HTTPConnection):
    def __init__(self, path):
        super().__init__("localhost", timeout=10)
        self.path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(10)
        self.sock.connect(self.path)


def admin(path, method, body=None):
    c = Admin(path)
    c.request(method, SERVERS, body=body, headers={"content-type": "application/json"})
    r = c.getresponse()
    out = r.read()
    c.close()
    if r.status != 200:
        raise SystemExit(f"caddy admin answered {r.status}: {out[:200]}")
    return out


def turned(value):
    if isinstance(value, dict):
        return {k: v[1:] + v[:1] if k == "upstreams" and isinstance(v, list) else turned(v) for k, v in value.items()}
    if isinstance(value, list):
        return [turned(v) for v in value]
    return value


def shake(host, port, stop, out):
    tls = ssl._create_unverified_context()
    tls.set_alpn_protocols(["h2"])
    seen, lock = Counter(), threading.Lock()

    def one():
        while not stop.is_set():
            step, began = "connect", time.time()
            try:
                with socket.create_connection((host, port), timeout=5) as raw:
                    raw.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
                    step = "handshake"
                    with tls.wrap_socket(raw, server_hostname="nodentity.xyz"):
                        what = "slow" if time.time() - began > SLOW else "ok"
            except OSError as e:
                what = f"dropped {step}: {type(e).__name__}"
            with lock:
                seen[what] += 1
            time.sleep(0.004)

    threads = [threading.Thread(target=one) for _ in range(THREADS)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    out.put(seen)


def during(host, port, command):
    stop, out = mp.Event(), mp.Queue()
    workers = [mp.Process(target=shake, args=(host, port, stop, out)) for _ in range(PROCESSES)]
    for w in workers:
        w.start()
    time.sleep(1)
    failed = subprocess.run(command).returncode
    time.sleep(0.5)
    stop.set()
    seen = sum((out.get(timeout=30) for _ in workers), Counter())
    for w in workers:
        w.join()
    print(json.dumps(seen))
    raise SystemExit(failed)


def updates(path, count, every):
    now = json.loads(admin(path, "GET"))
    configs = json.dumps(turned(now)), json.dumps(now)
    if configs[0] == configs[1]:
        raise SystemExit("no upstreams to turn")
    for i in range(count):
        admin(path, "PATCH", configs[i % 2])
        time.sleep(every)


if __name__ == "__main__":
    mode, args = sys.argv[1], sys.argv[2:]
    if mode == "during":
        during(args[0], int(args[1]), args[2:])
    elif mode == "updates":
        updates(args[0], int(args[1]), float(args[2]))
