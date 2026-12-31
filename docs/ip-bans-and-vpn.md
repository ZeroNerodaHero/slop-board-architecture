# ip bans and vpns

A group ban follows the account. It also follows the networks the account used in the last 30 days, for 30 days, so a fresh account on the same connection can't walk back in. A vpn, proxy, tor exit or hosting network can read everything but cannot post in public (see [vpn: read only](#vpn-read-only)); `ip_block_log.provider` and `chat_*.intended_kind` are for that.

```mermaid
flowchart LR
  hit[login, signup, a chat line, a dm, a sealed line] -->|net_hash, at most once an hour| nets[(account_nets)]
  ban[a keeper bans] -->|same transaction: 5 newest nets, 30 days| ipb[(group_ip_bans)]
  join[join, request, invite] --> gate{ip_bans::gate}
  gate -->|net banned, not exempt, not allowed| refuse[403 ip_banned]
  refuse --> modal[the ip ban modal: ask keepers]
  modal -->|POST ip-appeal| req[(group_join_requests, ip_banned)]
  req -->|a keeper approves| ex[(group_ip_exempt)]
```

## the real ip

The api reads the client ip with `crate::auth::client_ip`: the first entry of `X-Forwarded-For` (`api/src/auth.rs`), or `?` when there is none. Caddy sets that header from the connection in front of it. No `cf-*` header is read or trusted (`cf-connecting-ip`, `cf-ipcountry` and the rest): anyone can send those to an origin that is reachable. Stripping a client-sent `X-Forwarded-For` at Caddy is pending Billy's ok; until then the first entry is what the request says it is.

A raw ip is never stored. It only lives in memory for the request, and is bound into the one gate query so postgres can test it against `ip_allow.cidr`.

## net_hash

`net_hash::net_hash_with(key, ip)` (`api/src/net_hash.rs`):

- the ip is parsed; `?`, empty, a port or a cidr give no hash (`None`), so no net is ever recorded or matched for them.
- ipv4 is its `/32`. an ipv4-mapped ipv6 (`::ffff:a.b.c.d`) is that ipv4.
- ipv6 is masked to its `/64`: one home or one phone network hands out a whole `/64`, so every address in it is one net.
- the canonical network (`203.0.113.7/32`, `2001:db8:1:2::/64`) is hmac-sha256'd with the key in `net_hash_key` as `net:<network>`, hex, cut to 32 characters.

`net_hash::net_hash(db, ip)` loads the key from the database (`net_hash::key`, made on first use). Rotating the key (replacing the `net_hash_key` row) makes every stored `net_hash` unmatchable: every ip ban stops working and every alt flag goes quiet at once. That is the way to drop them all.

## account_nets

`ip_bans::record_net` upserts `(user_id, net_hash)` with `last_seen = now()`. A redis `SET netseen:<user>:<net_hash> NX EX 3600` in front of it means a net is written at most once an hour per account. `ip_bans::seen` runs it in the background and only logs a failure; a request never waits on it or fails for it.

It runs on: password login and signup (`auth.rs`), oauth login, the desktop handoff and oauth signup (`oauth.rs`), a signed-in chat line in a group (the chat sockets and `rt.rs` `say`, after `chat::accept` takes it), a dm (`dms.rs` `send`) and a sealed group line (`shield_groups.rs` `send_sealed`).

## sweeps

`ip_bans::sweep`, started beside the shield blob sweep in `main.rs`, runs hourly under a redis lease (`ipbans:sweep`), so one api instance does it. It deletes `account_nets` rows not seen for 30 days and `ip_block_log` rows older than 30 days.

## group ip bans

