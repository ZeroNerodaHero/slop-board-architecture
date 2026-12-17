# status

built. one word next to a name that says whether they are around: `offline`, `online`, `do not disturb`. carried by one websocket per browser, open on every page, which is also the first push channel the site has. plus a way to watch that socket from inside the page. this file is the design and what is in the repo. phases 1 to 5 below are in the repo: `api/src/presence.rs`, `socket.rs`, `events.rs`, the pages' `events.ts`, `events.worker.ts`, `frames.ts`, `presence-atoms.ts`, `inspector-atoms.ts`, `Inspector.tsx`, `test/presence.js`.

two words, on purpose: **presence** is the word next to a name, `offline` `online` `dnd`; read, never chosen. **status** is the one you pick, `online` `dnd` `invisible`; a column and a json field. every id and atom about this says `presence`, so `status` stays free for the column. a **frame** is one websocket message, in or out; a **message** is a chat line.

**the design, kept for its reasons.** the sections below were written before the build. the names in them (files, functions, atoms, fields, routes) are the ones planned then; some shipped under other names and some were never made, and line numbers were dropped because they drift. what is in the repo is the code; check a name there before relying on it.

## the three

| shown | means | who decides | colour |
|---|---|---|---|
| `online` | a browser is open as that name | the connection: a socket for the name is open on the gateway | `increase`, green |
| `do not disturb` | a browser is open, and they said so | them, a choice | the square: `caution`, orange, a dark line through it the way discord's has a bar; the word: `decrease`, red |
| `offline` | no browser open, or they chose to look that way | nobody is connected, or they picked `appear offline` | `textTertiary`, grey |

squares, no radius, like everything here.

one component draws the square everywhere: `PresenceSquare` (`frontend/src/shared-components/PresenceSquare.tsx`, `.cursor/rules/presence.mdc`). `status` is the word (a choice goes through `presenceStatus()`, `invisible` → `offline`); `size` is `corner` (12px, ringed, on a face's bottom right corner: the sidebar, the rail, groups' roster and members strip, chat and DMs, the profile popup, the hover card, the corner panel, the user modal), `word` (10px, before a written word) or `chip` (8px). one square for every state, no icon: only the colour says which, so nothing beside it moves when the word changes. the ids (`#my-presence`, `#presence`, `#modal-presence`) and `data-presence` sit on the square.

## what is there today

- the square in the corner of your picture, bottom left (`UserPanel.tsx`): green for a login, grey for a guest. a colour that means "logged in", not "here". it becomes presence; the `✓` keeps meaning login.
- the chat service, `api chat` on `:4100` (`api/src/chat.rs`): one websocket per reader per room, hello and identify (the cookie; without one a reader), a 20s ping with a 45s idle drop, 8 sockets per ip per room and 32 chat sockets per ip in all, redis streams for fan-out, a 2s drain on SIGTERM. that is four fifths of a gateway. the missing fifth is below.
- `logins.last_seen` moves at most once an hour, on purpose. an hour is not presence. guests have no row.
- no ring buffer anywhere in the pages: the chat keeps its last 500 lines by slicing a fresh array per line (`chat-atoms.ts`). fine at one line a second, wrong at frame rates.

## the rule

```mermaid
flowchart TB
  q{"what is billy?"}
  q -->|"a socket for billy is open · seen:billy has a fresh member"| chose{"users.status"}
  q -->|"no socket"| offline["offline"]
  chose -->|"online, or no row"| online["online"]
  chose -->|"dnd"| dnd["do not disturb"]
  chose -->|"invisible"| offline
```

four lines, in two places that must agree: `presence(name)` in the api for http (`GET /api/users/:name`), and the same four lines in the gateway when it decides what to push. phase 5 below is what makes the two agree within seconds of a crash.

## why a socket, and why this one

the first draft of this plan was a 30s http heartbeat into a redis key. it was sized for "a word that may lag". what it could not do: reach the other tabs and the phone without a round trip and a wait, or carry the notifications `do not disturb` exists to gate. a socket does both, and presence falls out of it: the connection is the fact. hidden tabs stop mattering too: browsers do not throttle websockets in background tabs, and pong frames are the network stack's, not a js timer's.

not a new binary. `api/src/chat.rs` already had the hello, the identify, the ping and idle drop, the per-ip cap, the redis tail on its own connection, the drain; that plumbing was lifted into `socket.rs` and the gateway built on it. it shipped as a second endpoint on the chat's listener and was then given a process and container of its own, `api events` (`events` in compose, `:4100`), so the chat and the data socket are two things that can be deployed, scaled and read apart: caddy sends `/chat/*` to one and `/events` to the other, and `./scripts/deploy.sh api` swaps `api`, `chat` and `events` together (same image).

