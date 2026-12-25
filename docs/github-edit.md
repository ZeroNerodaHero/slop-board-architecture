# github sign-in

stats.nodentity.xyz signs in with GitHub only: no password form, no shared login, no account
sign-in, and no bound sessions (`metrics.md`, "sign in"). Everything below about passwords and
bound sessions is admin's.

admin.nodentity.xyz has two ways in, side by side on the login screen:

- the password form (`ADMIN_LOGIN_USER`/`ADMIN_LOGIN_PASSWORD`, and the shared accounts,
  `shared-accounts.md`). An env login only reads; an account reads, or also writes when its level
  is `edit`.
- `sign in with github`, for a GitHub account whose numeric id is on the site's allowlist. It needs
  no password session and gives a **standalone** GitHub session that reads and edits. This is how
  Billy gets in.

A password user can still add GitHub on top from the header (`sign in with github to edit`). That
gives a GitHub session **bound** to their password session: it edits only next to that same
password session, and the admin header keeps its read-only badge until it is there.

Code: `admin/api/src/github.rs` (admin) and `api/src/github_gate.rs` (stats). They are two small
copies of the same thing, since `admin/api` builds with `./api` as its only context and cannot share
a crate with the main api.

## two oauth apps

A GitHub OAuth app has one callback URL, so each site has its own app, made under Billy's GitHub
account (Settings, Developer settings, OAuth Apps, New OAuth App):

| site | homepage | authorization callback URL | where its env lives |
|---|---|---|---|
| admin | `https://admin.nodentity.xyz` | `https://admin.nodentity.xyz/api/github/callback` | the home machine, `.env` in the repo, passed by `admin/docker-compose.yml` |
| stats | `https://stats.nodentity.xyz` | `https://stats.nodentity.xyz/api/monitor/github/callback` | the edge, `~/slop-stream-architecture/.env` (or `monitor/.env` on a box of its own), passed by `monitor/docker-compose.yml` |

No scope is asked for: the public profile (`id`, `login`, `avatar_url`) is enough. Device flow and
signups stay off. The callback URLs did not change when the login-screen button came in, so the
apps need no edit.

## env

| variable | what it is |
|---|---|
| `ADMIN_GITHUB_CLIENT_ID` | the admin app's client id |
| `ADMIN_GITHUB_CLIENT_SECRET` | the admin app's client secret. never in the repo |
| `ADMIN_GITHUB_ALLOWED_IDS` | numeric GitHub user ids, comma separated. an allowlisted GitHub id may sign in and edit |
| `ADMIN_GITHUB_CALLBACK_URL` | empty: `https://admin.nodentity.xyz/api/github/callback` |
| `STATS_GITHUB_CLIENT_ID` | the stats app's client id |
| `STATS_GITHUB_CLIENT_SECRET` | the stats app's client secret. never in the repo |
| `STATS_GITHUB_ALLOWED_IDS` | numeric GitHub user ids, comma separated. an allowlisted GitHub id may sign in and edit |
| `STATS_GITHUB_CALLBACK_URL` | empty: `https://stats.nodentity.xyz/api/monitor/github/callback` |

The allowlist holds ids, never usernames: a login can be renamed and taken by someone else, an id
cannot. Spaces and empty entries are skipped, and anything that is not all digits (a username,
`+5`, `0x10`) is ignored, so it can never match. Find an id with `gh api users/<login> --jq .id`.
Anyone on the allowlist can now get into the site with GitHub alone, so it is the list of people
who can read and edit.

`.env.example` and `monitor/.env.example` carry the names with empty values. After setting them,
`./scripts/deploy.sh admin` on the home machine, or `./scripts/deploy.sh stats` on the edge.

## the flow

Paths are admin's; stats is the same under `/api/monitor/github/...`.

