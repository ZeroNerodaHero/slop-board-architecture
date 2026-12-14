# github sign-in for editing

admin.nodentity.xyz and stats.nodentity.xyz each keep their password login, and it only reads.
Every change needs a second sign-in, with GitHub, from an account on an allowlist of numeric
GitHub ids. Code: `admin/api/src/github.rs` (admin) and `api/src/github_gate.rs` (stats). They are
two small copies of the same thing, since `admin/api` builds with `./api` as its only context and
cannot share a crate with the main api.

## two oauth apps

A GitHub OAuth app has one callback URL, so each site has its own app, made under Billy's GitHub
account (Settings, Developer settings, OAuth Apps, New OAuth App):

| site | homepage | authorization callback URL | where its env lives |
|---|---|---|---|
| admin | `https://admin.nodentity.xyz` | `https://admin.nodentity.xyz/api/github/callback` | eve, `~/STREAM/slop-stream-architecture/.env`, passed by `admin/docker-compose.yml` |
| stats | `https://stats.nodentity.xyz` | `https://stats.nodentity.xyz/api/monitor/github/callback` | the edge, `~/slop-stream-architecture/.env` (or `monitor/.env` on a box of its own), passed by `monitor/docker-compose.yml` |

No scope is asked for: the public profile (`id`, `login`, `avatar_url`) is enough. Device flow and
signups stay off.

## env

| variable | what it is |
|---|---|
| `ADMIN_GITHUB_CLIENT_ID` | the admin app's client id |
| `ADMIN_GITHUB_CLIENT_SECRET` | the admin app's client secret. never in the repo |
| `ADMIN_GITHUB_ALLOWED_IDS` | numeric GitHub user ids that may edit, comma separated. Billy's is `19499098` |
| `ADMIN_GITHUB_CALLBACK_URL` | empty: `https://admin.nodentity.xyz/api/github/callback` |
| `STATS_GITHUB_CLIENT_ID` | the stats app's client id |
| `STATS_GITHUB_CLIENT_SECRET` | the stats app's client secret. never in the repo |
| `STATS_GITHUB_ALLOWED_IDS` | as above. Billy's is `19499098` |
| `STATS_GITHUB_CALLBACK_URL` | empty: `https://stats.nodentity.xyz/api/monitor/github/callback` |

The allowlist holds ids, never usernames: a login can be renamed and taken by someone else, an id
cannot. Spaces and empty entries are skipped, and anything that is not all digits (a username,
`+5`, `0x10`) is ignored, so it can never match. Find an id with `gh api users/<login> --jq .id`.

`.env.example` and `monitor/.env.example` carry the names with empty values. After setting them,
`./scripts/deploy.sh admin` on eve, or `./scripts/deploy.sh stats` on the edge.

## the flow

Paths are admin's; stats is the same under `/api/monitor/github/...`.

1. `GET /api/github/start` needs the password session (admin: `403 log in needed`, stats:
   `401 sign in first`). Not configured is `403 {"error":"editing is off: github sign-in is not set up"}`.
   It makes a random 32-byte `state` and a PKCE `code_verifier` (32 random bytes, base64url, 43
   characters), keeps `{verifier, sha-256 of the password session token, created}` on the server
   under the sha-256 of the state for 10 minutes (admin: redis `adminsite:ghstate:<hash>` with
   `EX 600`; stats: an in-memory map, 1000 at most), and answers `302` to
   `https://github.com/login/oauth/authorize` with `client_id`, `redirect_uri`, `state`,
   `code_challenge` (base64url sha-256 of the verifier), `code_challenge_method=S256`, an empty
   `scope` and `allow_signup=false`.
2. GitHub sends the browser back to `GET /api/github/callback?code&state`. That request comes from
   github.com, another site, so the browser does not send the `SameSite=Strict` cookies on it. The
   callback reads and sets no cookies: it answers a tiny `200` page (`Cache-Control: no-store`,
   `Referrer-Policy: no-referrer`, no script) whose `<meta http-equiv="refresh">` and plain link go to
   `/api/github/finish?code&state`, both percent-encoded and html-escaped. That next navigation
   starts on our own page, so it is same-site and carries the session cookie.
