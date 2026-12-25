# shared accounts (admin and stats)

Stats no longer signs in with a password: no shared account, no `STATS_USER` login, no stats
password change (`metrics.md`, "sign in"). Admin's `/api/shared/login` and `/api/shared/password`
are gone. What follows about stats password sessions describes the code before that; the stats
level column and `/api/shared/session`, `/logout` and `/mod/*` stay for the mod tab.

One account works on both admin.nodentity.xyz and stats.nodentity.xyz, with its own level on
each. Billy (the GitHub owner) manages them from admin's `accounts` page. Every password user can
change their own password from either site.

## design

- **One store.** `admin_accounts` on the home machine (the main database) is the only place accounts live.
  It has `admin_level` and `stats_level`
  (`none` | `view` | `edit`, default `view`).
- **Stats asks admin.** The monitor (`api monitor` on the edge) has no database. For a password
  that is not its own `STATS_USER` pair, it posts to admin's `/api/shared/*` over the tunnel it
  already has (`ADMIN_ACCOUNTS_URL`, default `http://10.66.7.2:4600`, admin-web's caddy, which
  proxies `/api/*` to admin-api). There is **no new secret**: stats proves nothing about itself;
  it passes on what the user typed, and admin checks it exactly as its own login form does.
- **What is public.** `/api/shared/*` also answers through admin.nodentity.xyz. That is fine: they
  are no stronger than the login form (the same argon2 check, the same dummy hash for unknown or
  removed names, the same per-ip and per-username counters and lockout), and a stats token only
  reads `{username, level}` or changes the holder's own password, which needs the old one.
- **GitHub stays the owner's way in.** An allowlisted GitHub id may sign in and is full edit on both
  sites, and only a counted GitHub session (standalone, or bound to the password session it was
  started from) is a **manager**. No password account, whatever its levels, can manage accounts.
- **The env logins stay.** `ADMIN_LOGIN_USER`/`ADMIN_LOGIN_PASSWORD` are view on admin,
  `STATS_USER`/`STATS_PASSWORD` are view on stats. They can't change their password (the menu item
  isn't drawn and the server answers `403 the shared login can't change its password`), and
  admin's pair is not accepted by `/api/shared/login`.

## levels

| level | admin | stats |
|---|---|---|
| `none` | login refused, `403 no access to this site` (only after the password checked out; a wrong pair is the plain `401`) | the same, from `/api/shared/login` and so from the stats form |
| `view` | reads | reads |
| `edit` | reads and writes (the group cap), **no GitHub step** | reads, and passes `require_editor` |

Levels are read from the row on every admin call, so a change lands on the next request. Stats
rechecks an account session with admin at most every 30 s, so a change there lands within 30 s.

## routes (admin)

| route | who | what |
|---|---|---|
| `GET /api/accounts` | manager | rows (`id, username, admin, stats, created_at, created_by, password_set_at, last_login_at, revoked_at, revoked_by`), `shared` (the env login as a fixed row), `github` (the admin and stats GitHub allowlists, one row per id, see below), `me` (the manager's own bound account id or null) |
| `POST /api/accounts {username, password?, admin?, stats?}` | manager | `password` typed (12 to 256 characters) or empty for a 32-byte one shown once; levels default `view`/`view`. answers `{id, username, password: <made one> \| null, admin, stats}` |
| `PUT /api/accounts/{id}/levels {admin, stats}` | manager | sets both |
| `POST /api/accounts/{id}/password {password?}` | manager | reset, the same typed-or-made rule. new generation: every session of that user on both sites ends |
| `POST /api/accounts/{id}/remove` | manager | `revoked_at`/`revoked_by`, new generation. rows are never deleted |
| `POST /api/account/password {old, new, confirm}` | the account itself | change own password |
| `POST /api/shared/session {token}` | anyone (stats) | `{username, level}` or `401` |
| `POST /api/shared/logout {token}` | anyone | `204` |
| `GET /api/shared/mod/summary`, `/allow`, `/ip-bans`, `/blocks` | `Authorization: Bearer <token>`, stats `view` or `edit` | the stats mod tab's reads (`ip-bans-and-vpn.md`, "the stats mod tab") |
| `POST /api/shared/mod/allow`, `/allow/{id}/remove`, `/ip-bans/{id}/lift` | `Authorization: Bearer <token>`, stats `edit` | its writes; `view` is `403 view only` |

Not a manager: `403 only the owner can manage users`; no session at all: `403 log in needed`.
Refusals on the account routes are `409`: `that name is taken` (the env username too),
`that user is removed`, `already revoked`, `you can't remove yourself` (only when the GitHub
session is bound to that very account). The old "can't revoke the last admin" rule is gone: the
GitHub owner can always sign in and add an account back, so the table may be empty.

