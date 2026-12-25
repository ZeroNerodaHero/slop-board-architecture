import asyncio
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
PAUSE, PAUSE_NEW = 0.004, 0.014
PATH = b"/version.json"
HOST = b"nodentity.xyz"
DATA, HEADERS, RESET, SETTINGS, PING, GOAWAY = 0, 1, 3, 4, 6, 7
END_STREAM, END_HEADERS, ACK = 1, 4, 1
STATUS_200 = 0x88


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


class Lost(Exception):
    pass


class Kept:
    def __init__(self, tls):
        self.tls, self.buf, self.closing, self.asked = tls, b"", False, 0

    def more(self):
        got = self.tls.recv(65536)
        if not got:
            raise Lost("closed")
        self.buf += got

    def take(self):
        pass

    def usable(self):
        self.tls.setblocking(False)
        try:
            while not self.closing:
                self.more()
                self.take()
        except ssl.SSLWantReadError:
            pass
        except (OSError, Lost):
            self.closing = True
        self.tls.settimeout(5)
        return not self.closing


class Http1(Kept):
    alpn = "http/1.1"

    def ask(self):
        self.tls.sendall(b"GET " + PATH + b" HTTP/1.1\r\nHost: " + HOST + b"\r\n\r\n")
        while b"\r\n\r\n" not in self.buf:
            self.more()
        head, self.buf = self.buf.split(b"\r\n\r\n", 1)
        lines = head.lower().split(b"\r\n")
        fields = dict(line.split(b": ", 1) for line in lines[1:])
        length = int(fields[b"content-length"])
        while len(self.buf) < length:
            self.more()
        self.buf = self.buf[length:]
        self.closing = fields.get(b"connection") == b"close"
        return lines[0].split()[1] == b"200"


class Http2(Kept):
    alpn = "h2"

    def __init__(self, tls):
        super().__init__(tls)
        self.last, self.status, self.ended, self.reset = None, {}, set(), set()
        tls.sendall(b"PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n" + self.frame(SETTINGS, 0, 0, b""))

    def frame(self, kind, flags, stream, body):
        return struct.pack(">I", len(body))[1:] + struct.pack(">BBI", kind, flags, stream) + body

    def take(self):
        while len(self.buf) >= 9 and len(self.buf) >= 9 + int.from_bytes(self.buf[:3], "big"):
            end = 9 + int.from_bytes(self.buf[:3], "big")
            kind, flags, stream = struct.unpack(">BBI", self.buf[3:9])
            body, self.buf = self.buf[9:end], self.buf[end:]
            if kind in (SETTINGS, PING) and not flags & ACK:
                self.tls.sendall(self.frame(kind, ACK, 0, body if kind == PING else b""))
            elif kind == GOAWAY:
                self.last, self.closing = int.from_bytes(body[:4], "big"), True
            elif kind == RESET:
                self.reset.add(stream)
            elif kind == HEADERS:
                self.status[stream] = body[0]
            if kind in (DATA, HEADERS) and flags & END_STREAM:
                self.ended.add(stream)

    def ask(self):
        stream = 2 * self.asked + 1
        fields = b"\x82\x87\x01" + bytes([len(HOST)]) + HOST + b"\x04" + bytes([len(PATH)]) + PATH
        self.tls.sendall(self.frame(HEADERS, END_STREAM | END_HEADERS, stream, fields))
        while stream not in self.ended:
            if stream in self.reset:
                raise Lost("reset")
            if self.last is not None and stream > self.last:
                raise Lost("refused")
            self.more()
            self.take()
        return self.status[stream] == STATUS_200


def context(alpn):
    tls = ssl._create_unverified_context()
    tls.set_alpn_protocols([alpn])
    return tls


def opened(host, port, tls):
    step = "connect"
    try:
        raw = socket.create_connection((host, port), timeout=5)
        try:
            raw.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
            raw.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            step = "handshake"
            return tls.wrap_socket(raw, server_hostname="nodentity.xyz")
        except BaseException:
            raw.close()
            raise
    except OSError as e:
        raise Lost(f"{step}: {type(e).__name__}") from e


def in_threads(one, stop, out):
    seen, lock = Counter(), threading.Lock()

    def note(what):
        with lock:
            seen[what] += 1

    def run():
        while not stop.is_set():
            one(note, stop)

    threads = [threading.Thread(target=run) for _ in range(THREADS)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    out.put(seen)


def shake(host, port, stop, out):
    tls = context("h2")

    def one(note, _):
        began = time.time()
        try:
            opened(host, port, tls).close()
            note("new slow" if time.time() - began > SLOW else "new ok")
        except Lost as e:
            note(f"new lost {e}")
        time.sleep(PAUSE_NEW)

    in_threads(one, stop, out)


def keep(kind, host, port, stop, out):
    tls = context(kind.alpn)

    def one(note, stop):
        try:
            sock = opened(host, port, tls)
        except Lost as e:
            note(f"reopen lost {e}")
            time.sleep(PAUSE)
            return
        note("reopen ok")
        with sock:
            conn = None
            while not stop.is_set() and (conn is None or conn.usable()):
                name = kind.alpn if conn and conn.asked else f"{kind.alpn} first"
                try:
                    conn = conn or kind(sock)
                    note(f"{name} ok" if conn.ask() else f"{name} lost wrong answer")
                except (OSError, Lost) as e:
                    note(f"{name} lost {e if isinstance(e, Lost) else type(e).__name__}")
                    return
                conn.asked += 1
                time.sleep(PAUSE)

    in_threads(one, stop, out)


async def carry(reader, writer, delay):
    late = asyncio.Queue()

    async def read():
        got = b"-"
        while got:
            try:
                got = await reader.read(65536)
            except OSError:
                got = b""
            late.put_nowait((time.monotonic() + delay, got))

    reading = asyncio.create_task(read())
    while True:
        due, got = await late.get()
        await asyncio.sleep(max(0, due - time.monotonic()))
        if not got:
            break
        writer.write(got)
    writer.close()
    await reading


def relay(host, port, delay, ready):
    async def client(reader, writer):
        await asyncio.sleep(delay)
        try:
            far = await asyncio.open_connection(host, port)
        except OSError:
            writer.close()
            return
        await asyncio.gather(carry(reader, far[1], delay), carry(far[0], writer, delay), return_exceptions=True)

    async def serve():
        server = await asyncio.start_server(client, "127.0.0.1", 0)
        ready.put(server.sockets[0].getsockname()[1])
        await server.serve_forever()

    asyncio.run(serve())


def during(host, port, away, command):
    stop, out, ready = mp.Event(), mp.Queue(), mp.Queue()
    far, between = (host, port), None
    if away:
        between = mp.Process(target=relay, args=(host, port, away / 1000, ready), daemon=True)
        between.start()
        far = ("127.0.0.1", ready.get(timeout=10))
    workers = [mp.Process(target=shake, args=(host, port, stop, out)) for _ in range(PROCESSES)]
    workers += [mp.Process(target=keep, args=(kind, *far, stop, out)) for kind in (Http1, Http2) for _ in range(PROCESSES // 2)]
    for w in workers:
        w.start()
    time.sleep(1)
    failed = subprocess.run(command).returncode
    time.sleep(0.5)
    stop.set()
    seen = sum((out.get(timeout=30) for _ in workers), Counter())
    for w in workers:
        w.join()
    if between:
        between.terminate()
    print(json.dumps(seen, sort_keys=True))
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
        during(args[0], int(args[1]), float(args[2]), args[3:])
    elif mode == "updates":
        updates(args[0], int(args[1]), float(args[2]))