## the shape

```mermaid
sequenceDiagram
  autonumber
  participant T1 as tab 1
  participant T2 as tab 2 · same browser
  participant WK as events worker · one per browser
  participant G as gateway · api events :4100 · /events
  participant R as redis
  participant D as database
  participant A as api
  participant W as a watcher's worker · another browser

  T1->>WK: attach · hello as billy
  WK->>G: wss /events · {"type":"hello"}
  G->>D: whoami (cookie)
  G->>R: EVAL first-in · ZADD seen:billy now chat-a:17 · EXPIRE 90 · XADD events seen billy 1
  G-->>WK: {"type":"me","name":"billy","presence":"online","status":"online"}
  WK-->>T1: me
  T2->>WK: attach
  WK-->>T2: snapshot · phase, me, presences

  W->>G: {"type":"watch","name":"billy"}
  G->>R: ZCOUNT seen:billy
  G->>D: SELECT status
  G-->>W: {"type":"presence","name":"billy","presence":"online"}

  T1->>A: PUT /api/users/billy/presence {"status":"dnd"}
  A->>D: may_act_as · UPDATE users SET status = 'dnd'
  A->>R: XADD events status billy dnd
  R-->>G: the tail · status billy dnd
  G-->>WK: me · presence dnd · status dnd
  WK-->>T1: me
  WK-->>T2: me
  G-->>W: presence billy dnd
```

every socket follows its own name. so the sender sees its own change come back through the server like everyone else, the chat's rule (`chat.md`), and every tab and every device agrees without a side channel.

## the gateway

