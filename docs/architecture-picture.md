# the repo, in pictures

what runs, what talks to what, what builds into what. the words are in `overview.md` and `spec.md`.

## one machine

```mermaid
flowchart LR
  browser["browser"]

  subgraph box["one machine · docker compose · open 80/tcp 443/tcp 7883/udp"]
    direction TB
    frontend["frontend<br/>caddy · :80 → :443<br/>serves the pages, forwards the rest"]
    api["api<br/>rust axum · :4000<br/>boards, bio"]
    chat["chat<br/>the api binary run as api chat · :4100<br/>text chat, one socket per person per room"]
    events["events<br/>the api binary run as api events · :4100<br/>/events: presence and the pushes, one socket per browser"]
    voice["voice<br/>rust webrtc · ws :7881 · media udp :7883"]
    database[("database<br/>postgres<br/>+ a second database, debug · client_errors")]
    redis[("redis<br/>seen:name sets · events stream · chat streams")]
    s3[("s3<br/>seaweedfs · bucket nodentity<br/>S3_ENDPOINT=off uses this")]
    certs["certs<br/>self-signed cert for PUBLIC_IP<br/>runs once, exits"]
    pages["pages<br/>vite build → volume<br/>runs once, exits"]
  end

  browser -->|"https · pages, /api<br/>wss /chat, wss /events, wss /voice"| frontend
  browser ==>|"webrtc media · udp 7883"| voice

  frontend -->|"/api/*"| api
  frontend -->|"/chat/*"| chat
  frontend -->|"/events"| events
  frontend -->|"/voice"| voice

  api --> database
  api --> redis
  api --> s3
  browser -.->|"POST /api/errors · when a page breaks"| frontend
  chat --> redis
  events -->|"seen:name sets · tails the events stream"| redis
  events -.->|"who is this cookie · the choice"| database

  certs -.->|"certs-data volume"| frontend
  pages -.->|"pages-data volume"| frontend
```

the frontend never touches media packets. voice never serves pages.

## what the frontend does with a url

```mermaid
flowchart LR
  http["http://ip/anything"] -->|"redirect"| https["https://ip"]
  https --> q{"path"}
  q -->|"/api/*"| api["api:4000<br/>json"]
  q -->|"/voice"| voice["voice:7881<br/>websocket · voice channels and calls"]
  q -->|"/chat/*"| chat["chat:4100<br/>websocket · one per person per room"]
  q -->|"/events"| events["events:4100<br/>websocket · one per browser, every page<br/>presence"]
  q -->|"/assets/*"| assets["/srv/assets<br/>hashed js + css · cache forever"]
  q -->|"anything else"| spa["/srv/index.html<br/>no-cache · react router takes it from here"]
  spa --> home["/<br/>boards"]
  spa --> admin["/admin<br/>this box's health + the pages' error reports · ADMIN_NAMES"]
```

## inside chat

```mermaid
flowchart LR
  v1["person"]
  v2["person"]

  subgraph chatbox["chat · the api binary run as api chat · :4100"]
    direction TB
    sock["one websocket per person<br/>/chat/server/channel"]
    task["one task per room with people in it<br/>XREAD BLOCK 5000 chat:cats/general"]
  end

  redis[("redis stream chat:cats/general<br/>last 500 lines · gone 7 days after the last one")]

  v1 & v2 -->|"wss /chat/server/channel"| sock
  sock -->|"hello → history · XREVRANGE 200"| redis
  sock -->|"say → XADD MAXLEN ~500"| redis
  redis -->|"new entries"| task
  task -->|"message · to every socket in the room"| sock
```

the sender sees its own line come back through the stream like everyone else, so order is the same on every screen.

## what builds into what

```mermaid
flowchart LR
  subgraph src["repo"]
    cargo["Cargo.toml workspace<br/>api/ · voice/ · one Cargo.lock"]
    fe["frontend/<br/>react + vite"]
    caddyfile["frontend/Caddyfile"]
  end

  subgraph images["images"]
    apiimg["nodentity-api<br/>api/Dockerfile"]
    voiceimg["voice/Dockerfile"]
    pagesimg["frontend/Dockerfile<br/>node build → alpine holding dist/"]
    caddyimg["caddy:2-alpine"]
    pgimg["postgres:17-alpine"]
    redisimg["redis:7-alpine"]
    osslimg["alpine/openssl"]
  end

  subgraph containers["containers"]
    api["api"]
    chat["chat · api chat"]
    events["events · api events"]
    voice["voice"]
    pages["pages · one-shot"]
    frontend["frontend"]
    database["database"]
    redis["redis"]
    certs["certs · one-shot"]
  end

  subgraph vols["volumes"]
    pagesdata[("pages-data → /srv")]
    certsdata[("certs-data → /certs")]
    dbdata[("database-data")]
    caddydata[("caddy-data · caddy-config")]
  end

  cargo --> apiimg --> api
  apiimg --> chat
  cargo --> voiceimg --> voice
  fe --> pagesimg --> pages
  caddyimg --> frontend
  pgimg --> database
  redisimg --> redis
  osslimg --> certs

  pages -->|"publish-pages.sh · new files first, then stale ones removed"| pagesdata -->|"ro"| frontend
  certs -->|"cert.pem key.pem"| certsdata -->|"ro"| frontend
  caddyfile -.->|"bind mount · recreated when it changed"| frontend
  database --> dbdata
  frontend --> caddydata
```