1. `GET /api/github/start` needs no session. Not configured is
   `403 {"error":"editing is off: github sign-in is not set up"}`. Admin counts starts per ip in
   redis (`adminsite:ghstarts:<sha-256 of the ip>`, 30 per 10 minutes, then
   `429 too many tries, wait a bit`); stats sits behind the monitor's per-ip rate limit and its
   1000-entry state map. It makes:
   - a random 32-byte `state`,
   - a PKCE `code_verifier` (32 random bytes, base64url, 43 characters),
   - a random 32-byte pre-login nonce, sent as the cookie `__Host-admin_pre` (stats:
     `__Host-stats_pre`) `Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Strict`, no `Domain`
     (stats: `Max-Age=300`).

   It keeps `{verifier, sha-256 of the nonce, sha-256 of the password session token or nothing,
   created}` under the sha-256 of the state for 10 minutes (admin: redis
   `adminsite:ghstate:<hash>` with `EX 600`; stats: an in-memory map for 5 minutes, 5 per address and 1000 in all). The password
   session hash is there only when a valid password session made the request. It answers `302` to
   `https://github.com/login/oauth/authorize` with `client_id`, `redirect_uri`, `state`,
   `code_challenge` (base64url sha-256 of the verifier), `code_challenge_method=S256`, an empty
   `scope` and `allow_signup=false`.
2. GitHub sends the browser back to `GET /api/github/callback?code&state`. That request comes from
   github.com, another site, so the browser does not send the `SameSite=Strict` cookies on it. The
   callback reads and sets no cookies: it answers a tiny `200` page (`Cache-Control: no-store`,
   `Referrer-Policy: no-referrer`, no script) whose `<meta http-equiv="refresh">` and plain link go to
   `/api/github/finish?code&state`, both percent-encoded and html-escaped. That next navigation
   starts on our own page, so it is same-site and carries the session and pre-login cookies.