A `github` row's `admin` is `edit` when the id is in `ADMIN_GITHUB_ALLOWED_IDS`, else `none`. Its
`stats` comes from the stats monitor, which keeps `STATS_GITHUB_ALLOWED_IDS` on the edge: admin-api
asks `GET /github-ids` on the monitor's push listener (`STATS_GITHUB_IDS_URL`, empty:
`http://10.66.7.1:3003/github-ids`; `off` or `none`: never asked) with `Authorization: Bearer
${OPS_TOKEN}`, which the monitor takes when it equals a watched machine's token, as `/push` does. The
answer is `{ids}`, empty while stats github sign-in is off, and kept 60 s; a failed ask is not repeated for 15 s. An id there is `edit`
(github sign-in on stats reads and edits), one not there is `none`, an id only stats allows gets a
row with `admin: none`, and when the monitor can't be reached or refuses the token every row's
`stats` is `unknown` (its hover says `stats didn't answer`), never a guessed `none`.

`/api/admins*` and the `admins` page are gone; `/accounts` (tab `accounts`, drawn only when
`manager`) replaced them. The tab is not called `users` because `users` is already the site user
search.

## mod (stats)

The stats `mod` tab is the first stats feature that needs data only the home machine has. Stats keeps the
account's admin token in its session already, so it sends that token as a bearer on
`/api/shared/mod/*` and admin answers for the account it belongs to: the token must still hold
(not removed, same generation, `stats_level != none`, else `401` and stats ends the session),
`view` reads, `edit` writes. Stats checks the level it last saw before asking (so a `view` write
never leaves the edge) and passes admin's `2xx` bodies through; admin's `400`, `401`, `403`, `404`,
`409` and `429` come back with only their `error`, anything else is `503 accounts are unreachable,
try again`. The env login has no admin token: `403 needs a stats account`.

A GitHub sign-in on `STATS_GITHUB_ALLOWED_IDS` has no admin token either, so for it stats mints a
one-time ticket (32 random bytes, kept hashed for 30 s with the GitHub id and login from the
server-side grant and the call it is for: method, path and the sha-256 of the body) and sends
`Authorization: Bearer stats-gh.<ticket>`. Admin redeems it with `POST /github-ticket {ticket}` on
the monitor's push listener (the `STATS_GITHUB_IDS_URL` host, `OPS_TOKEN` as the bearer, the same
pair as `/github-ids`). The monitor answers `{id, login, call, level}` once, only for a watched
machine's token and only while the id is still on its list, else `401`. Admin then refuses the call
unless the method, path and body digest it received match `call` and the id is on its own
`ADMIN_GITHUB_ALLOWED_IDS`, on every read and write. An id on both lists is `edit`; there is no
view tier. Anything else fails closed: an unknown, spent or expired ticket or a wrong call is
`401`, an id off admin's list `403 no access to this site`, and a monitor that can't be reached,
refuses the token or answers anything malformed is `503 stats didn't answer` (stats shows it as
`accounts are unreachable, try again`). Writes count 30 a minute per GitHub id
(`adminsite:modwrites:gh:<id>`), and the audit line and `added_by`, `revoked_by` or `lifted_by` say
`gh:<login>` with `github_id`, a name no password account can take. Admin redeems at most 240
tickets a minute per client address (`adminsite:modtickets:<ip>`, then `429`), and stats holds at
most 1000 live tickets (then `429 too many tries, wait a bit`). A password account that also signed
in with GitHub keeps using its own admin token for reads, and for writes when it has `edit`; only a
`view` account's writes go by the GitHub ticket. So the owner's GitHub id must be
in `STATS_GITHUB_ALLOWED_IDS` on the edge and in `ADMIN_GITHUB_ALLOWED_IDS` on the home machine.
`POST /api/monitor/mod/allow/me` fills in the client ip stats saw (the first `X-Forwarded-For`
entry, else the connection), `400 no ip seen` when it has none. Writes count 30 a minute per
account on admin, write an audit line with `site: stats`, and publish `mod:allow` on the home machine's redis.
Routes, input rules and the page: `ip-bans-and-vpn.md`, "the stats mod tab".