- a ban (`group_mod::put_ban`, so the ban route and the automod) writes the account ban and, in the same transaction, one `group_ip_bans` row for each of the account's 5 most recent nets seen in the last 30 days, expiring in 30 days. A second ban of the same account lifts its old rows (`lifted_by = 'rebanned'`) and writes fresh ones. The account ban stays until an unban.
- an unban lifts the account's live rows for that group in the same transaction (`lifted_at`, `lifted_by` = the keeper's name).
- the gate, `ip_bans::gate`, is one query (`STANDING_SQL`): a live row for the group and the caller's current net (`lifted_at IS NULL AND expires_at > now()`), the caller in `group_ip_exempt` for the group, and an active `ip_allow` row for the caller's account or a `cidr` the caller's ip is inside (`inet <<= cidr`). Refused only when the net is banned and neither of the other two holds. A refusal is logged to `ip_block_log` (`kind = 'group_ip_ban'`, the net hash, the account, the group, the route).
- every way in goes through it: `POST /api/groups/{group}/join` (which is also the join request into a private group) and redeeming an invite, `POST /api/groups/join/{code}` (`shield_groups::redeem_core`). Approving a request does not: the keeper is the one letting them in.

A refusal is:

```json
HTTP 403
{ "error": "this network is banned here", "code": "ip_banned" }
```

The page opens the ip ban modal (`IpBannedDialog`, mounted once in the shell): "this network is banned here", "ask the keepers to let you in.", `ask keepers` and `ok`.

