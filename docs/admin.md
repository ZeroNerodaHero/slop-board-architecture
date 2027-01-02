# admin site

`https://admin.nodentity.xyz`: user and group search for site admins. Its own service, apart from the
main site: `admin/api` (a small Rust server) and `admin/web` (Vite + React, served by its own caddy),
in their own compose project `admin` on the data node. It reads, and writes one thing: a user's group cap.

## who gets in (for now)

While the site is being built it has one shared login, a username and a password from the node's
`.env`: `ADMIN_LOGIN_USER` and `ADMIN_LOGIN_PASSWORD`. There is no default: unset or empty, the
shared login is closed (no one gets in with it) and the api logs so at start. The per-admin accounts
below still work. OAuth with the main site's accounts comes later and replaces it.

There are two ways in, both on the login screen: the password form, and `sign in with github`
for an allowlisted GitHub account. What a password session may do depends on its account's admin
level (`shared-accounts.md`): `view` reads, `edit` also changes the group cap with no GitHub step, `none`
can't log in. The env login is always `view`. Managing accounts needs a GitHub session, straight
from the login screen (no password needed) or bound to a password session from the header. See
`github-edit.md`.

- `POST /api/login {username, password}`: both are compared as sha-256 digests in constant time,
  and both are always compared. a wrong pair is `401 wrong username or password`.
- failed logins are counted per ip in redis (`adminsite:fails:<ip>`, 10 min). after 10 fails that
  ip gets `429 too many tries, wait a bit` until the window ends, the right pair included.
- a slow database does not hold up the shared login. a login that waits more than 5 s for its turn is
  `503 database is busy`.
- a right pair sets `admin_session` (HttpOnly, Secure, SameSite=Strict, Max-Age 12 h). redis keeps
  `adminsite:session:<sha256 of the token>` for 12 h, holding a mark of the current username and
  password, so changing either in `.env` and redeploying closes every open session.
- `POST /api/logout` deletes the session and clears the cookie.
- `POST /api/logout` also ends the GitHub session (bound or standalone) and clears `__Host-admin_gh`.
- `GET /api/me` is `{"user": "<name>" | null, "github": {"login", "avatar_url", "id"} | null, "editing": "on" | "off" | "unconfigured", "standalone": bool, "account": {"username", "admin", "stats"} | null, "level": "none" | "view" | "edit", "manager": bool}`.
  `level` is the effective level on admin (a counted GitHub session or an edit account is `edit`),
  `editing` is `on` for either, and `manager` is true only for a counted GitHub session.
  Logged out it still answers, with `user` and `github` null, so the login screen knows whether the
  github button is live.

Every data call (`/api/users`, `/api/groups`, ...) checks server-side for a password session or a
standalone GitHub session whose id is still allowlisted; without one it is `403 log in needed`.
There is no signup.

## accounts (shared with stats)

Next to the env login, people have their own accounts, in `admin_accounts`: username, an argon2id hash (the main api's
params: m=19456 KiB, t=2, p=1), a `generation`, an `admin_level` and a `stats_level`
(`none`/`view`/`edit`), who made it, last login, removed at and by, and a `user_id` left empty
for a later sign-in through the main site. Rows are never deleted. The same account signs in to
stats.nodentity.xyz, which asks admin over the tunnel. The whole design, routes, levels, password
changes, sessions, limits and deploy order: `shared-accounts.md`.

- the `accounts` page (`/accounts`, a tab drawn only for the GitHub owner; the server gates every
  route with `403 only the owner can manage users`) lists them with the env login on top as a
  fixed `shared` row. Each row has an admin and a stats level control, password set, last login,
  `reset password` and `remove`. `add user` opens a modal (name, password, both levels); a level
  change, a reset and a remove each go through a confirm modal. An empty password makes a 32-byte
  random one (base64url, 43 characters), shown once in a modal with a copy button; a typed one
  (12 to 256 characters) is never sent back. Errors and notices open a modal, never inline text.
- every account user has `change password` (the lock button in the header): current, new, again.
- `POST /api/login` tries the env pair first, then the account. a missing or removed account still
  runs one argon2 check against a dummy hash. fails count per ip and per username
  (`adminsite:fails:u:<sha256 of the name>`), 10 in 10 min each. `admin_level none` is
  `403 no access to this site` after the password checked out.