3. `GET /api/github/finish?code&state` takes the state entry and deletes it in the same step (redis
   `GETDEL`, the map's `remove`), so a state works once, even a failed try. Every answer clears the
   pre-login cookie. In order:
   - a missing or expired state, or no pre-login cookie: `400 sign-in expired, try again`
   - the pre-login cookie's sha-256 is not the one kept with the state (constant-time compare):
     `400 sign-in was for another session, try again`. So a state only finishes in the browser
     that started it.
   - the state was made with a password session and that same password session is not on this
     request (gone, or another one): the same `400`
   - a missing or malformed verifier is refused before GitHub is asked

   Then it posts the form `client_id, client_secret, code, redirect_uri, code_verifier` to
   `https://github.com/login/oauth/access_token` (`Accept: application/json`), reads
   `https://api.github.com/user` with that token (`User-Agent` set), and drops the token: it is
   never stored. An id off the allowlist goes to `/?github=denied` with no session. An allowed one
   gets a GitHub session: 32 random bytes, kept as its sha-256 with
   `{id, login, avatar_url, the password session's hash or nothing}` for 8 hours, and the cookie
   `__Host-admin_gh` `Path=/; Max-Age=28800; HttpOnly; Secure; SameSite=Strict`, with no `Domain`.
   Stats keeps it 30 days from the last use in `stats-github.json` on its data volume, signed with an
   hmac keyed from the client secret, with `__Host-stats_gh` `Path=/; Max-Age=2592000; HttpOnly;
   Secure; SameSite=Lax` (`metrics.md`). Every stats session is standalone. Then `302 /`. A state made without a password session gives a
   standalone session even if a password session shows up by the time it finishes.
4. `POST /api/github/logout` ends the GitHub session and clears its cookie. The password logout
   (`POST /api/logout`, `POST /api/monitor/logout`) ends both, and is what the header's `log out`
   (`sign out` on stats) calls, so it also ends a standalone session.

`/?github=denied` opens a small dialog: on the login screen (no session) `that github account can't
get in`, in the app (a password user's header step) `that github account can't edit`. Both close
with `ok`, the `×` (`aria-label="close"`, no tooltip) or Escape, and are bottom sheets on phones.

## the guard

| request | no session | env login or account `view` | account `edit` | password + bound github | standalone github |
|---|---|---|---|---|---|
| read (admin data routes, stats `/api/monitor/*` data, stats `/`) | admin `403 log in needed`, stats `401 sign in first` (stats `/` is the login page) | ok | ok | ok | ok |
| write (admin cap, stats `require_editor`) | admin `403 log in needed`, stats `401 sign in first` | `403 sign in with github to edit` | ok, no github step | ok | ok |
| manage accounts (admin `/api/accounts*`, the **manager** gate) | `403 log in needed` | `403 only the owner can manage users` | `403 only the owner can manage users` | ok | ok |
| `GET /api/me`, `/api/monitor/me` | admin: `user` null, `editing` `off`/`unconfigured`; stats: `401` | `editing: "off"`, `level: "view"` | `editing: "on"`, `level: "edit"`, `github: null` | `editing: "on"`, `standalone: false`, admin `manager: true` | `editing: "on"`, `standalone: true`, admin `user: null`, `manager: true` |

The account level is the one for that site (`admin_level` on admin, `stats_level` on stats) and is
read from the row on every admin call (stats rechecks within 30 s). With GitHub not configured, an
edit account still writes; only GitHub sign-in and managing accounts are off.

A GitHub session only counts while its id is still on the allowlist as it is now:

- standalone, id taken off the list: reads and writes both stop at once, answered as no session
  (`403 log in needed` on admin, `401 sign in first` on stats)
- bound, id taken off the list: the password session still reads, writes are
  `403 that github account can't edit`
- a bound session without its password session (logged out, another login) counts for nothing
- github not configured: no GitHub session counts at all, standalone or bound. Password reads
  still work, writes are `403 editing is off: github sign-in is not set up` for a password user

Admin: reads call `reader(&app, &headers)` (in `main.rs`, through `signed_in`), writes call
`github::editor(&app, &headers)` at the top of every handler that changes something (a counted
GitHub session, or an account session whose row has `admin_level = 'edit'`), and the account routes
call `github::manager(&app, &headers)` (a counted GitHub session only). Stats: reads sit behind the
middleware `github_gate::require_reader`, writes behind `github_gate::require_editor` (a counted
GitHub session, or an account session with `stats_level` edit), added with
`.route_layer(axum::middleware::from_fn_with_state(app.github.clone(), ...))`. Both first recheck an
account session with admin when it is due. Stats has no editing routes yet; tests mount a dummy
`POST` behind `require_editor` to prove it, for GitHub and for an edit account.

`GET /api/me` (admin) and `GET /api/monitor/me` (stats, behind the read gate) answer
`{"github": {"login", "avatar_url", "id"} | null, "editing": "on" | "off" | "unconfigured", "standalone": bool}`,
admin with `"user"` too. The admin header shows a `read-only` badge and a `sign in with github to edit`
button for a password session without GitHub (disabled, with the tooltip `github sign-in is not set
up`, when unconfigured), the avatar and `@login` with a bound session, and for a standalone session
the avatar, `@login` and the log out button only. The login screens show the password form, an
`or`, and `sign in with github`; unconfigured, that button is disabled with the tooltip
`github sign-in is not set up` on admin, and with a fixed muted line under it on stats (the line's
space is always reserved, so nothing moves). The stats server writes `data-github="on"` into the
login page when configured. An edit account without GitHub shows a `can edit` badge instead. The
stats header is tighter: no badge, `edit with github` for the button (disabled the same way), the
avatar alone with `@login` in the page's hint, and nothing for an edit account without GitHub. The
admin web disables the cap field, save and reset unless editing is on, and draws the `accounts`
tab only when `manager`; the server is the real gate.

## managing accounts

The account routes (`/api/accounts`, `/api/accounts/{id}/levels`, `/api/accounts/{id}/password`,
`/api/accounts/{id}/remove`, `shared-accounts.md`) need a counted GitHub session: standalone, or bound to
the password session it was started from. Nothing else passes, not even an account with `edit` on
both sites. `created_by`, `revoked_by` and the audit `actor` are `gh:<login>` (or the bound
account's name). "Yourself" only exists for a bound session: you can't remove the account your
GitHub session is bound to, and a reset of it gives you a fresh password session with your GitHub
session moved along. The last-admin rule is gone: the owner can always add an account back.

## audit (admin)

- `github.signin`: `actor` is the admin name when bound, `gh:<login>` when standalone, with
  `github`, `github_id`, `mode` (`bound` or `standalone`) and `admin` (the name, or null)
- `github.denied`: `actor` is the admin name when bound, empty when standalone, with `github`,
  `github_id` and `mode`
- `logout` from a standalone session: `actor` `gh:<login>`, with `github` and `github_id`
- a cap change: `actor: "gh:<login>"`, `github`, `github_id` and `admin` (the password admin's name
  when bound, null when standalone)
- the account lines (`account.*`): `actor` is the bound account when bound, `gh:<login>` when
  standalone, plus `github`, `github_id` and `admin`
- a cap change by an edit account: `actor` is the account, `github` and `github_id` null

Older lines still say `github.login`; both show as a github sign-in. Stats has no audit file: it
logs `stats github sign-in as <login> (<id>)` and the refusals.

## fails closed

- No default credentials anywhere: an unset or empty `ADMIN_LOGIN_USER`/`ADMIN_LOGIN_PASSWORD`
  closes admin's shared login. Stats has no password sign-in at all. Both log it at start, and the
  deploy scripts warn.
- Any of the GitHub client id, secret or allowlist empty: no GitHub sign-in and no GitHub session
  counts, nobody can manage accounts, every write is `403` except from an account with `edit`, and
  password reads work as before.
- Admin keeps states, start counts and GitHub sessions in redis; a redis error on any check is a
  `503`, never a pass. Stats keeps them in memory, so a restart signs everyone out.
- Any change of password session (log out, a new login) ends a bound GitHub session; a standalone
  one is not tied to any password session.

## merging before the env is set

Merging this and deploying before the env vars are set is safe: the login screens show the github
button disabled, admin is read-only for password users, and nobody gets in with GitHub. Once the
three `*_GITHUB_*` vars are set, Billy can sign in with GitHub alone. Sessions made before this
change (bound to a password session) keep working as bound sessions until they expire.

## tests

`cargo test` in `admin/api`, and `cargo test --bin api github_gate` and `cargo test --bin api monitor`
in `api`. They point the token and api urls at a mock GitHub (axum on `127.0.0.1:0`) and check:

- standalone sign-in with an allowlisted GitHub id gets a session that reads and writes, with no
  password session; stats runs the whole route chain (`start`, `callback`, `finish`, the data
  routes, `me`, logout) through the router
- an id off the list gets no session and goes to `/?github=denied`, from the login screen and as a
  header step
- no session: reads are `403` (admin) / `401` (stats), writes too
- a password session alone reads but cannot write; password plus a bound GitHub session writes;
  a bound session without its password session reads and writes nothing
- states are one-time, expire, and are bound to the pre-login cookie (missing or another
  browser's is refused, and the state is spent); a state made with a password session refuses to
  finish under another password session or none
- the verifier reaches the token endpoint and its S256 matches the challenge; a missing or short
  verifier is refused before GitHub is asked
- the cookie flags of `__Host-*_gh` and `__Host-*_pre`
- not configured fails closed, standalone sessions included
- admin with a broken store answers `503` for reads, writes, start and finish
- taking an id off the allowlist cuts a standalone session off for reads and writes at once
- admin starts are limited per ip, and an old bound session in redis still reads as bound