An ask that gets no answer for 20 seconds is given up and the page looks once (`press` in `press.ts`). Only an encrypted group says whether the ask is there (`join.pending`, put on the group's answer by `room_view` for somebody who is not in it): filed closes the modal like an answer, not filed says `not sent`. A public group and a private one without encryption have `join: null` for everybody, so there, when the look fails, and when it was answered for another account than the page shows (`asMe` in `group-presses.ts`, as for a join), the modal gives only the reason (`no answer`, `could not reach the server`) over `you can ask again`, and never `not sent`. Asking again is safe: there is one row per group and person, and the owners hear only of a new one. A modal closed meanwhile tells it as a notice with the group's name on the page that is open (`moss · ask not sent` over the reason when it is known not to be there, else `moss · ask to keepers` over the reason and `you can ask again`), never to the next account in the tab, and never in the modal of another group: that one is closed first, and a notice it takes away comes back after it. Several failed asks are told one after the other.

## alts are flagged, not kicked

Nobody is removed for sharing a net. A member, a requester or a banned account (not the banned account itself) whose `account_nets` row from the last 30 days matches a live, unexpired `group_ip_bans` row of the group gets `possible_alt: true`, one query per page (`ip_bans::possible_alts`), on:

- the room's roster for someone with kick or ban powers, and `GET /api/groups/{group}/members` (`false` for everyone else),
- `GET /api/groups/{group}/join-requests`,
- `GET /api/groups/{group}/bans`.

The manage window shows a `possible alt` chip with the tooltip "shares a network with a banned account".

## appeals and exempt

`POST /api/groups/{group}/ip-appeal` (`ask keepers`): signed in, 5 an hour per account (`rl:ipappeal:<id>`), on the `write` tier. A member gets `204`; an account banned from the group `403 you are banned`; a caller whose net is not banned there `409`; at the group cap `409 group_limit`. Otherwise it files the join request with `ip_banned = true` (a second ask changes nothing and does not ping the keepers again) and answers `202 {"pending": true}`.

The request shows with an `ip banned` chip in the manage window. A shield group lists every request in its requests tab, for the owners and keepers. Any other group lists only ip banned requests, for whoever holds the ban power: a public one at the top of its bans tab (`#bans-asks`, `asking to be let in`, drawn only while there are any or the list could not load), a link-only one (private or nsfw) in its requests tab. The list is asked for as the window opens and again as its tab opens (`useJoinAsks`, `shared-components/shield/join-asks.ts`), and while the window is open again on every `join_request` and `join_handled` of the group and when a lost connection returns, at most once a second. Both events go to everybody who may answer (`who_may_answer`, `api/src/shield_groups.rs`): owners and keepers, and in a group that is not encrypted also the members whose roles hold the ban power. An ask taken back is told as `join_handled` with `approved: false`. In an encrypted group the person who asks, or takes the ask back, hears it too (`tell_of_own_ask`), so their open page shows it also when it lands late or was pressed on another device; the page of such a group tells them `join.pending` anyway. In any other group they hear nothing of their own ask, as nothing there tells whether one exists, and an ask past a banned network is told to nobody but those who may answer, in every group. An answered person is left out of the lists asked for before the answer came back; an ask made later (`requested_at`) shows. The open bans tab of a public group gets nothing new above its ban form, so the form never moves under a finger: new asks, and a load that failed, wait until the tab is opened again; answered rows go at once. Nothing in the bell tells anybody about an ask. Approving one writes `group_ip_exempt (group, user, by)` and adds the member; from then on the gate lets that account in from any net in that group. Denying deletes the request, and answers `404 no such request` when there is none, as approving does; the page says so and takes the row away.

Approving is one transaction (`shield_groups::let_in`): the account's memberships are held first, then the group, as a rename and a ban do, and the name is read under that hold. If the person cannot be let in, nothing is written and the request stays: `409 group_limit` at the group cap, `403 they are banned`, `404` when the group or the request is gone. A member never has a request: whatever makes someone a member clears it in the same transaction (`groups::add_member_in`). Every ask (an appeal, the join button of a private group, an invite that asks a keeper) checks membership and the ban under the same hold (`groups::hold_to_ask`) before it is filed, so one sent while they get in or are banned is not filed, uses up no invite and is not told to the keepers.

## whitelist

`ip_allow` is the site-wide whitelist the admin site edits: a row is either a `cidr` or a `user_id`, never both, until `revoked_at`. The admin roles get it in `scripts/admin.sh`: `admin_ro` reads `group_ip_bans`, `ip_allow`, `ip_block_log` and `account_nets`; `admin_rw` reads, adds and revokes `ip_allow` rows and can lift a `group_ip_bans` row. Run `./scripts/deploy.sh admin role` after the api has applied the baseline.

The vpn check keeps the live rows in memory (see [whitelist in memory](#whitelist-in-memory)). After adding or revoking a row, `PUBLISH mod:allow 1` on redis makes every api and chat process reload at once; otherwise it takes up to 60 seconds.

## vpn: read only

A vpn, proxy, tor exit or hosting network is read only for public posting. Everything else works as usual.

| on a vpn | |
| --- | --- |
| blocked | a group chat line (plain or sealed), and a chat picture, video or voice upload meant for a group |
| allowed | dms and dm uploads, every `GET` and page load, watching, chat history, login, sign up, making a group, joining a group |

No check ever runs on a `GET` or a page load. A refusal is:

```json
HTTP 403
{ "error": "turn off your vpn to post. you can still read.", "code": "vpn" }
```

`crate::vpn::refusal()` builds it with the same `ApiError::code` the `ip_banned` refusal uses. The page opens the vpn modal (`VpnDialog`, mounted once in the shell, opened by `vpnAtom`): "vpn detected", the shield, "turn off your vpn to post. you can still read." and `ok`. `request` and the upload path in `frontend/src/infra/api.ts` call `noticeVpn` on any answer with `code: "vpn"`, so every route opens it, with one exception: while the new thread box sends it takes the notice (`takeVpn` in `frontend/src/infra/vpn.ts`) and shows `turn off vpn to post` in its footer slot instead of the modal; it hands it back when that send settles or the box closes. The composer does not change: a refused line goes back in the draft with its pictures and reply, with no failed line and no notice; a refused upload's tile is taken away and nothing else is.

### where it runs

`api/src/vpn.rs` is started by `vpn::start` in both processes that take posts: the api (`main.rs`: uploads and sealed group lines) and chat (`chat::run`: the chat sockets and `/rt`). Each process keeps its own lists. Startup never waits for a download.

| route | where | route in the log |
| --- | --- | --- |
| group channel socket, `/chat/{server}/{channel}`, and the group socket | `chat.rs` `handle`, `handle_server` | `group chat` |
| `/rt` `say` | `rt.rs` `Conn::say`, before `chat::accept` | `group chat` |
| `POST /api/groups/{group}/channels/{channel}/sealed` | `shield_groups.rs` `send_sealed` | `group chat` |
| `POST /api/chat-images`, `/api/chat-videos`, `/api/chat-audio` | the `upload` handlers | `chat image upload`, `chat video upload`, `chat audio upload` |

On a socket the check runs once per socket session, the first time it tries to send, and a settled verdict is kept on the session (`vpn::Once`); a proxycheck miss is asked again on the next send, for signed-in users and guests (guests have no user id). The error frames are:

```json
{"type":"error","error":"turn off your vpn to post. you can still read.","code":"vpn"}
{"type":"nack","rid":"…","error":"turn off your vpn to post. you can still read.","code":"vpn"}
```

The first is the chat socket's, the second `/rt`'s answer to a `say`. A test (`vpn::tests::only_the_posting_handlers_run_the_check`) fails if the check shows up anywhere else, or goes missing from one of these.

### the order

`vpn::check(state, user, ip)` gives `Allow` or `Block { provider }`:

1. no ip, or an ip that does not parse: allow.
2. the whitelist (an active `ip_allow` cidr the ip is in, or the account): allow.
3. iCloud Private Relay: allow, even when a block list also has the address.
4. tier 1 lists: block, with provider `tor`, `x4b-vpn`, `x4b-dc` or `asn`.
5. a private, loopback or link-local address: allow, and nothing is asked.
6. tier 2 cache `vpn:<net_hash>`: `1` blocks (provider `proxycheck`), `0` allows.
7. a miss: allow now, and ask proxycheck in the background.

The ip is `crate::auth::client_ip`, as everywhere else here. No `cf-*` header is read.

### tier 1: lists in memory

Downloaded into memory at startup and every 6 hours, with a 20 second timeout and a size cap each:

| list | url | cap |
| --- | --- | --- |
| tor exits | `https://check.torproject.org/torbulkexitlist` | 4 mb |
| x4b vpn | `https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv4.txt` | 16 mb |
| x4b datacenter | `https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv4.txt` | 16 mb |
| hosting asns | `https://iptoasn.com/data/ip2asn-combined.tsv.gz` | 48 mb gzip |
| iCloud Private Relay (allow) | `https://mask-api.icloud.com/egress-ip-ranges.csv` | 64 mb |

- The iptoasn file is unpacked as it streams in (`flate2::write::GzDecoder` into a line parser), so the whole file is never in memory. Only ranges whose asn is in `vpn::HOSTING_ASNS` are kept: aws, google cloud (`396982`, not `15169`), azure, digitalocean, ovh, hetzner, linode/akamai, vultr/choopa, m247, datacamp, leaseweb, contabo, oracle, alibaba, tencent, quadranet, psychz, hostinger, scaleway, ionos, g-core, colocrossing, frantech/buyvm, clouvider, huawei cloud, worldstream and ip volume.
- Apple's list is the first column of the csv, ipv4 and ipv6.
- Every list is a sorted, merged `Vec<(u128, u128)>`, looked up by binary search. An ipv4 address lives at its `::ffff:a.b.c.d` place, so it never lands in an ipv6 range.
- A download that fails, comes back over its cap, shorter than its content length, as a broken gzip, or with too few ranges (fewer than 100, or 1,000 for Apple and the asns) is dropped and the last good copy stays. Each list swaps on its own behind an `RwLock`, held only to clone an `Arc`, so a lookup never waits on a download.
- ipinfo lite needs a token, so it is not used.

### tier 2: proxycheck.io

Only on a cache miss, and never on the request: the request is allowed and a background task asks `GET https://proxycheck.io/v3/<ip>` with an 800 ms timeout. Billy is fine with sending ips there.

- one ask per net at a time: `SET vpn:pending:<net_hash> 1 NX EX 60`.
- a daily cap: `INCR vpn:pc:<yyyy-mm-dd>` (kept 2 days). Without a key proxycheck gives 100 asks a day per querying ip, so the api stops at 95. A free key gives 1,000 a day, and then it stops at 950. The key is the optional `PROXYCHECK_KEY`, sent as `?key=`; Billy has to add one to `.env` for the higher cap. At the cap the check stays open.
- the answer is read leniently: `status` must be `ok` or `warning`, the object under the ip (or the first object with `detections` or `network`) is looked at, and it is a block when `detections.proxy`, `vpn`, `tor` or `hosting` is true, or `network.type` is `Hosting`.
- the verdict is cached as `vpn:<net_hash>` = `1` or `0` for 24 hours. A timeout, an http error, a 429 or json it cannot read caches nothing and allows.

`net_hash` is the same keyed hash as the group ip bans (an ipv4 `/32`, an ipv6 `/64`), so no raw ip is in redis.

### whitelist in memory

The active `ip_allow` rows (`revoked_at IS NULL`: cidrs and accounts) are loaded at startup, again every 60 seconds, and at once when a message comes on the redis pub/sub channel `mod:allow` (subscribed again 5 seconds after it drops). A whitelisted account or ip skips every check, the cached proxycheck verdict included.

### the block log

Every block writes one `ip_block_log` row: `kind = 'vpn'`, the net hash, the account (none for a guest), the group if there is one, the route and the provider. It is a spawned insert, and `SET vpn:log:<net_hash>:<route> NX EX 60` keeps it to one row per net and route a minute. Rows are deleted after 30 days by the hourly ip sweep, with the group ip ban rows.

### uploads say where they are going

`POST /api/chat-images`, `/api/chat-videos` and `/api/chat-audio` take `?kind=dm` or `?kind=group` (voice notes add it after `peaks`). The handlers read it before the body: `dm` skips the check; anything else is checked first, and a vpn is refused with the 403 before the body is read, so nothing is stored. The kind goes into `chat_images.intended_kind` (the video's poster too), `chat_videos.intended_kind` and `chat_audio.intended_kind`. A missing or unknown kind is checked like `group` and stored as `NULL`.

The page sends it from `Attachments` (`frontend/src/infra/chat-attach.ts`): a group chat says `group`, a dm `dm`. Saying `dm` for a group picture only makes an orphan: the group send gate still refuses the line, and the unposted upload sweep removes the file.

### redis keys

| key | ttl | what |
| --- | --- | --- |
| `vpn:<net_hash>` | 24 h | proxycheck's verdict, `1` or `0` |
| `vpn:pending:<net_hash>` | 60 s | one ask in flight per net |
| `vpn:pc:<yyyy-mm-dd>` | 2 days | asks made that day |
| `vpn:log:<net_hash>:<route>` | 60 s | one block log row a minute |
| channel `mod:allow` | | reload the whitelist now |

### fail open

Every failure allows: no lists yet, a list that never loaded, redis down, the net hash key unreadable, proxycheck slow, failing or at the cap. The worst case is a vpn that can post, never a reader who cannot.

## the stats mod tab

The stats page (`api/src/monitor.html`, tab `mod`) shows and edits the whitelist, the group ip bans and the block log. Stats runs on the edge with no database, so it goes through admin the way shared-account logins do (`shared-accounts.md`): `api/src/monitor_mod.rs` forwards the signed-in account's admin token as `Authorization: Bearer <token>` to `ADMIN_ACCOUNTS_URL`, with the client's ip in `X-Forwarded-For`, and `admin/api/src/ipmod.rs` checks the token and the account's `stats_level` and reads or writes the main database on the home machine.

```mermaid
flowchart LR
  page[stats page, tab mod] -->|/api/monitor/mod/*| stats[monitor_mod.rs on the edge]
  stats -->|Bearer admin token, X-Forwarded-For| admin[ipmod.rs on the home machine]
  admin -->|admin_ro reads, admin_rw writes| db[(ip_allow, group_ip_bans, ip_block_log)]
  admin -->|PUBLISH mod:allow| redis[(redis on the home machine)]
  redis --> api[api whitelist reload]
```

| stats route | admin route | level |
|---|---|---|
| `GET /api/monitor/mod` | `GET /api/shared/mod/summary`: active whitelist rows, live ip bans, blocks of the last 7 days by kind and provider with 24 h and 7 d counts, and the caller's `level` and `username` | view |
| `GET /api/monitor/mod/allow` | `GET /api/shared/mod/allow`: active rows, newest first, at most 500 | view |
| `POST /api/monitor/mod/allow {entry \| cidr \| user, note}` | `POST /api/shared/mod/allow` → `201` with the row | edit |
| `POST /api/monitor/mod/allow/me {note}` | the same, with `cidr` set to the client ip stats saw | edit |
| `POST /api/monitor/mod/allow/{id}/remove` | `POST /api/shared/mod/allow/{id}/remove`: sets `revoked_at` and `revoked_by`, the row is kept | edit |
| `GET /api/monitor/mod/ip-bans?q=` | `GET /api/shared/mod/ip-bans`: group, user, hash prefix, `banned_at`, `expires_at`, `status` (`live`, `lifted`, `expired`), live first, at most 200 | view |
| `POST /api/monitor/mod/ip-bans/{id}/lift` | `POST /api/shared/mod/ip-bans/{id}/lift`: sets `lifted_at` and `lifted_by` | edit |
| `GET /api/monitor/mod/blocks?kind=&since=` | `GET /api/shared/mod/blocks`: `ip_block_log` rows newest first, at most 200, `since` one of `1h`, `24h`, `7d` (the default) or `30d`, `kind` an exact kind | view |

- levels: `none` holds no stats session (admin answers `401`, stats ends the session); `view` reads, a write is `403 view only` (stats refuses it before asking admin, and admin checks again); `edit` reads and writes. GitHub sign-in holds no admin token, so they get `403 needs a stats account`.
- whitelist input: one box takes an ip, a cidr or an account. Anything with a `.`, `:` or `/` made of hex digits is parsed as an address with the standard library: a bare ip becomes `/32` or `/128`, host bits are masked off (`203.0.113.7/24` is kept as `203.0.113.0/24`), an ipv4-mapped ipv6 is its ipv4, and ranges wider than `/16` (ipv4) or `/32` (ipv6) are refused (`400 range too wide`) so one entry can't switch the bans off. Anything else is an account: a uuid is `users.id`, otherwise a name (a leading `@` is dropped, it is lowercased) looked up in `users.name`; no such account is `404 no such user`. An active entry for the same cidr or account is `409 already allowed`. Notes are cut to 200 characters with control characters blanked.
- lifting a row that is already lifted is `409 already lifted`; an unknown id is `404 not found`.
- `added_by`, `revoked_by` and `lifted_by` are the shared account's username.
- raw ips show only for whitelist rows, which were typed on purpose. Ip bans and blocks show the first 8 characters of `net_hash`, never the whole hash.
- every write appends an admin audit line before it commits (`mod.allow.add`, `mod.allow.remove`, `mod.ip_ban.lift`, with `site: stats`, the actor, the client ip, the id and the cidr or account); if the line can't be written nothing changes (`503 audit log failed, nothing changed`).
- writes are limited to 30 a minute per account (`adminsite:modwrites:<account id>`, `429 too many changes, wait a bit`); stats' own per-ip limiter sits in front as for every monitor route.
- after every committed write admin publishes `mod:allow` on the home machine's redis (payload `allow` or `ip_ban`). Admin already has `REDIS_URL` on `nodentity_default`, the same redis the api uses, so no new env or secret is needed. A failed publish is only logged: the api's whitelist reload every 60 s catches up.
- the page: a summary (whitelist, live ip bans, vpn blocks 24 h and 7 d, where vpn means any kind but `group_ip_ban`, and a kind and provider table), the whitelist with the add form (`ip` and `note` boxes, `add`, `allow my ip`) and a `remove` per row, the ip bans with a search box and a `lift` per live row, and the blocks with `since` and `kind` buttons. View accounts get the same tables with no form and no buttons. `remove` and `lift` open the `#ask` confirm; a refusal opens the `#note` notice; an empty add marks the box `aria-invalid`. The tab refreshes every 30 s.

### deploy order

1. The api (the usual app deploy).
2. `./scripts/deploy.sh admin` on the home machine: grants the tables (the `role` step in `scripts/admin.sh`, idempotent) and starts the admin with the `/api/shared/mod/*` routes.
3. `./scripts/deploy.sh --images <tag> stats` on the edge. A stats on the old build has no mod tab; a new stats before step 2 shows `accounts are unreachable, try again` on the tab until admin is up.