- an account session keeps `acct:<id>:<generation>` in redis and is checked against the row, its
  level included, on every call. reset, change and remove all change the generation, so that
  account's open sessions on admin and stats end on their next call. a reset or change of your own
  password sets you a fresh cookie.
- there is no last-admin rule any more: the GitHub owner manages accounts and can always add one.
- break glass, on the node: `./scripts/deploy.sh admin add <name> [<admin level> <stats level>]`
  runs `admin-api add` in the container (default `view view`) and prints the new password once.

admin_rw may `SELECT (id, revoked_at, generation, admin_level, stats_level)`,
`INSERT (id, username, password_hash, created_by, admin_level, stats_level)` and
`UPDATE (password_hash, password_set_at, generation, revoked_at, revoked_by, last_login_at, admin_level, stats_level)`
on `admin_accounts`, never `DELETE`. admin_ro reads its columns. `scripts/admin.sh` grants them.

The first version's gate password plus main-site handoff (`ADMIN_GATE_PASSWORD`, `ADMIN_NAMES`) is
gone from the admin service. `GET /api/admin-site/enter` is still in the main api, unused, so the
api did not need a roll; it goes when the main api next changes for OAuth.

## what it reads

`GET /api/users?q=&page=` (name, uuid or oauth email) and `GET /api/groups?q=&page=` (slug, title,
badge, tag or owner name), 25 a page, exact name first, newest next. Rows carry `avatar` / `icon`
(the epoch the picture changed, or null); the page loads them from the main site's
`/api/users/<name>/avatar?v=` and `/api/groups/<name>/icon?v=` (the admin CSP allows
`img-src https://nodentity.xyz`; `blob:` is for a news picture that is still going up). A user with no picture gets the same generated face the main site
draws (`admin/web/src/generated-face.ts` and `avatar-data.ts`, copied from `frontend/`); a group with no
icon gets its badge on its color. The user page shows a face in the header and group icons on each group row.

`GET /api/users/<uuid>` is one user in depth: name, bio, about, status, joined, last
seen (newest `logins.last_seen`), renamed, the avatar version, linked oauth accounts
(provider, display name, email), primary group, every group with owner flag, primary flag, joined
date and group roles, group bans and live timeouts, counts (chat lines, dms sent and received, followers,
following, groups), and the newest 20 admin log lines about them.

Who they follow and who follows them is not read, only the two counts; friends and requests are
left out on purpose.

