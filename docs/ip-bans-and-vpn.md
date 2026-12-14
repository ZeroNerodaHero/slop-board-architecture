# ip bans and vpns

A group ban follows the account. Since migration `0059-ip-bans-vpn`, it also follows the networks the account used in the last 30 days, for 30 days, so a fresh account on the same connection can't walk back in. Phases 0 to 2 of the ban evasion and vpn plan are here. The vpn and proxy detection that `ip_block_log.provider` and `chat_*.intended_kind` are for comes in later PRs, against the same migration.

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

`guests::net_hash_with(key, ip)` (`api/src/guests.rs`, beside `ip_hash_with`):

- the ip is parsed; `?`, empty, a port or a cidr give no hash (`None`), so no net is ever recorded or matched for them.
- ipv4 is its `/32`. an ipv4-mapped ipv6 (`::ffff:a.b.c.d`) is that ipv4.
- ipv6 is masked to its `/64`: one home or one phone network hands out a whole `/64`, so every address in it is one net.
- the canonical network (`203.0.113.7/32`, `2001:db8:1:2::/64`) is hmac-sha256'd with the guest key (`chat_guest_key`) as `net:<network>`, hex, cut to 32 characters.

`guests::net_hash(db, ip)` loads the key from the database the way `identify` does. Rotating the key (replacing the `chat_guest_key` row) makes every stored `net_hash` unmatchable: every ip ban stops working and every alt flag goes quiet at once. That is the way to drop them all.

## account_nets

`ip_bans::record_net` upserts `(user_id, net_hash)` with `last_seen = now()`. A redis `SET netseen:<user>:<net_hash> NX EX 3600` in front of it means a net is written at most once an hour per account. `ip_bans::seen` runs it in the background and only logs a failure; a request never waits on it or fails for it.

It runs on: password login and signup (`auth.rs`), oauth login, the desktop handoff and oauth signup (`oauth.rs`), a signed-in chat line on a stream or in a group (the chat sockets and `rt.rs` `say`, after `chat::accept` takes it), a dm (`dms.rs` `send`) and a sealed group line (`shield_groups.rs` `send_sealed`).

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

## alts are flagged, not kicked

Nobody is removed for sharing a net. A member, a requester or a banned account (not the banned account itself) whose `account_nets` row from the last 30 days matches a live, unexpired `group_ip_bans` row of the group gets `possible_alt: true`, one query per page (`ip_bans::possible_alts`), on:

- the room's roster for someone with kick or ban powers, and `GET /api/groups/{group}/members` (`false` for everyone else),
- `GET /api/groups/{group}/join-requests`,
- `GET /api/groups/{group}/bans`.

The manage window shows a `possible alt` chip with the tooltip "shares a network with a banned account".

## appeals and exempt

`POST /api/groups/{group}/ip-appeal` (`ask keepers`): signed in, 5 an hour per account (`rl:ipappeal:<id>`), on the `write` tier. A member gets `204`; an account banned from the group `403 you are banned`; a caller whose net is not banned there `409`; at the group cap `409 group_limit`. Otherwise it files the join request with `ip_banned = true` (a second ask changes nothing and does not ping the keepers again) and answers `202 {"pending": true}`.

The request shows with an `ip banned` chip in the requests tab. In a private group that tab is the owners' and keepers'; in an open group it is whoever holds the ban power, and lists only ip banned requests. Approving one writes `group_ip_exempt (group, user, by)` and adds the member; from then on the gate lets that account in from any net in that group. Denying deletes the request.

## whitelist

`ip_allow` is the site-wide whitelist the admin site edits: a row is either a `cidr` or a `user_id`, never both, until `revoked_at`. The admin roles get it in `scripts/admin.sh`: `admin_ro` reads `group_ip_bans`, `ip_allow`, `ip_block_log` and `account_nets`; `admin_rw` reads, adds and revokes `ip_allow` rows and can lift a `group_ip_bans` row. Run `./scripts/deploy.sh admin role` after the api has applied 0059.

## the stats mod tab

