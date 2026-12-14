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