`GET /api/groups/<slug>` is one group in depth, view only: title, badge and color, tag, made,
public and adult flags, tab title, icon version, owners, up to 200 members (owners first, with
primary flag, joined date and group roles), channels (text and voice), roles with member counts,
up to 100 emotes (`:name:`, drawn from the main site's `/api/emotes/<id>`), and counts: members,
joined this week, bans, live timeouts. Message stats come from the chat streams in redis
(`chat:<group>/<channel>`, the newest 500 lines a channel, gone 7 days after the last one; every
line is in `chat_lines`, which these stats do not read): per channel lines kept and last line, and for the group lines in the last
24 h and 7 d, distinct senders in 7 d, and the last line. Only stream ids (times) and `uid` are
used; text is dropped and never sent. `messages_capped` says a channel hit 500, so counts are a
floor. Clicking anywhere on a groups row opens it.

The admin api reads as `admin_ro`, a postgres role with `default_transaction_read_only`, a 5 s
statement timeout, and `SELECT` on only these columns:

| table | columns |
| --- | --- |
| users | id, name, created_at, bio, about, status, renamed_at, avatar_at, groups_cap |
| groups | name, title, tag, badge, color, created_at, public, adult_content, icon_at, tab_title |
| memberships | user_id, group_name, owner, joined_at, is_primary |
| oauth_identities | user_id, provider, email, display_name, created_at |
| logins | user_id, last_seen |
| bans | group_name, user_id, by_id, reason, banned_at |
| timeouts | group_name, user_id, until, reason |
| chat_lines | user_id |
| channels | server, name, kind, created_at, position |
| group_emotes | id, group_name, name, created_by, created_at |
| dms | from_id, to_id |
| follows | follower_id, followed_id, followed_at |
| roles | id, group_name, name, color |
| role_members | user_id, role_id |
| board_threads | id, board_id, slug, subject, bump_limit, auto_archive, bumped_at, reply_count, bump_count, image_count, view_count, last_public_id, thumb_image_id, sticky, sunk, sunk_at, locked_at, archived_at, archive_reason, created_at |
| board_posts | id, public_id, thread_id, is_op, as_account, image_id, audio_id, reply_to, created_at |
| board_post_files | id, kind, mime, name, bytes, sha256, s3_key, video_id, poster, width, height, pages, duration_ms, created_at, posted_at, claim_expires_at, post_id |
| board_bans | id, reason, expires_at, lifted_at, actor, created_at |

No password hashes, login tokens, oauth tokens, chat, dm or board post text. No board column
ties a post, file or ban to a login, a poster hash, a net hash or an ip.

`admin_ro` also reads all of `group_ip_bans`, `ip_allow`, `ip_block_log` and
`account_nets` for the stats mod tab. Of the hashes it shows only the first 8 characters.

`admin_ro` also reads all of `boards`, `board_post_images`, `board_post_removals` and
`site_news`. nothing reads the board tables yet.

## what it writes

Only `users.groups_cap`, the most groups one login may own (1 to 100,
null means the site default `GROUPS_PER_OWNER`, 2 unless set). The main api reads
`COALESCE(groups_cap, GROUPS_PER_OWNER)` when making a group, naming an owner, handing a group on, and
for `groups_per_owner` in `/api/groups/explore`.

- `PUT /api/users/<uuid>/groups-cap {"cap": 5}` sets it, `{"cap": null}` puts it back to the default.
  The user page has a number, save and reset, each asking to confirm first.
- writes go through `admin_rw`, which holds only `SELECT (id)` and `UPDATE (groups_cap)` on
  `users`. Nothing else: group memberships are still read-only, with no add, remove or roles routes.

### the stats mod section

For the stats page's `mod` tab admin also writes the whitelist and lifts group ip bans, through
`admin_rw`'s grants (`SELECT`, `INSERT`, `UPDATE` on `ip_allow` and its sequence;
`SELECT (id, group_name, user_id, lifted_at)` and `UPDATE (lifted_at, lifted_by)` on
`group_ip_bans`). The routes are `/api/shared/mod/*` (`admin/api/src/ipmod.rs`), called only by
stats with a shared account's bearer token; the account's stats level decides (`view` reads,
`edit` writes). Each write appends an audit line before it commits (`mod.allow.add`,
`mod.allow.remove`, `mod.ip_ban.lift`), counts against 30 writes a minute per account, and then
publishes `mod:allow` on redis so the api reloads its whitelist at once (its 60 s reload covers a
lost message). There is no mod page on the admin site itself. Details: `ip-bans-and-vpn.md`,
"the stats mod tab"; the shared token: `shared-accounts.md`, "mod (stats)".

Deploy order: the api first, then `./scripts/deploy.sh admin` on the home machine (grants and the
new routes), then `./scripts/deploy.sh --images <tag> stats` on the edge.

### the admin log

`/var/lib/admin-audit/actions.jsonl` in the `admin_admin-audit` docker volume. Each cap change appends
`{"action": "groups_cap.set", "actor", "ip", "target_id", "target_name", "from", "to"}`; the user page
shows the newest 20 lines about the user, the older `group.add` / `group.remove` lines included.
The stats mod tab's writes append `mod.allow.add`, `mod.allow.remove` and `mod.ip_ban.lift` with
`site: "stats"`.

## boards

Four entries of the side bar, drawn at the edit level only (`TABS` in `Shell.tsx`), each with its own
address: `boards` (`/boards`: `new board`, edit, order, archive, threads and posts), `news` (`/news`: write,
publish, edit, delete; below), `bans` (`/bans`: ban, lift) and `uploads` (`/uploads`: every file posted to the
boards, newest first, with a link to its post, and `take down` behind a confirm that names the post).
Without the edit level these addresses show the overview. A board and its threads keep `boards` marked.

The browser's back and forward to one of the four show the rows it had loaded at once (`KeptLists` in
`board-kit.tsx`), so the browser finds its scroll place, and load them again behind. The side bar starts
at the first page.