The stats page (`api/src/monitor.html`, tab `mod`) shows and edits the whitelist, the group ip bans and the block log. Stats runs on the edge with no database, so it goes through admin the way shared-account logins do (`shared-accounts.md`): `api/src/monitor_mod.rs` forwards the signed-in account's admin token as `Authorization: Bearer <token>` to `ADMIN_ACCOUNTS_URL`, with the client's ip in `X-Forwarded-For`, and `admin/api/src/ipmod.rs` checks the token and the account's `stats_level` and reads or writes the main database on eve.

```mermaid
flowchart LR
  page[stats page, tab mod] -->|/api/monitor/mod/*| stats[monitor_mod.rs on the edge]
  stats -->|Bearer admin token, X-Forwarded-For| admin[ipmod.rs on eve]
  admin -->|admin_ro reads, admin_rw writes| db[(ip_allow, group_ip_bans, ip_block_log)]
  admin -->|PUBLISH mod:allow| redis[(redis on eve)]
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

- levels: `none` holds no stats session (admin answers `401`, stats ends the session); `view` reads, a write is `403 view only` (stats refuses it before asking admin, and admin checks again); `edit` reads and writes. The env login (`STATS_USER`) and GitHub sign-in hold no admin token, so they get `403 needs a stats account`.
- whitelist input: one box takes an ip, a cidr or an account. Anything with a `.`, `:` or `/` made of hex digits is parsed as an address with the standard library: a bare ip becomes `/32` or `/128`, host bits are masked off (`203.0.113.7/24` is kept as `203.0.113.0/24`), an ipv4-mapped ipv6 is its ipv4, and ranges wider than `/16` (ipv4) or `/32` (ipv6) are refused (`400 range too wide`) so one entry can't switch the bans off. Anything else is an account: a uuid is `streamers.id`, otherwise a name (a leading `@` is dropped, it is lowercased) looked up in `streamers.name`; no such account is `404 no such user`. An active entry for the same cidr or account is `409 already allowed`. Notes are cut to 200 characters with control characters blanked.
- lifting a row that is already lifted is `409 already lifted`; an unknown id is `404 not found`.
- `added_by`, `revoked_by` and `lifted_by` are the shared account's username.
- raw ips show only for whitelist rows, which were typed on purpose. Ip bans and blocks show the first 8 characters of `net_hash`, never the whole hash.
- every write appends an admin audit line before it commits (`mod.allow.add`, `mod.allow.remove`, `mod.ip_ban.lift`, with `site: stats`, the actor, the client ip, the id and the cidr or account); if the line can't be written nothing changes (`503 audit log failed, nothing changed`).
- writes are limited to 30 a minute per account (`adminsite:modwrites:<account id>`, `429 too many changes, wait a bit`); stats' own per-ip limiter sits in front as for every monitor route.
- after every committed write admin publishes `mod:allow` on eve's redis (payload `allow` or `ip_ban`). Admin already has `REDIS_URL` on `stream_default`, the same redis the api uses, so no new env or secret is needed. A failed publish is only logged: the api's whitelist reload every 60 s catches up.
- the page: a summary (whitelist, live ip bans, vpn blocks 24 h and 7 d, where vpn means any kind but `group_ip_ban`, and a kind and provider table), the whitelist with the add form (`ip` and `note` boxes, `add`, `allow my ip`) and a `remove` per row, the ip bans with a search box and a `lift` per live row, and the blocks with `since` and `kind` buttons. View accounts get the same tables with no form and no buttons. `remove` and `lift` open the `#ask` confirm; a refusal opens the `#note` notice; an empty add marks the box `aria-invalid`. The tab refreshes every 30 s.

### deploy order

1. The api with `0059` (the usual app deploy). It applies the migration at boot.
2. `./scripts/deploy.sh admin` on eve: grants the tables (the `role` step in `scripts/admin.sh`, idempotent) and starts the admin with the `/api/shared/mod/*` routes.
3. `./scripts/deploy.sh --images <tag> stats` on the edge. A stats on the old build has no mod tab; a new stats before step 2 shows `accounts are unreachable, try again` on the tab until admin is up.