## change password

Old, new, confirm (placeholders `current`, `new`, `again`). In order: the per-ip and per-username
lockout, `new == confirm` (`400 new passwords don't match`), 12 to 256 characters
(`400 12 to 256 characters`), `new != old` (`400 pick a new password`), then argon2 on the old one:
wrong is `401 wrong password` and counts as a failed login (10 in 10 minutes per ip and per name
lock both the login and the change). Success writes the new hash and a new generation, so every
other session of that user on admin and stats ends at its next call, and gives the current session
a fresh one (a new `admin_session` cookie on admin, with a bound GitHub session moved along; a fresh
admin token behind the same `stats_session` on stats, and the user's other stats sessions dropped
at once).

## sessions and invalidation

- admin: `admin_session` → redis `adminsite:session:<sha-256>` = `acct:<id>:<generation>`, 12 h.
- stats: `stats_session` → the monitor's `stats-sessions.json`, holding either the env login or
  `{sealed admin token, username, level}`, 30 days from the last use (`metrics.md`). Admin still
  ends its side after 7 days, and the next recheck then ends the stats session. The admin token is 32 random bytes; admin
  keeps `adminsite:shared:<sha-256 of it>` = `acct:<id>:<generation>` with `EX` 7 days, never the
  token itself.
- A session holds while the row is not removed and its generation matches; stats tokens also need
  `stats_level != none`. Reset, change and remove all change the generation.
- Stats rechecks with `/api/shared/session` at most every 30 s per session: `401` ends the stats
  session; admin unreachable is `503 accounts are unreachable, try again` for that request and the
  session is kept. Sign out ends the admin token too (best effort).
- Redis down on admin is `503`, never a pass.

## rate limits

- admin counts fails per ip (`adminsite:fails:<ip>`) and per username
  (`adminsite:fails:u:<sha-256 of the name>`), 10 in 10 minutes, then `429 too many tries, wait a bit`.
  The admin login, `/api/shared/login` and both password changes share these counters.
- The ip is the one admin-web's caddy sets in `X-Forwarded-For` (it trusts private ranges). Stats
  forwards its own client's ip in `X-Forwarded-For`, so a stats user is counted by their address,
  not the edge's.
- Stats keeps its own per-ip limiter in front (10 wrong in 10 minutes). Admin's `401` counts there,
  `403`, `429` and `503` do not.

## stats answers

| admin says | stats answers |
|---|---|
| `200` | session, cookie |
| `401` | `401 wrong user or password` |
| `403` | `403 no access to this site` |
| `429` | `429 too many tries, wait a bit` |
| anything else, or no answer in 5 s | `503 accounts are unreachable, try again` |

`/api/monitor/me` adds `user`, `level` and `account` (bool). `ADMIN_ACCOUNTS_URL`: unset or empty
means `http://10.66.7.2:4600`; `off` or `none` turns shared accounts off (only `STATS_USER` signs
in). No prod env change is needed.

## audit (admin)