`uploads` is a grid (`Uploads.tsx`): a square preview from the picture's small copy (`?thumb=320`, the
picture itself when there is none), under it the age and the size. Two icons lie on the preview: go to, and take
down. Go to, and a press on the preview, open `/boards/<slug>/<thread>#<number>`: the thread's posts load
on until that post is there, scroll to it and mark it (`useLanding` in `BoardPosts.tsx`). Where nothing
hovers, a line above the age names the board and number. A card taken down stays where it is, and the
site's `RemovedTile` with the words `taken down` covers its preview. The thread's posts show the same tile
for a picture listed in `removedImages`.

The size of a picture is `chat_images.bytes`, written when the picture is stored. Rows without it (older
ones, and those a version without the column wrote) are asked from storage by `chat_images::weigh` when
`GET /api/admin/board-uploads` lists them: one byte each, four at a time, and the answer is kept. The list waits 400 ms
for them at most and leaves out what is not known yet.

`take down` is `POST /api/admin/board-uploads/<id>/take-down` on the main api. It is soft: it adds
the upload to `media_removed` (and a board video's clip and poster with it), purges its paths from
the edge cache, and keeps the row and the stored file. A removed upload answers 410 `removed` on
`/api/chat-images`, `/api/chat-audio`, `/api/board-files` and `/api/chat-videos`, and its row says
`taken down`. Asking again is a 204 that changes nothing. On the site a tile with the word `removed`
stands where the picture or the video was, in the same size, and pages that are open change to it by
themselves (`board_picture_removed`, in `docs/boards-backend-design.md`).

A board's page (`BoardThreads.tsx`) has the table of threads on the left and one panel on the right. At
`/boards/<slug>` the panel is the settings, at `/boards/<slug>/<thread>` it is that thread's posts
(`ThreadPanel` in `BoardPosts.tsx`), drawn over the settings, which stay mounted with what is not saved.
The first thread is one step in the browser's history and the next ones replace it (`openThread` and
`leaveThread` in `nav.ts`). Under 1024 px the posts take the full width instead. A table narrower than
720 px leaves out the `no.` and `imgs` columns and draws every state as an icon. An icon alone goes
through `IconAction`, which gives it its word as a tooltip and `aria-label`.

Safari shows its own tooltip over an element that cuts its text with dots. Under a `Tooltip`, put the
cut text in an inner element with `pointer-events-none` (`Cut` in `ui.tsx`), so only ours shows.

The news editor has the markdown box on the left and a live preview on the right, under the box on a
phone. The preview is `NewsCard` in `news-text.tsx`: the row the news window shows on a phone, its body drawn by the
same `NewsBody`, in the site's default dark colors. The posts of a thread are drawn by `PostText.tsx` with the site's
`textBound` and `markedPieces`, so a page of heavy posts does not freeze: draw every long text of a
visitor through it. `admin/web/src/site/` holds exact copies of the files both need from
`frontend/src/`, imported as `@/...` like there; only `ExternalLink.tsx`, `SiteLink.tsx` and `cn.ts`
are admin's own. After a change to one of the copied files run
`node frontend/scripts/news-to-admin.mjs`; `frontend/tests/news-markdown.test.ts` fails until then.

Under both stands `images` (`NewsImages.tsx`): the pictures of the news as tiles in the arrangement of the site, with a `+`
at the end. They come by the `+`, by dropping files anywhere on the window or by pasting, 10 at most, and go up at
once, three at a time. A tile is dragged by its handle, or moved with space and the arrow keys. `save` is off while one goes up or
has failed; a failed one says why and is tried again or removed. Leaving the window without saving leaves its new
pictures to the clean-up of the main api. The arrangement is `galleryBoxes` (`gallery-boxes.ts`) and the preview draws the same
`NewsGallery` as the site, both copied like `news-text.tsx`.

The news window is `pinned` (`Modal` in `ui.tsx`): the title and the bottom row stay, the middle scrolls. `publish`, the error
and the buttons share the bottom row, so an error takes no room of its own.

The browser calls `/api/boards-admin/<tail>` on admin-api, which forwards to
`${API_URL}/api/admin/<tail>` with `Authorization: Bearer ${OPS_TOKEN}` and `x-admin-actor`
(`admin/api/src/boards.rs`). The main api lets that bearer in when it equals its own `OPS_TOKEN`
(`api/src/debug.rs` `is_admin`). Writes go to the admin log as `boards.<method>` before they are sent.
A body may have 64 KB. Only `POST /api/boards-admin/news-images` takes more: the raw bytes of one picture, 10 MB, from
an editor (`add_picture`). Its line in the log has the size and the type, never the picture. `GET
/api/boards-admin/news-images/<id>` shows an editor a picture that is not public yet, and the browser keeps it for 10 minutes.