3. `GET /api/github/finish?code&state` needs the password session. It takes the state entry and
   deletes it in the same step (redis `GETDEL`), so a state works once, even a failed try. A missing
   or expired one is `400 sign-in expired, try again`; one made by another password session is `400`
   too (the hashes are compared in constant time); a missing or malformed verifier is refused before
   GitHub is asked. Then it posts the form `client_id, client_secret, code, redirect_uri,
   code_verifier` to `https://github.com/login/oauth/access_token` (`Accept: application/json`),
   reads `https://api.github.com/user` with that token (`User-Agent` set), and drops the token: it
   is never stored. An id off the allowlist goes to `/?github=denied` with no session, and is logged
   (admin: also an audit line `github.denied`). An allowed one gets an edit session: 32 random bytes,
   kept as its sha-256 with `{id, login, avatar_url, the password session's hash}` for 8 hours, and
   the cookie `__Host-admin_gh` (stats: `__Host-stats_gh`) `Path=/; Max-Age=28800; HttpOnly; Secure;
   SameSite=Strict`, with no `Domain`, so it is only ever sent to that one host. Then `302 /`.
4. `POST /api/github/logout` ends the edit session and clears its cookie. The password logout ends
   both.

## the guard

Admin: `github::editor(&app, &headers)` at the top of every handler that changes something.
Stats: the middleware `github_gate::require_editor`, added to a router with
`.route_layer(axum::middleware::from_fn_with_state(app.github.clone(), crate::github_gate::require_editor))`,
like `monitor_gate::require`. Both want, in this order:

- a valid password session (admin: `403 log in needed`, stats: `401 sign in first`)
- the feature configured: client id, secret and a non-empty allowlist, else `403 editing is off: github sign-in is not set up`
- a GitHub edit session bound to that same password session, else `403 sign in with github to edit`
- its id still on the allowlist as it is now, else `403 that github account can't edit`, so taking an
  id off the list and redeploying stops it at once

Guarded on admin: `PUT /api/users/{id}/groups-cap`, `POST /api/admins`,
`POST /api/admins/{id}/password` and `POST /api/admins/{id}/revoke`, which are every route that
writes. The audit line of a cap change has `actor: "gh:<login>"`, `github`, `github_id` and the
`admin` name; the admin account lines keep the admin as `actor` and add the same GitHub fields.
Stats has no editing routes yet; a test mounts a dummy `POST` behind `require_editor` to prove it.

`GET /api/me` (admin) and `GET /api/monitor/me` (stats, behind the password gate) answer
`{"github": {"login", "avatar_url", "id"} | null, "editing": "on" | "off" | "unconfigured"}`, admin
with `"user"` too. The headers show a `read-only` badge and a `sign in with github to edit` button
(disabled, with the tooltip `github sign-in is not set up`, when unconfigured), or the avatar and
`@login` when editing is on. The admin web disables the cap field, save and reset, and the admin
account buttons unless editing is on; the server is the real gate. `?github=denied` opens a small
dialog, `that github account can't edit`.

## fails closed

- No default credentials anywhere: an unset or empty `ADMIN_LOGIN_USER`/`ADMIN_LOGIN_PASSWORD`
  closes admin's shared login, an unset or empty `STATS_USER`/`STATS_PASSWORD` closes the stats
  sign-in. Both log it at start, and the deploy scripts warn.
- Any of the GitHub client id, secret or allowlist empty: editing is off, every write is `403`, and
  reads work as before.
- Admin keeps the states and edit sessions in redis; a redis error on the check is a `503`, never a
  pass. Stats keeps them in memory, so a restart signs everyone out of both.
- Resetting your own admin password gives a fresh password session; the edit session moves to it in
  the same answer. Any other change of password session (log out, a new login) ends editing.

## merging before the env is set

Merging this and deploying before the env vars are set is safe but changes what works: admin is
read-only (no cap or admin account changes) until the three `ADMIN_GITHUB_*` vars are set on eve,
and the shared password login of both sites is closed until `ADMIN_LOGIN_USER`/`ADMIN_LOGIN_PASSWORD`
(eve) and `STATS_USER`/`STATS_PASSWORD` (the edge) hold real values. A `.env` that still has the old
`test` lines keeps them, so replace those with real values too.

## tests

`cargo test` in `admin/api` and `cargo test --bin api github_gate monitor` in `api`. They point the
token and api urls at a mock GitHub (axum on `127.0.0.1:0`) and check: the verifier reaches the
token endpoint and its S256 matches the challenge, a missing or short verifier is refused before
GitHub is asked, states are one-time, bound to the password session and expire, an id off the
list gets no session, the cookie's flags, the allowlist parsing, a broken store fails closed (admin),
and a guarded route answers `403` without GitHub, `403` off the list, and reaches the handler for
`19499098`.