redis has no volume. who is here clears when it restarts. the database keeps the bio.

## the repo, folder by folder

```text
docker-compose.yml       the services above, their env, ports, volumes
deploy.sh                one command: pick PUBLIC_IP, write .env, build, up, wait for /api/health
test.sh  test/           playwright + chrome with a fake camera: chat, auth, errors
.env  .env.example       PUBLIC_IP, CARGO_BUILD_JOBS, ENV_NAME, ADMIN_NAMES, OPS_TOKEN
Cargo.toml  Cargo.lock   one rust workspace, two members

api/                     → containers api, chat, events
  src/main.rs              axum on :4000: every /api module, /api/health. its first argument picks chat, events, agent, monitor, fleet or node-ctl
  src/chat.rs              `api chat` on :4100. websocket chat on redis streams
  src/events.rs            `api events` on :4100, its own container: the gateway. /events, /online, the seen sets, the events tail. docs/status.md
  src/presence.rs          the word and the choice: presence(), PUT …/presence, the facts onto the events stream
  src/socket.rs            the websocket plumbing chat.rs and events.rs share
  src/debug.rs             POST/GET /api/errors, the debug database. see docs/debugging.md
  Dockerfile               rust:1-bookworm build → debian-slim, one binary

voice/                   → container voice
  src/main.rs              the entry and the shared bits: udp socket, ports, forwarded ip, name rule
  src/voice.rs             ws :7881 · /ws /health /internal/voice. udp 7883 mux. rooms → seats → tracks
  src/media.rs             opus + vp8, nack, twcc
  src/limits.rs            per-address request limits
  src/timings.rs           timings on :9300
  Dockerfile               rust:1-bookworm build → debian-slim, one binary

frontend/                → containers pages (build), frontend (caddy)
  Caddyfile                /api /chat /events /voice, spa fallback, cache headers
  Dockerfile               node build → alpine with dist/ + publish-pages.sh
  vite.config.mts          dev on :42069, proxies /api /chat /events to BACKEND
  src/router.tsx           /  /news  /board  /board/:board  /board/:board/:slug  /groups  /groups/:server/:channel  /login  /signup  /oauth  /people  /profile/:name  /join/:code  /link  /admin  /fleet  /about-me/:name  *   (CrashPage as the error boundary)
  src/app/                 about-me  admin  auth  board  explore  fleet  home  join  link  people  profile, CrashPage  NotFoundPage
  src/infra/api.ts         fetch wrappers for /api
  src/infra/report.ts      the pages' own failures → POST /api/errors (sendBeacon)
  src/infra/events.ts      the /events socket from a tab: the shared worker's port, the per-tab fallback, watch / unwatch
  src/infra/events.worker.ts  the shared worker: one socket per browser, the hello, the watches, the inspector's ring
  src/infra/frames.ts      the frames, the tab↔worker envelope, the ring. pure
  src/infra/theme.ts       the palette: presets, and the derivation of twelve readable colours from a background and an accent
  src/infra/atoms/         chat, auth session state, profile, presence, inspector, settings (chat side, theme, inspector), user-modal (jotai)
  src/shared-components/   Avatar  Button  ChatPanel  Face  GeneratedAvatar  Inspector  PageFrame  StatusLine  UserModal (+ user-modal/)  UserPanel

monitor/                 the monitor's own compose project (api monitor, its caddy): stats.nodentity.xyz on test-machine, or a box of its own. app deploys never touch it. docs/metrics.md
docs/                    overview, spec, chat, architecture, accounts, kubernetes, debugging, this file
```

## deploy

```mermaid
flowchart LR
  ip["pick PUBLIC_IP<br/>arg › env › .env › detect"] --> env["write .env<br/>+ CARGO_BUILD_JOBS from ram<br/>+ ENV_NAME = hostname when empty"] --> build["get pages, api, voice<br/>one at a time · tag = BUILD = last commit touching image-paths"] --> up["compose up -d"] --> wait["poll https://ip/api/health<br/>up to 120s"]
```

```mermaid
flowchart LR
  fe["./scripts/deploy.sh frontend"] --> pagesc["pages rebuilt, files copied<br/>caddy recreated only if the Caddyfile changed"]
  apid["./scripts/deploy.sh api"] --> apic["api + chat swapped<br/>a few seconds of 502"]

  pull["./scripts/deploy.sh --pull"] --> gp["git pull --ff-only"] --> diff{"what changed?"}
  diff -->|"api/**"| apic
  diff -->|"Cargo.toml · Cargo.lock"| apic
  diff -->|"frontend/Caddyfile"| reload["caddy recreated if its mount is stale, else reloaded"]
  diff -->|"other frontend/**"| pagesc
  diff -->|"docker-compose.yml"| compose["compose up -d"]
  diff -->|"docs only"| nothing["nothing"]
```

## from a laptop

```mermaid
flowchart LR
  dev["browser<br/>http://localhost:42069"] --> vite["vite dev server<br/>frontend/ · edits show up live"]
  vite -->|"/api /chat proxied"| stack["the stack<br/>BACKEND, else https://PUBLIC_IP from .env"]

  ts["./scripts/test.sh<br/>optional url"] --> pw["playwright · installed chrome<br/>fake camera + mic"]
  pw -->|"chat · auth · errors"| stack
```
