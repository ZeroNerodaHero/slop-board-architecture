# /rt: one always-on socket for chat and events

built, server side. one websocket per browser carries every chat topic a page shows and every events topic (presence, a group's room), so a page change is a frame, not a new socket. it lives in the chat process (`api chat`, the `chat` container, `api/src/rt.rs`), which also runs an `events::Gateway` of its own: the `events` stream is read without a group, so a second reader is safe, and a chat room is a redis stream any process can tail. `/voice` is its own socket and stays so. the legacy `/chat/...` and `/events` sockets keep working beside it.

the words: a **topic** is anything a socket can subscribe to. never a "room" on the wire (a room is the chat's own word for a channel's line store).

## topics

| topic | what it carries |
| --- | --- |
| `chat:<server>/<channel>` | one channel of a group: `message`, `count`, `react`, `delete` |
| `chat:<server>/*` | every text channel of a group the socket may see (at most 64), each frame naming its own `chat:<server>/<channel>` |
| `presence:<name>` | `presence`, `renamed` for that name |
| `group:<name>` | every `group` fact of that group |

events frames are the same bytes `/events` sends (`me`, `dm`, `notification`, …): they name what they are about, so they carry no topic. the socket's own identity (`me`, dms, the inbox) needs no topic.

## frames

browser to server:

- `{"type":"hello"}` first, within 10s. the login is the cookie on the upgrade.
- `{"type":"sub","rev":N,"topics":[…],"since"?:{"chat:x":"<id>"}}` the **whole** set the browser wants, never a delta. `rev` rises with every frame; a frame whose `rev` is not above the last one applied is a duplicate or arrived late and is dropped. the server diffs the set against what it holds, so a lost frame can never leak a subscription: the next set says it all. `since` replays the lines after that id for each chat topic named (up to 100; a `gap` with no `missed` when there may be more, so the page asks `GET /chat/.../before` or its history route). `fresh`, a list of `chat:<server>/*` topics held, has those wildcards look up their channels again now (a channel was made or opened to this viewer); without it a wildcard is looked up again at most once a minute, on the next set. it also takes `board:` topics held (up to 16 a frame): each is answered with a `newest` frame. `peek`, a list of chat topics in the set, holds those topics as peeks: the socket joins them (lines, counts, `since` replay, a per-ip slot, a topic slot) but is not a viewer, so the room's count does not move. a room is counted when any topic in the set that is not a peek covers it (a peeked channel under a held wildcard counts). the next set without the topic in `peek` takes it over and counts it.
- `{"type":"say","rid":"r1","topic":"chat:x","text":…,"images"?,"video"?,"reply"?,"key"?,"as"?}` and `{"type":"react","rid":"r2","topic":"chat:x","id":"<line>","emoji":…,"on":true,"as"?}`. the topic must be subscribed. `as` is the account name the page showed when it was written: when it is present and is not the socket's account (its name now, or one it was renamed from in the last 30 days), the answer is a `nack` with `who you post as changed` and `code` `post_as_changed`, and nothing is written. without it (an older page) nothing is checked. answered by `{"type":"ack","rid":"r1","id"?:"<line id>","again"?:true}` or `{"type":"nack","rid":"r1","error":…,"wait"?:ms}`.
- `{"type":"auth","ticket":"<32 hex>"}` changes who the socket is without a reconnect (below).

server to browser:

- `{"type":"ready","v":1,"beat":20000}` after the hello.
- `{"type":"subbed","rev":N,"topics":[…],"refused":[{"topic","error"}],"evicted":[…]}` after every applied `sub` (and after an `auth`): the authoritative set. the browser compares it with what it asked for at that `rev`; a topic missing that is neither refused nor evicted is a mismatch, and the browser sends its set again with a new `rev`.
- chat frames, each with its `topic`: `message` (the line, flattened), `count`, `react`, `delete`.
- `{"type":"newest","topic":"board:<board>:<thread>","post":<id>}` and `{"type":"newest","topic":"board:feed","boards":{"<board>":<id>,…}}`: the newest post there is now, asked for with `fresh`, after the `subbed`. one database read answers everyone who asked before it started, and reads of one topic start 250ms apart or more (`api/src/newest.rs`), so a crowd costs a few reads a second.
- `{"type":"gap","topic":…,"missed"?:n}`: this socket's reader fell behind that topic's fan-out, or a `since` had more than it replays. the page fills it over http.
- `{"type":"behind"}`: the socket's outbound queue (1024 frames) filled; what was queued is dropped. the page sends its set again with `since` for every chat topic; the server tells it every watched name's word again and every room's count.
- `{"type":"beat","at":ms}` every 20s, beside a websocket ping: the ping keeps the server's 45s cut away, the beat is what the page's own 45s watchdog sees (a page cannot see pings).
- a close with 1001 when the process restarts.

## caps, per socket

- 16 chat topics. a wildcard counts as one. a new topic past 16 evicts the oldest-joined one (`evicted`); an evicted topic stays out while it is still wanted and there is no room, and comes back by itself when a slot frees. a topic the set drops is forgotten.
- 64 channels per wildcard.
- 1000 presence topics. the rest are refused `too many topics`.
- 60 new topics a minute, for chat and group topics (each costs a database read or a reader). presence topics are bounded by their count, not by rate: a sidebar asks for every follow at once. refused `slow down`; the next set (the browser resends every 60s) takes them.
- 120 `sub` frames a minute. past that a frame is held, and a newer one replaces it: the last set wins, applied when the minute turns.
- 64 KiB a frame (a set of 1000 names fits).
- 20 `/rt` sockets per ip in a process; the per-room 8 per ip of the room socket (`chat.md`) applies too.

## who the socket is

the cookie at the upgrade decides who it is at first. a login or a logout in that browser does not reconnect: the page asks `POST /rt/ticket` (the chat process, the current cookie), gets `{"ticket","ttl":30}`, and sends `auth` with it. a ticket is a redis key `rtticket:<32 hex>` holding the account id and the hash of the login that asked, `<uuid>:<64 hex>` (empty for nobody), set with `EX 30 NX` and taken with `GETDEL`, so it works once, for 30 seconds, on any chat process, and only while that login lasts (after that the socket is nobody). a ticket in another shape (an older process wrote it) is `bad ticket`, and the page connects again with its cookie. on `auth` the socket's identity becomes the ticket's: its events seat moves to the new name (`LAST_OUT` for the old one, `FIRST_IN` for the new, a fresh `me`), every group topic is checked again, every channel and wildcard topic is resolved again with the new viewer, and the ones it may no longer see are dropped and listed in `refused`. the per-room speaker is worked out again on the next line.

## what holds a subscription

every chat room a socket follows is a `Lease` in the room's set plus a forwarder task, kept together in one value; dropping it (a topic leaves the set, the socket closes, the task panics or is aborted) gives the room back and stops the forwarder. the events side is the socket's `Seat`. counts are read off the sets. each line is serialized once, by the room's reader, and the same bytes go to every `/rt` subscriber; each events fact is serialized once for all its sockets.

## open sockets follow access

who may see a channel is checked when a socket joins it, and again after every change that may end it (`api/src/chat_access.rs`). it covers `/rt` and the older `/chat/<server>/<channel>` and `/chat/<server>/*`.

- **what asks for a check.** the `group` and `group_tell` facts on the `events` stream: `left`, `banned`, `deleted`, `role`, `unrole`, `unheld`, `owner`, `shield`, `unchannel`, `channel_renamed`. only a group some socket here reads is checked.
- **one query per group.** it answers for every person reading that group on this process (500 people a query), however many sockets each has. groups are checked one at a time, changed ones first. a socket whose person still sees its channels does nothing. one that seems to lose a channel asks the database once itself, so an answer that crossed with a new role ends nothing.
- **the safety net.** every group read here is checked every 60s (`CHECK_EVERY`), for a fact that was never written or heard.
- **a database error** ends nothing and is not an answer: that group is asked about again every 2s until it is answered.
- **what the socket hears.** `/rt`: a topic it may no longer see at all is `refused` in a `subbed` it did not ask for, with the last `rev`; under `chat:<server>/*` the one channel just stops. `/chat/<server>/<channel>`: `no such channel`, then the close. `/chat/<server>/*`: the channel stops; `not a server` and the close when the group is gone. frames of that channel still queued for the socket are not sent.

## open connections follow the login they came from

a socket remembers the hash of the login it came from, the cookie's or the ticket's, and closes when that login ends (`api/src/open_logins.rs`). it covers `/rt`, `/events`, `/chat/<server>/<channel>` and `/chat/<server>/*`. a socket of nobody has no login and is never asked about.

- **what asks for a check.** `logins_ended` on the `events` stream, with the account id as its `name`: `POST /api/logout`, `POST /api/logout-all`, `POST /api/password`, `api passwd`. every chat and events process reads it and asks the database once about the logins behind that account's sockets, so a socket whose login is still there does nothing.
- **the safety net.** every login behind an open socket is checked every 60s (`CHECK_EVERY`), for news that was never written or heard, a login past its 30 days, and an account that is gone. it is one query per 500 logins on the primary key; 5000 take about 20ms. a preview slot reads its own `events` stream, so a login ended on another slot is found by this check.
- **a database error** ends nothing and is not an answer: it is asked again every 2s.
- **what the socket hears.** a close with 1008, `login ended`. the page connects again as after any drop, once, with the cookie its browser has now: a browser that signed in again is that login, one without a login is nobody and stays open. lines come back with `since`, and words in the box stay there. a tab that still shows a name and hears a `me` without one asks `/api/me` whether its login is over (accounts.md).
- **no gap at the start.** the login is held before the account is looked up, so one that ends in between is either not found or closed.

## the browser side

the only socket a page opens for chat, presence, groups, boards and the pushes. a group owner's own room still uses `/chat/...`. the events process still serves `/events` for `test/presence.js`, `test/groups.js` and other raw-socket tests until it is retired.

- **topics a page holds.** `useTopic(topic)` (`frontend/src/infra/use-topic.ts`) holds a topic while the component is mounted. underneath is a refcount (`frontend/src/infra/rt/refs.ts`): `acquire` returns a release that works once, however often it is called, so a StrictMode double mount nets zero. changes in one task are coalesced into one set, and only a set that changed is sent. a chat room (`ChatRoom` in `chat-atoms.ts`) holds `chat:<server>/*`; the events link holds `presence:<name>` and `group:<name>` for what it watches.
- **one socket for every tab.** a SharedWorker (`frontend/src/infra/rt.worker.ts`, named `rt-<build>`) owns the socket; the logic is `RtCore` in `frontend/src/infra/rt/core.ts`, plain code with the clock and the socket passed in. each tab sends its whole set; the worker sends the union, and only when the union changes. a tab pings every 15s; one silent for 60s is told `gone` and dropped, and `pagehide` says bye at once. with no tab left the socket stays 5s, for a reload. a tab that joins a set already held gets the last `subbed` straight away, and what the server will not say twice: the last `me` when it attaches, a name's last `presence` when it adds `presence:<name>`, and the last `count` of every room a chat topic it adds covers. those are forgotten when the union lets the topic go and when the socket closes (the next socket is told them again).
- **version check.** a tab attaches with its build; a worker of another build answers `stale` and the tab runs its own socket instead (a deploy while old tabs are open).
- **fallback.** no SharedWorker, a worker error, or no answer within 2s: the tab runs the same `RtCore` in the page, on a socket of its own.
- **a page that was away.** a page restored from the browser's page cache (`pageshow` with `persisted`) or told `gone` (frozen, or a laptop asleep for over a minute) comes back by itself (`comeBack` in `client.ts`). it first asks `/api/me` who is signed in, and hears and asks nothing until it knows: another account, or none, loads the page afresh; a failed ask is tried again with the reconnect backoff. then it attaches on a new port (or, with no SharedWorker, a new socket) with the topics it holds now. for up to 3s the link still shows as open, like a restart; when it is open again the pages catch up as after a reconnect, and a room sends `since` from its last line. a line sent before it is back waits for that, and one still waiting for its answer from before gets 10s more: the catch-up brings it if the server has it, otherwise its text goes back in the box under the same `key`.
- **keeping the set right.** the set goes again on every reconnect, every 60s, and when the tab gets focus; a `subbed` that is missing a topic it was not refused or evicted is a mismatch, and the set goes again 1s later.
- **watchdog and backoff.** 45s with no frame (beats come every 20s) and the socket is cut. a reconnect waits 250ms, doubling up to 30s, plus up to half again at random; a 1001 close (a restart) waits a random 0 to 1.5s instead and does not count as a failure.
- **history.** a room subscribes first, then loads its history over http, then merges, deduplicating by id; the set it sends after carries `since` with the newest id it has, and every reconnect does the same, so the server replays the gap. a `gap` is filled over http (the room's newest lines, or the group's).
- **board pages.** a thread, a board list and the home feed load over http, from a copy up to 5s old. when the link opens, and when a page mounts on an open link, the page asks for `newest` and compares it with what its answer covers (`frontend/src/app/board/newest.ts`). only when it is behind does it ask once more, with `?seen=<newest>`: a new address for the caches, the same for everyone behind by the same post. on the board index and on home, lists that are asked for together (a reconnect asks for all of them) share one `/api/board-threads?seen=<newest of them all>`; a list that is asked for alone, or that the shared answer is older than, uses its own route. live posts that land while an answer is on its way are put on it. a `behind` may have dropped board posts on a socket that stays open, so the worker tells its tabs and asks for `newest` again itself: once per socket, 0 to 3s later at random (a burst puts many sockets behind together), and at most every 10s however often it falls behind. a page does not fetch twice for the same newest post on one link.
- **say and react.** both are asks with a `rid`; the `ack` or `nack` comes back to the tab that asked. 10s with no answer, or a socket that closes first, is a `nack` (`chat is down`). a nack fails that one pending line and gives the message back (`infra/failed-lines.ts`): words, files and reply together, only to the account and into the channel it was written in, and only into an empty box. until then it is kept in memory for as long as the page is open, several in the order they were written. a box emptied by hand or by a send is filled again after 700 ms, so a second press never sends what came back, and never while a voice message is being recorded. a message in the box goes back to waiting when another channel, group or account is shown, and while untouched it is still checked against the lines that arrive. words not sent yet wait the same way when the account changes. one whose late `ack` or line turns up while it waits is dropped. so is one already back in the box, words and files, when its line arrives by the catch-up or a fresh page and it was not touched since it came back; a changed or retyped one stays. what a send says, where and as whom is fixed when it is pressed, also while its files still upload or "try again" waits up to 5s for the socket: words typed since stay in the box. until it goes out it sits in the box; showing another channel, group or account takes it out, and coming back in time shows it again. it then goes to its own channel, listening to the group until it is out even when the group was left (an encrypted one comes back instead, its keys are gone), never as another account, and comes back whole if the channel refuses it. a line this page sent itself, or one that already settled another failed line, never counts, also after leaving the group and coming back. a say carries a `key`, the same one when a lost line is sent again; the api claims it in redis for the account before writing (`send_once.rs`), and a repeat is acked with the first line's id and `again`, so the line is said once. a line deleted since is said again. a say with no `key` (an older page) is always a new line.
- **press.** a plain press (`pointerdown`, so mouse down and touch start) on a link to a group calls `pressTopic` with that group's chat topic (`warmServerChat` in `infra/atoms/chat-atoms.ts`, run by the group prefetch). it is a peek in the refcount: held for 5s (`PEEK_TTL_MS`), and a second press restarts the 5s. if the page mounts in that time, its `acquire` takes the peek over: the topic never leaves the set, the server is told it is no longer a peek, and the room is already live, its lines already in. if not, the peek ends and the topic leaves the set. a topic already held is not peeked. the worker sends a topic as a peek only when every tab that holds it is only peeking.
- **who.** a login or a logout sends `identify`: the worker gets a ticket and sends `auth`, and the socket stays up. if the ticket fails the socket reconnects with the new hello. one asked for while the socket is still on its way is sent once it is ready.

perfdebug: with `?perfdebug=1` (or `localStorage.perfdebug = '1'`) a room prints `[rt perf] chat:<name> press 0 · mount … · subbed … · history … ms` once it is subscribed and its history is in, and every say prints the time to its `ack` or `nack`. without the flag the same points are `performance` marks and measures named `rt:<topic>:<phase>` and `rt:ack:<key>`.

tests: `npm test` in `frontend` runs `frontend/tests/rt-*.test.ts` with node (the refcount, the worker's union, dead tabs, stale builds, mismatches, backoff, restarts, the watchdog, since and behind, asks, flapping a topic 1000 times, what a later tab is told, peeks: the ttl, a takeover, a press in StrictMode, the worker's peek union). the rust tests hold that a peek is not counted, that a takeover counts it, that a peek takes an ip slot, and which rooms a set counts. `tests/rt-live.test.ts` runs only with `RT_URL` set to a running `/rt`; it also checks, on a real server, that a peek leaves the count alone until it is taken over.

`/online` on the chat process lists the names its `/rt` sockets hold, like `/online` on the events process does for `/events`; it is not routed by caddy. a name's sockets are the two added up.

## deploy

the `chat` container (api image) serves `/rt` and `/rt/ticket`; caddy routes `/rt` and `/rt/*` to `chat:4100` (`frontend/Caddyfile`), rate limited as `rt-socket` (60/min/ip) and `rt-ticket` (30/min/ip) in `api/src/ratelimit.rs`.