Wiring, in the `.env` that `./scripts/deploy.sh admin` reads:

- `OPS_TOKEN`: the same value as the main api's `OPS_TOKEN`, 16+ characters. Empty or short, all four
  say `boards are not wired`.
- `API_URL`: default `http://api:4000`, the `api` container on `nodentity_default`. Point it at the
  api admin-api can reach if that container is not on the node.

At start admin-api logs one `boards:` line, and `./scripts/deploy.sh admin` prints it:
`boards: wired to <url>`; `boards: off, ...` (`API_URL` empty, `OPS_TOKEN` empty or shorter than
16 characters); `boards: <url> refused OPS_TOKEN` (the two tokens differ, or the api was not
recreated after a change); `boards: <url> answered <status>` (an older api, or `API_URL` names the
wrong service); `boards: <url> did not answer` (`API_URL` is wrong or not on admin-api's networks,
asked again every 5 s for a minute in case the api is still starting). After changing `OPS_TOKEN` recreate both the
api and admin-api.

## look

Orange accent on paper and dark (`--primary-color` `255 140 58` dark, `160 62 0` paper, 4.5:1 or
better on every background), an orange favicon and `theme-color`. Always block shape (`data-shape="block"` in
`index.html`, square radius tokens), with no shape button. The main site is unchanged.

## where it runs

```
browser ─ Cloudflare (admin A record, proxied) ─ edge caddy :443 admin.nodentity.xyz
        ─ wg ─ home 10.66.7.2:4600 admin-web (caddy) ─ admin-api :4700 ─ database, redis (nodentity_default)
```

- `frontend/Caddyfile.edge`: the `https://admin.nodentity.xyz` site, `reverse_proxy {$ADMIN_UPSTREAM:10.66.7.2:4600}`.
  fleet leaves the dial alone: 4600 is no fleet service's port.
- `admin/docker-compose.yml`: `admin-web` publishes only on `ADMIN_BIND` (the node's tunnel address,
  never `0.0.0.0`); `admin-api` has no port and joins `nodentity_default` for `database` and `redis`.
- nothing is opened on the home router or the node's lan.
- `/api/health` asks Postgres (`SELECT 1`, 1.5 s at most): 200 `ok`, or 503 `database not answering`. Docker's
  health checks and the wait in `scripts/admin.sh` read it. Once the containers
  are started, that wait (60 tries) rides out a database pause of about two minutes or more; a database that
  is down before that stops the deploy at once. Docker does not restart or stop an unhealthy container.
- Each query waits up to 5 s for a database connection, then the request answers 503 `database is busy`. At startup
  `admin-api` still waits up to 30 s for Postgres before it exits and docker starts it again.

## deploy

On the node, from the repo:

```
./scripts/deploy.sh admin          # make ADMIN_DB_PASSWORD, ADMIN_RW_DB_PASSWORD if missing, warn when the login, github vars or OPS_TOKEN are empty, both roles, build, up, health, the boards: line
./scripts/deploy.sh admin status
./scripts/deploy.sh admin logs 200
```

Change the login: set `ADMIN_LOGIN_USER` and `ADMIN_LOGIN_PASSWORD` in the node's `.env`, then
`./scripts/deploy.sh admin`. open sessions close. A `.env` that still has the old `test` lines from
before keeps them: replace them with a real pair.

Turn editing on: set `ADMIN_GITHUB_CLIENT_ID`, `ADMIN_GITHUB_CLIENT_SECRET` and
`ADMIN_GITHUB_ALLOWED_IDS` (an allowlisted GitHub id may sign in) in the node's `.env`, then
`./scripts/deploy.sh admin`. Until then admin is read-only (`github-edit.md`).

The edge needs only its caddy reloaded after a pull that changes `frontend/Caddyfile.edge`.

The api must have made its tables (`api/migrations/0001-baseline.sql`) before `./scripts/deploy.sh admin`
runs, since the grants name their columns (`shared-accounts.md`, "deploy order").