`account.created` (`admin_level`, `stats_level`), `account.levels_set` (`from`, `to`, each
`{admin, stats}`), `account.password_reset`, `account.password_changed` (`site`),
`account.removed`, `account.refused` (`attempt`, `reason`, and `site` for a wrong old password).
All carry `target_name` and `account_id`; the manager's lines also `github`, `github_id`, `admin`.
`login`, `login.failed` (with `reason` when it was `no access`) and `logout` carry
`site: admin | stats`. Older `admin.*` lines still render. The audit filter `accounts` covers both.
The mod tab's writes add `mod.allow.add`, `mod.allow.remove` and `mod.ip_ban.lift` (with `site:
stats`, `account_id` and the actor's username); they fall under the `changes` filter.
No password, hash or token is ever written.

## grants

`scripts/admin.sh` grants admin_ro `SELECT (admin_level, stats_level)`;
admin_rw `SELECT`, `INSERT` and `UPDATE (admin_level, stats_level)`, plus `SELECT (generation)`
(the password change only applies to the generation it read).

## deploy order

1. The main api applies the baseline at boot. Deploy it first (the usual app deploy).
2. Then `./scripts/deploy.sh admin` on the home machine: it grants and starts admin.
3. Then `./scripts/deploy.sh --images <tag> stats` on the edge. A stats on the old build just keeps
   using `STATS_USER` only.

Break glass on the home machine: `./scripts/deploy.sh admin add <name> [<admin level> <stats level>]`
(default `view view`) prints a made password once.

## retiring the test logins

Not now. Once Billy has made real accounts and checked they work on both sites:

1. blank `ADMIN_LOGIN_USER` and `ADMIN_LOGIN_PASSWORD` in the home machine's `.env`, then `./scripts/deploy.sh admin` on the home machine;
2. blank `STATS_USER` and `STATS_PASSWORD` in the edge `.env`, then
   `./scripts/deploy.sh --images <tag> stats` on the edge.

With both blank, admin's password login takes only accounts, and stats takes only shared accounts
(plus GitHub on both).

## tests

- `cd admin/api && cargo test`: the accounts store runs in memory (`Store::Memory`) and sessions in
  `Kv::memory()`, so every route test runs with no database: the manager gate on every
  `/api/accounts` route (GitHub standalone and bound pass; env login, edit account, view account,
  bound GitHub without its password session, a stranger's GitHub and no session are refused),
  levels (`none` refuses login after the password, a level drop lands at once), edit accounts
  passing the cap gate without GitHub and view ones not, change password, and the shared endpoints
  (stats none, removed, generation change, lockout, broken redis). One test also runs the store
  against postgres when `ADMIN_TEST_RO_URL` and `ADMIN_TEST_RW_URL` are set.
- `cd api && cargo test --bin api monitor` (covers `monitor_gate` too), `cargo test --bin api github_gate`
  and `cargo test --bin api schema`: a mock admin (axum on
  `127.0.0.1:0`) checks the env pair, account login, the 401/403/429/unreachable mapping, the
  forwarded ip, rechecks ending a session, `require_editor` with stats edit, the password change
  swapping the token and dropping the user's other sessions, and `ADMIN_ACCOUNTS_URL=off`.
- the mod tab: `cd admin/api && cargo test ipmod` checks the level gate (`none` refused, `view`
  can't write, `edit` can), the per-account write limit, cidr parsing and normalization, the one-box
  entry rules and names that can't exist; with `ADMIN_TEST_OWNER_URL`, `ADMIN_TEST_RO_URL` and
  `ADMIN_TEST_RW_URL` (or `TEST_DATABASE_URL` alone, used for all three, which checks the queries but
  not the grants) it also adds, refuses and removes whitelist rows, resolves names and ids, searches
  and lifts ip bans and reads the block log. `cd api && cargo test --bin api monitor` covers the
  stats proxy against the mock admin: signed out `401`, env login `403`, view reads and is refused
  writes before admin is asked, edit writes with only the known fields and the seen ip, admin's
  refusals passed through, admin down `503`, a level drop and a lost token. `test/monitor-page.js`
  (`modTab`, run by `test/monitor.js`) drives the tab with mocked answers.