`/events` on `api events`, a listener and container of its own (`events.rs`'s `run`), the chat's constants from `socket.rs`: hello within 10s, frames 8 KB at most, a ping every 30s, dropped after 90s of silence, every send under a 10s budget, close frame 1001 on SIGTERM with a 2s drain. one socket per browser, open on every page, home included.

### frames

client → server

```json
{"type":"hello"}
{"type":"watch","name":"billy"}
{"type":"unwatch","name":"billy"}
```

`watch` with `group:<name>` is a room's (`groups.md`): every change to that group from then on as a `group` frame, no word. the room itself is one `GET /api/groups/:group`, and these frames keep it current. a topic, not a name: never given a word, never rechecked. only a socket that may see the group's member list hears it (a public group without adult content, or a login that is a member or a site admin); the gateway checks that on the watch and again around the `access`, `adult`, `joined`, `left`, `banned` and `deleted` facts (`image-moderation.md` "Who hears a group's facts").

the first frame is `hello`. the cookie went with the handshake (it does from inside a worker too, same origin) and the server names the socket after the account. a hello with no cookie is allowed: an anonymous socket, which marks nothing and may still watch names. the pages still put the name box's nick on a guest's hello; the server ignores it. there is no `status` frame: the choice is an http `PUT` (below), and the answer arrives on the socket.

server → client

```json
{"type":"me","name":"billy","presence":"online","status":"online"}
{"type":"presence","name":"alice","presence":"dnd"}
{"type":"renamed","name":"billy","to":"bobby"}
{"type":"group","group":"gaming-0042","what":"joined","who":"alice","avatar":1729000000,"joined":1729000100,"members":3}
{"type":"group","group":"gaming-0042","what":"channel","channel":{"name":"clips","about":"","made_by":"billy"}}
```

`me` comes once after hello (`name` null for an anonymous socket) and again whenever my own presence or status changes; it is the only frame that carries `status`, so `appear offline` is a secret kept: watchers only ever get the derived word. `presence` goes to a name's watchers on change, and only on change (the gateway remembers what each socket was last told, per name). `renamed` (`ids.md`) goes to the account's own sockets, which are the new name from then on, and to the old name's watchers. `group` goes to the sockets watching `group:<name>`: the api's `group` fact spread into the frame as it was written (`groups.md` has every `what`), the gateway forwarding it without knowing its shape. `error` (`say hello first`) closes the socket, as in the chat.

### inside

```mermaid
flowchart LR
  subgraph proc["api events · :4100 · one process, the events container (the chat is another)"]
    direction TB
    ev["/events sockets · one per browser"]
    reg["registry · name → its own sockets · name → its watchers · per socket: what it was last told"]
    tick["per socket, on its 20s ping · ZADD seen:name now sid · EXPIRE 90"]
    tail["one tail task · XREAD BLOCK 5000 events · own connection"]
    re["recompute presence(name) · ZCOUNT seen:name · status"]
    online["GET /online · names with sockets here"]
  end
  redis[("redis · seen:name zsets · events stream")]
  api["api · XADD status"]

  ev --> reg
  ev --> tick --> redis
  api --> redis
  redis --> tail --> re --> reg --> ev
```

- **extract first, add second.** the general plumbing moves out of `chat.rs` into `api/src/socket.rs` with no change of behaviour: `send`/`send_within` made generic over `Serialize` (`chat.rs`), the hello-with-timeout (`chat.rs`), the ping/idle/shutdown half of the loop as a small helper (`chat.rs`), `who_am_i` (the cookie half of `identify`, `chat.rs`), `Who`/`Unknown`, the constants, the upgrade wrapper with its size caps (`chat.rs`). `run` keeps one listener, one shutdown channel, one drain whose predicate becomes "no rooms and no gateway sockets" (`chat.rs`). the chat's own pieces stay where they are.
- **the registry.** chat's rooms are keyed by room and can only count; the gateway's is keyed by name and can address: `name → its own sockets` (for `me`), `name → its watchers` (for `presence`), and per socket the set of names it watches and what it was last told about each. a socket id is `<hostname>:<n>`, so a stale member in redis names the process that left it.
- **here.** on hello, one `EVAL` (the shape of `DEL_IF_HELD_BY`, `main.rs`): trim members older than 90s by score, `ZADD seen:<name> <now_ms> <sid>`, `EXPIRE 90`, and if the set went from empty to one, `XADD events … seen <name> 1`. on close, the mirror: `ZREM`, trim, and if the set is now empty, `XADD … seen <name> 0`. atomic, so two processes cannot race a last-out against a first-in. every 30s, on the ping tick the socket already has (`chat.rs`), a pipelined `ZADD` + `EXPIRE` keeps the member fresh. a member nobody refreshes lapses by score; a set nobody writes lapses by ttl.
- **the tail.** one task per process, not per name: `XREAD BLOCK 5000 COUNT 100 STREAMS events <last>` on its own connection with the response timeout raised past the block, exactly the room reader's recipe (`chat.rs`). on error, reconnect and continue from `last`. on start, begin at `<now_ms − 10000>-0`, not `$`: the last ten seconds replay, so the gap of a deploy costs nothing (deliveries are idempotent, below). subscriptions are an in-process filter over the registry; a blocked `XREAD` cannot change its key list, which is why per-name streams would not do.
- **what the tail does with an entry** for name N: `status` and `seen` make the gateway recompute `presence(N)` (`ZCOUNT seen:N <now−90000> +inf`) plus N's status from a map seeded by one `SELECT` when N gets its first watcher and kept current by `status` entries; then `presence` to each watcher whose last word differs, `me` to N's own sockets. `seen` is never forwarded raw. a `group` entry (`groups.md`) goes whole to the sockets watching `group:N`.
- **the 30s recheck.** for every watched name, the recompute again, pushed on change. one `ZCOUNT` per watched name per 30s. this is what notices a gateway that died without its drain (its members go stale, nobody published `seen 0`) and heals anything the replay missed.
- **`GET /online`** beside `GET /health` (`chat.rs`): `{ "<name>": <open sockets in this process> }`. inside the compose network only, no caddy route; the tests read it locally.
- **SIGTERM.** close frames out, and do **not** `ZREM`: the browsers re-hello within ~3s with new socket ids, the old members are trimmed by score on the next write or lapse with the key. no `offline`/`online` flicker on every `./scripts/deploy.sh api`. a browser that never comes back is offline 90s late, the lateness accepted from the start.
- **a redis restart.** everything in redis is gone (no volume, `docker-compose.yml`). the tail's reconnect signals the refresh, so every open socket's name is `ZADD`ed at once rather than at its next tick; the first-in `EVAL` fires `seen 1` per name; the recompute yields the word watchers already have and is suppressed.

## redis

| key | type | written by | read by | ttl | memory |
|---|---|---|---|---|---|
| `seen:<name>` | zset `socket id → last seen, ms` | gateway: the two `EVAL`s, `ZADD` + `EXPIRE` every 30s per socket | api `ZCOUNT` in `presence()`; gateway `ZCOUNT` in the recompute and the recheck | 90s, re-armed on every write | ≈100 B + ≈40 B per socket |
| `events` | stream, `MAXLEN ~ 1000` | api: `status` (and the other facts: `renamed`, `dm`, `group`, `notify`, …); gateway: `seen` (inside the `EVAL`s) | one `XREAD BLOCK` tail per gateway process; `XRANGE events - +` by hand | none; trimmed by length | ≤ ≈150 KB in all |
| `chat:<room>` | stream, `MAXLEN ~ 500` | chat, as today | chat | 7 days | as today |

the stream carries **facts, never the derived word**, and each fact has one writer:

```text
XADD events MAXLEN ~ 1000 * type status name billy status dnd
XADD events MAXLEN ~ 1000 * type seen   name billy here 1                    1 | 0
```

- api → `status`: after the `PUT` below writes the column. the gateway stays a reader of postgres, as the chat was built ("the database is only asked two questions", `chat.md`); the socket carries no writes; `curl` proves phase 1 alone.
- gateway → `seen`: inside the two `EVAL`s. the only thing the gateway writes.

why one stream and not pub/sub: `chat.md`'s own argument. a stream is history and live tail in one structure with ids, so a reconnect resumes from the last id with no gap; pub/sub is fire-and-forget, loses whatever is published during the 3s of a deploy, and in the `redis` crate (1.7, `api/Cargo.toml:14`) wants either a hand-rolled reconnect on a dedicated RESP2 connection or RESP3 with a push sender. the 1000 of `MAXLEN` mirrors the pages' ring below, and `XRANGE events - +` is the server-side inspector for free.

why a sorted set and not `SET seen:<name> 1 EX 90`: with two gateway processes, A and B each hold a socket for billy; B's last socket closes; B's `DEL` makes billy offline until A's next refresh. a counter drifts on any crash and cannot be repaired. members with scores are the version that is right with N processes, offline at once on a clean close, and self-healing.

## api

| method | path | behavior |
|---|---|---|
| PUT | `/api/users/:name/presence` | body `{ status }`, one of `online` `dnd` `invisible`, else 400 `bad status. one of online, dnd, invisible`. the gate (`may_act_as`: 401 `not logged in`, 403 `that is not your name`). updates the account's row, then `XADD events status`. → `{ status, presence }` |
| GET | `/api/users/:name` | + `presence` (`main.rs`) |
| GET | `/api/health` | maybe + `chat` and `events`: a probe of `http://chat:4100/health` and `http://events:4100/health` under a 1.5s cap, reported, not part of `ok`. optional |

`presence(name)`: `ZCOUNT seen:<name> <now−90000> +inf`, then the column. the gateway never infers `online` from a chat socket.

the choice is an http put, not a socket frame, on purpose: one writer of `users.status`, the api's one rule in the one place it lives, and no write-failure story on the socket. the socket is how the answer reaches every tab and device.

### database

```sql
status text DEFAULT 'online'::text NOT NULL  -- on users: online | dnd | invisible
```

a column of `users` in `api/migrations/0001-baseline.sql`, which the api applies at boot (`main.rs`) and the chat process never does (`main.rs` returns first): the gateway reads a column the api made. a name with no row is `online` while a socket for it is open.

## the pages

### the worker

```mermaid
flowchart LR
  subgraph browser["one browser"]
    direction TB
    t1["tab 1 · events.ts · a MessagePort"]
    t2["tab 2 · events.ts · a MessagePort"]
    wk["events.worker.ts · SharedWorker · the one socket · the ring"]
    t1 <--> wk
    t2 <--> wk
  end
  wk <-->|"wss /events"| g["gateway"]
```

- **one socket per browser** in a `SharedWorker`, tabs attached by `MessagePort`. the worker owns the socket, the hello, the reconnect (a socket that was open and dropped is back in 3s, the chat's; one that never opened backs off from 3s doubling to 60s with ±25% jitter, so pages ahead of their gateway are one request a minute per browser, not one every 3s), the last known state (phase, `me`, the presences of every watched name) and the ring; a tab attaching gets the state first, then the tail. frames go through unchanged: a tab posts `{ to: 'ws', frame }`, the worker sends; the worker posts `{ from: 'ws', frame }` to every port, plus `{ link: 'connecting' | 'open' | 'closed' }` on change. one protocol on the wire, a thin envelope on the port.
- **built with vite's `?sharedworker` import** (`import EventsWorker from '@/infra/events.worker?sharedworker'`), `{ name: 'events' }`. under the default `worker.format: 'iife'` the build emits a *classic* worker, the widest support there is (no module-worker requirement), as one hashed file under `/assets/`: covered by the Caddyfile's immutable rule, published by `publish-pages.sh` in the right order, a miss after a deploy is the existing `no-store` 404. an old tab keeps its old worker (already loaded, cached), a new tab starts a new one: two sockets per browser for a moment, harmless. one `/// <reference lib="webworker" />` type-checks under the existing tsconfig; no second config. dev caveat: the dev worker url is unhashed, so a running worker keeps old code until every `localhost:42069` tab is closed (or `chrome://inspect/#workers`).
- **the fallback.** chrome on android, samsung internet and android webview have no `SharedWorker` (safari dropped it in 6.1 and brought it back in 16). where `typeof SharedWorker === 'undefined'`, or the worker errors or does not answer within 2s, `events.ts` opens a plain socket for its own tab, the chat's way (the same backoff), and the ring lives in the tab. same frames, same atoms, one `Link` interface with two implementations; `eventsTransportAtom` says which one a tab got. the server does not care whether a browser is one socket or three.
- **who is the browser.** the cookie goes with the handshake. a tab whose identity changes (`identityChanged`, `profile-atoms.ts`, gains a fourth line: `reconnectEvents()`, unconditional, since a log in or out changes who the socket is) asks the worker to re-hello. tabs share the cookie, so they agree.
- **tabs that die.** a `MessagePort` has, historically, no close event when its tab goes (one is newly specified and shipping; treat it as a bonus). a tab says bye on `pagehide` and pings its port every 15s; the worker drops a port silent for 60s and un-watches what only that tab watched. a tab's watches are ref-counted per port; the last `unwatch` goes to the server.
- **lifetime.** the worker dies with the last tab, the socket with it, and the server's close `EVAL` makes the name offline at once. ios suspends a background tab outright: its worker and socket go, it is `offline` after the 90s score lapse, back on the first frame when woken. accepted.
- **where it starts.** `startEvents()` in `main.tsx` right after `installReporting()`: page-lifetime, not a component's, and it survives a crash that unmounts the Shell. `report.ts` already falls back to `fetch` where `sendBeacon` is missing, so the worker reports its own failures with it unchanged, `phase: 'events-worker'`.

### atoms and modules

- `src/infra/events.ts`: the link. `startEvents()`, `reconnectEvents()`, `stopEvents()`, `watchPresence(name)`, `unwatchPresence(name)`, the dispatch of server frames, `eventsPhaseAtom` (`off | connecting | open | closed`). `wsUrl('/events')` for the url (`ws-url.ts`).
- `src/infra/events.worker.ts`: the worker. the socket, the ports, the snapshot, the ring.
- `src/infra/atoms/presence-atoms.ts`: `Presence = 'offline' | 'online' | 'dnd'` (`frames.ts`), `PresenceChoice = 'online' | 'dnd' | 'invisible'`; `myPresenceAtom`, `presenceChoiceAtom`, `setPresenceChoice()` (the `PUT`; the answer arrives as `me`), a private `Map<name, Presence>` atom with a memoised `presenceOfAtom(name)` (not an atom per name: the count is not fixed). the user panel's square reads `myPresenceAtom`.
- `settings-atoms.ts`: `settings.inspector`, the `atomWithStorage` + validating read (`=== true`) + setter shape, no `store.sub` (no side effect).

### where it shows

| where | what |
|---|---|
| the panel, bottom left | the square becomes `#my-presence` inside `#you`: `PresenceSquare` by `myPresenceAtom` (green / orange with a bar / grey), `data-presence` the value, the word folded into `#you`'s `aria-label` and `title`, grey until the first `me`. logins only: a guest has no square |
| the user modal's rail header | the square in the picture's corner (`#modal-presence`, `data-presence`), the corner panel's way, the word in the picture's `title`; `logged in ✓` / `not logged in` under the name stays about login (`UserModal.tsx`) |
| the profile tab | a `presence` fieldset between the card and `username` (`ProfileTab.tsx`): three `OptionCard`s in `sm:grid-cols-3`, `name="presence"`, `#presence-online` `#presence-dnd` `#presence-invisible`, the chosen one marked, the page's square following the `me` frame. `OptionCard` has no `disabled`: the fieldset is disabled with the bio's `canEdit`/`whyNot` |
| chat | nothing. lines carry `from` and `verified`; a dot per line is noise |

### the inspector

the messages the browser is getting, in the browser. a `SharedWorker`'s socket does not show in a tab's devtools network panel, phones have no devtools, and it is the thing you can ask a stranger to open and copy.

- **the setting.** a `debugging` fieldset in the advanced tab ("this browser", `AdvancedTab.tsx`): a checkbox `#inspector` (`settings.inspector`) and, while on, an `#inspector-open` button. while on, the same button sits at the far end of the user panel's row, a boxed icon before the gear; off, nothing is rendered and `record()` is one boolean check.
- **the panel, not a modal.** a `<dialog>` opened with `show()`, not `showModal()`: the frames worth watching are made by using the page, and a modal freezes it (`html:has(dialog:modal){overflow:hidden}`, `globals.css`) and traps focus. `#inspector-panel`, `aria-label="messages"`, mounted once by the Shell, so it survives navigation; the `FRAME` stroke with no shadow (the house rule for a floating box), dragged by its header and resized from `#inspector-resize-se` (`useDialogBox`, `shared-components/debug/`).
- **rows.** the admin page's row grammar (`AdminPage.tsx`): `ul#inspector-frames` with `role="log"`, a `li` per frame that is one `<button>` toggling a pretty-printed `<pre>`; columns time (`tabular-nums`, full timestamp in `title`), a direction chip (`out` blue, `in` grey, `link` green/red for open/close/error), `source` (`/events`, `/rt`, `/chat/<server>/<channel>`), `type`, the json on one line, `truncate`d. rows carry `data-source`, `data-dir`, `data-type`, no ids. newest at the bottom with the chat panel's stuck-to-bottom layout effect (`ChatPanel.tsx`). `content-visibility: auto` on rows, no list library (the frontend has none).
- **controls.** `#inspector-filter` (text, over the precomputed lowercase text of each entry), `#inspector-types` with `#inspector-type-<t>` toggles, `#inspector-pause` (freezes the view, never the recorder; the held count shows), `#inspector-clear`, `#inspector-copy` (the shown entries as json, for a bug report), `#inspector-count` in the admin page's words, `{shown} of the last {total}`, `#inspector-notice`, `#inspector-close`.
- **both sockets.** `/events` is recorded in the worker, where every frame passes. the chat socket is the tab's: tapped where frames leave and arrive (`chat-atoms.ts`) and forwarded to the worker over the port for the one ring. signalling only: media and `getStats` are not frames; this is not webrtc-internals.
- **redaction, at record time, before anything is in any ring.** an out frame carrying a `token` has it replaced by `"…"` (`frames.ts`). bodies are clipped at 2 KB with the true `bytes` kept (a chat history can be 200 lines). names, presences and chat lines are public already (`verified` is public by design, presence is on `GET /api/users/:name` for anyone, chat is what the room sees); your own `invisible` comes back only to you.
- **never to `/api/errors`.** frames are not failures, and the report budget is 60 per ip per 10 minutes (`debug.rs`), which a frame stream would spend in seconds. maybe, later: when `report()` fires a `crash` or `soft`, a strip of the last ~20 entries as `{ source, dir, type, bytes, ms }` in `extra`, under its 2 KB cap. types and sizes, never bodies.

### the ring

the last 1000 frames in a ring (the owner's word: an ouroboros, the array that eats its tail), in the worker, so every tab sees the same 1000, a tab opened later gets history, and a reload loses nothing. in the fallback, in the tab.

```ts
const SIZE = 1000;
const buf: (Entry | undefined)[] = new Array(SIZE);
let head = 0; // the next slot to write
let count = 0;
function push(e: Entry) { buf[head] = e; head = (head + 1) % SIZE; count = Math.min(count + 1, SIZE); }
function at(i: number) { return buf[(head - 1 - i + 2 * SIZE) % SIZE]; } // 0 = newest, i < count. no allocation
```

an entry is `{ at, source, dir, type, text, bytes }`, with `text` the clipped json and a lowercase copy for the filter, computed once at push. the ring is a module handle like the socket and the peer (the house rule: atoms for what renders, handles for the rest); never in an atom, or 1000 entries copy on every frame. the atoms are `inspectorOnAtom` (storage), `inspectorOpenAtom`, `inspectorPausedAtom`, `inspectorFilterAtom`, and `framesTickAtom`, a number bumped once per `requestAnimationFrame` after a burst of pushes; the list reads `at(i)` for the rows it shows. the worker sends a tab that opens the inspector a snapshot (one message, ≤ 1000 entries) and then the tail; the tab mirrors into a ring of the same class. `clear` is shared; `pause` is the tab's.

## containers

| container | change |
|---|---|
| events (`api events`) | `/events`, `GET /online`, the tail, the registry, the `EVAL`s. same image as the api and the chat, its own command and container, the chat's env (`DATABASE_URL`, `REDIS_URL`, `PORT`), no new ports. its healthcheck is bash's `/dev/tcp` with a `GET /health` and a `200` check, the api's pattern (a bare tcp connect would call a wedged handler healthy). it shipped on the chat's listener first and was split out once the pages were on it |
| api | the column, `presence()`, the `PUT`, `presence` on `GET /api/users/:name`, the `status` `XADD`. optionally `CHAT_URL` for a health arm |
| frontend (caddy) | three lines: `handle /events { reverse_proxy events:4100 }` beside `/chat/*`, an exact path. no timeouts to touch: caddy hijacks an upgraded connection and the chat socket already idles for weeks on the 30s ping. one access-log line per socket, at close. a bind mount: a reload in place, no socket dropped, no image moved (`image-paths` excludes it) |
| pages | the worker chunk is one more hashed file under `/assets/` |
| database | one column |
| redis | a new key family and a stream, bounded by ttl and `MAXLEN`. still no volume |
| vite dev | one proxy line for `/events` with `ws: true` (`vite.config.mts`) |

## rules

- a name's presence is its login's (`may_act_as`). a socket without a login marks nothing.
- `appear offline` is kept secret by construction: the derived word is all a watcher is ever sent; the choice travels in `me` alone.
- offline is at once on a clean close (the last tab closed, the worker died, the socket closed), and up to 90s late on an unclean one (a laptop lid, a killed browser, a suspended phone). nothing waits on it.
- the gateway down (`./scripts/deploy.sh api`): sockets reconnect in ~3s, re-hello, the tail replays ten seconds. nothing is lost and nobody flickers. the gateway crashed without its drain: its members go stale and the recheck notices within 30s + 90s.
- redis down: the chat is already read-only then; presence pushes stop, and the http `presence()` says `offline` for everyone until redis is back. honest, not graceful.
- the api down: no status change can happen; sockets stay up, presence pushes keep coming.
- never a colour alone: the word in the `title` on the square, `data-presence` for the tests.
- the beat is not a rate-limited route: one socket per browser, 20 open at once per ip (`events.rs`).

## tests

`test/presence.js`, after `auth` (it signs up). two contexts are two browsers (two workers, two sockets); two pages in one context share one worker. the name is `r8` (201 or 409 accepted: a signup is permanent). playwright 1.64 does not expose shared workers (its target handler keeps pages and service workers only), so the proof that two tabs share one socket is three-fold: the server's `GET /online` locally (`r8: 1` with two tabs), `Target.getTargets()` over a raw CDP session counting `shared_worker` targets (two contexts, three pages: exactly two), and the inspector showing one `hello` in two tabs. radios are `sr-only` inputs, so click `label[for="presence-dnd"]` and assert `isChecked`.

1. preflight: `GET /api/users/r8` → `presence: offline`.
2. a tab as `r8`: `GET /api/users/r8` → `online` within 5s; `#my-presence[data-presence="online"]`; a second browser watching `r8` hears `online` with no reload.
3. hover `#user-panel` → `#settings` → `#tab-profile` → `label[for="presence-dnd"]` (the picture, `#you`, is your own page now, `socials.md`): `#my-presence` → `dnd`; the api → `dnd`; the watcher → `dnd` within 3s.
4. `label[for="presence-invisible"]`: the api → `offline`, the watcher → `offline`, the chooser's own card still `invisible` and its square grey.
5. a second page in the first context: locally `GET /online` → `r8: 1`; CDP: two `shared_worker` targets; the new tab's inspector shows the one `hello`. close one page: still `online` after 3s. close the last: `offline` within 5s (the close `EVAL`, not the ttl).
6. the inspector: hover `#user-panel` → `#settings` (the gear at the end of your row in it) → `#tab-settings` → `label[for="inspector"]` → `#inspector-open`: `#inspector-frames` has a `me` and a `presence` row; `#inspector-filter` typed `presence` leaves only rows containing it; `#inspector-count` ≤ 1000.
7. locally: `TTL seen:r8` in (0, 90]; `DEL seen:r8` → `offline` at once, `online` again within 35s (the 30s refresh). off-box these two are `SKIP`, the `errors.js` way.
8. cleanup: `label[for="presence-online"]` for `r8`.

`test/presence.js` still drives the removed watch page and go live (`/watch/`, `/api/streams/*`) and a guest nick; it needs those steps taken out.

## code

- `api/src/socket.rs`: the plumbing lifted out of `chat.rs`, unchanged in behaviour. `api/src/events.rs`: `/events`, the registry, the two `EVAL`s, the tail, the recompute, the recheck, `/online`. `api/src/presence.rs`: `presence(name)`, the `PUT`, the `XADD` helpers. `chat.rs` loses ~150 lines.
- `frontend/src/infra/events.ts`, `events.worker.ts`, `atoms/presence-atoms.ts`, `atoms/inspector-atoms.ts`; `UserPanel.tsx` (the square, the opener), `user-modal/ProfileTab.tsx` (the cards), `user-modal/AdvancedTab.tsx` (the setting), `shared-components/Inspector.tsx`, `api.ts` (`setPresence`), `main.tsx` (`startEvents()`), `router.tsx` (the Shell mounts the inspector), `vite.config.mts` (the proxy line). the tap in `chat-atoms.ts`.
- `frontend/Caddyfile`: three lines. `test/presence.js`.

## phases

all five are in the repo; the order is still the deploy order: the api, then the gateway with its caddy handle, then the pages.

1. **the api** — the column, `presence()`, the `PUT`, `presence` on `GET /api/users/:name`, the `status` `XADD`. `curl` and `redis-cli XRANGE events - +` prove it: put `dnd`, an entry; the read says the right word. about 200 lines of rust.
2. **the gateway** — `socket.rs` out of `chat.rs` with every chat test still passing, then `events.rs`: hello and identify, the registry, the `EVAL`s, the tail, the recompute, the recheck, `/online`, the drain. the caddy handle, the vite proxy line. a raw `wss` probe from `page.evaluate` proves it before any page knows. about 400 lines of rust.
3. **the pages** — `events.ts`, the worker, the fallback, `presence-atoms.ts`, the square, the three cards, `reconnectEvents` in `identityChanged`. about 450 lines of ts.
4. **the inspector** — the ring in the worker, the taps, the redaction, the panel, the setting. about 350 lines of ts.
5. **tests and docs** — `test/presence.js`; the docs below.
6. **later** — chat rooms over the one socket (a `join` frame), fewer sockets for a page with two chats on screen (each `ChatRoom` has its own today, docs/chat-audit.md); the first notification reading `dnd`; `/admin` showing `XRANGE events`; a Web Locks leader as the android fallback if one socket per browser ever matters there.

each phase deploys alone. 1 is already `curl`-able presence; 1 + 2 is a gateway any client can use.

## cost

one socket per browser, idle but for a ping every 30s: tens of kilobytes of memory each on the server, nothing on the wire. one `ZADD` + `EXPIRE` per socket per 30s. one `XADD` per status change and first-in/last-out. one tail per process. the recheck: one `ZCOUNT` per watched name per 30s. the ring: 1000 entries × ~2 KB at most, a couple of megabytes in the worker, once per browser. nothing new runs.

## not this

- **an http heartbeat into a ttl key.** the first draft. right for a word that may lag, wrong for anything that must reach the other tabs or the phone without a poll. and hidden tabs throttle its timer; a socket's pong is not a timer.
- **pub/sub.** fire-and-forget, no replay. above.
- **a plain `SET … EX 90` for here, or a counter.** wrong with two processes, or unrepairable. above.
- **the choice over the socket.** two writers of `users.status` and a write-failure story on the socket. the put is one writer, one gate, `curl`-able.
- **the ring in an atom, or sliced like the chat lines.** a copy of 1000 entries per frame. a handle and a tick.
- **the inspector as a modal, or as a fifth tab, or on `/admin`.** a modal freezes the page that makes the frames; the modal's pane is 640px and remounts per tab and unmounts on close; `/admin` is admins reading server reports. a floating non-modal dialog, mounted once.
- **frames to `/api/errors`.** not failures; the budget would go in seconds.
- **a Web Locks leader as the fallback, now.** one socket per browser on android, but a frozen leader tab starves the others. per-tab sockets have no new failure mode. later, if it matters.
- **idle / away.** a fourth state and input tracking in every tab. not asked for.
- **`logins.last_seen` as presence.** hourly by design.
- **the choice in redis or localstorage.** gone on restart; per browser.
- **a custom status line of its own.** the bio is it: one line about you, `status` in the profile tab, under your name on your page (`spec.md`). `bio` on the wire, in the row and in the ids, since this file took the word.

## open questions

1. **guests too, or logins only?** settled: logins only (`may_act_as`). a guest's socket is anonymous and marks nothing.
2. **the colours.** green `online`, orange with a bar `do not disturb`, grey `offline`.
3. **the chat healthcheck.** upgrade to a real `GET /health` probe in the full deploy that ships phase 2. (recommendation: yes, then.)
4. **the android fallback.** per-tab sockets (no new failure mode) or a Web Locks leader (one socket, a frozen-leader hazard). (recommendation: per-tab now.)
