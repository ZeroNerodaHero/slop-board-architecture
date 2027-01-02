import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LOCK = threading.Lock()
HITS = {}
GONE = set()
BUSY = set()
HEAD = b'<title>site</title><meta property="og:title" content="site">'
PAD = "x" * 2048

SHARED = "public, max-age=0, s-maxage=60"
ROUTES = {
    "/api/users/alice": ("application/json", SHARED, None),
    "/api/users/gone": ("application/json", SHARED, None),
    "/api/users/carol": ("application/json", SHARED, None),
    "/api/boards": ("application/json", "public, max-age=0, s-maxage=30", None),
    "/api/feed": ("application/json", "public, max-age=0, s-maxage=2", None),
    "/api/private": ("application/json", "private, no-store", None),
    "/api/zero": ("application/json", "public, max-age=0", None),
    "/api/cookie": ("application/json", "public, max-age=60", "seen=1; Path=/"),
    "/api/chat-images/pic": ("image/png", "public, max-age=3600, s-maxage=3600", None),
}
HEADS = {
    "/api/og/head/": "public, max-age=0, s-maxage=300",
    "/api/og/head/groups/busy": "public, max-age=0, s-maxage=1",
    "/api/og/head/board/linux/why-debian-is": "public, max-age=0, s-maxage=300",
    "/api/og/head/board/linux/why-debian-is/44": "public, max-age=0, s-maxage=300",
}
SENDER_ASKS = {"/api/sender": 1, "/api/og/head/sender": 1, "/api/og/head/groups/sender": 2}
SENDERS = []


class Origin(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def send(self, status, ctype, cache, cookie, body):
        with LOCK:
            HITS[self.path] = HITS.get(self.path, 0) + 1
            n = HITS[self.path]
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", cache)
        self.send_header("Vary", "Cookie")
        self.send_header("X-Origin-Hits", str(n))
        self.send_header("X-Origin-Cookie", "1" if self.headers.get("Cookie") else "0")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in BUSY:
            return self.send(429, "application/json", "private, no-store", None, b'{"error":"busy"}')
        if path in SENDER_ASKS:
            SENDERS.append(self.headers.get("X-Forwarded-For") or "nobody")
            told = " ".join(dict.fromkeys(SENDERS[-SENDER_ASKS[path]:]))
            return self.send(200, "text/html; charset=utf-8", "private, no-store", None, f'<meta name="sender" content="{told}">'.encode())
        if path in HEADS:
            return self.send(200, "text/html; charset=utf-8", HEADS[path], None, HEAD)
        if path == "/api/og/head/login":
            return self.send(500, "application/json", "private, no-store", None, b'{"error":"down"}')
        route = ROUTES.get(path)
        if route is None or path in GONE:
            return self.send(404, "application/json", "private, no-store", None, b'{"error":"gone"}')
        ctype, cache, cookie = route
        body = json.dumps({"path": self.path, "pad": PAD}).encode()
        self.send(200, ctype, cache, cookie, body)

    do_HEAD = do_GET

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            self.rfile.read(length)
        if self.path.startswith("/api/_down/"):
            GONE.add("/api/" + self.path[len("/api/_down/"):])
            return self.send(204, "application/json", "private, no-store", None, b"")
        if self.path.startswith("/api/_busy/"):
            BUSY.add("/api/" + self.path[len("/api/_busy/"):])
            return self.send(204, "application/json", "private, no-store", None, b"")
        self.send(404, "application/json", "private, no-store", None, b"")


ThreadingHTTPServer(("0.0.0.0", 4000), Origin).serve_forever()
