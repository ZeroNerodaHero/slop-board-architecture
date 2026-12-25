# build spec

Source of truth for product decisions is `overview.md`. If they conflict, follow the human file. This file is the implementable version of that plan, and it describes what is in the repo now. The chat has its own document, `chat.md`.

## goal

Run one program set on one machine. A person opens `https://<that-machine-ip>` and reads or posts on an anonymous boards forum. Accounts are optional (see "accounts").

This is a lab. It is reachable by anyone who can hit the IP. That is accepted.

## non-goals

Do not build these.

- email, password reset, 2fa (accounts are a name and a password, optional: see "accounts")
- mobile apps

## what the user sees

| page | url |
|---|---|
| home | `/` |
| news | `/news`, a post `/news/:slug` |
| boards | `/board`, a board `/board/:board`, its archive `/board/:board/archive`, a thread `/board/:board/:slug` |
| groups | `/groups`, a group or a channel `/groups/:server/:channel?` |
| profile | `/profile/:name` |
| about me | `/about-me/:name` — that person's published page of blocks and nothing else, read only for everyone, the owner too (`#about-page`): no sidebar, no editor, never the draft. a slim row at the top, `profile` back to `/profile/<name>` (`#about-page-profile`) at the left and the name (`#about-page-name`) at the right. no published page, an unknown or a bad name: `nothing here yet` (`#about-page-empty`); a failed ask: `could not load this page` and `try again` (`#about-page-failed`, `#about-page-retry`) |
| people | `/people` |
| join | `/join/:code` |
| link | `/link` |
| log in, sign up | `/login`, `/signup`, and `/oauth` for a provider's return |
| admin | `/admin`, for a login in `ADMIN_NAMES`. see `debugging.md` |
| fleet | `/fleet` |

Every page has who you are, in the bottom left corner (`#user-panel`): your picture (`#you`) with the presence square in its corner (`#my-presence`, drawn by `PresenceSquare` as every presence square on the site is, `status.md`), a name box (`#username`) with `sign up` and `log in` (`#signup-link`, `#login-link`) under it, or your account name (`#me`, under it `#you-badge`, the badge of your primary group). on a phone, how you are, `#my-status`, is on the line under either name. the row's icon buttons: a phone's bell (`#drawer-notifications`), the settings gear (`#settings`), and for a login `log out` (`#logout`). The gear opens the user modal (`#user-modal`, `#user-modal-close`). A rail of tabs (`#user-tabs`, `#tab-<tab>`): `profile`, `groups`, `security`, `notifications`, `appearance`, `chat`, `voice`, `sidebar`, `advanced`; the gear opens on `appearance`. on a phone `advanced` is not drawn.

- **profile** — the picture (`#profile-avatar-open`, `#profile-avatar-status`), the username (a guest's nick, `#profile-name`), and the status (`#profile-bio`, one line, 200 characters with `#profile-bio-count`, `#profile-bio-status`; `bio` on the wire: the word `status` is the presence choice's, `status.md`). two small links, `profile` (`#profile-your-page`, `/profile/<you>`) and `about me` (`#profile-about-me`, `/about-me/<you>`). the links' editor is on your own `/profile/<you>` (`#socials-editor`, `socials.md`). And the presence choice (`status.md`): `#presence-online`, `#presence-dnd`, `#presence-invisible` (appear offline), saved through `PUT /api/users/:name/presence`, `#presence-note`.

  **the crop dialog** (`#crop`, `CropDialog.tsx`, `infra/picture.ts`): a picture picked opens it before anything goes up. a box of the upload's shape over the picture (`#crop-box`), the zoom slider (`#crop-zoom`), `#crop-reset`, `#crop-use`, `#crop-status`, `#crop-cancel`, and `pick another image` (`#crop-pick`, its hidden picker `#crop-file`).
- **groups** — the list (`#group-list`, a row `#group-<name>` each, `#group-primary-<name>`, `#group-leave-<name>`), `#group-status` (`groups.md`).
- **security** — change password (`#sec-old`, `#sec-new`, `#sec-change`, `#sec-status`; on a phone one row, `#sec-password`, opens a bottom sheet, `#sec-password-sheet`, that asks one field at a time and ends on a done page), `log out` (`#sec-logout`) and `log out everywhere` (`#sec-logout-all`). There is no email, so no reset.
- **appearance** — this browser's. "theme": `dark` (the default), `light`, `paper`, `midnight`, `latte`, `frappe` (shown as frappé), `macchiato`, `mocha`, `yotsuba`, `stawbury` and `custom` (`#theme-<name>`). Custom: a background, an accent and a text colour (`#color-background`, `#color-accent`, `#color-text`, `#color-text-auto`), `#theme-reset` is back to dark. kept under `settings.theme`, the derived variables under `settings.themeVars`. "size": `#text-size-<n>`, 80, 90, 100 (the default), 110 and 125 percent of the browser's root font size (`settings.textSize`).
- **chat** — this browser's. "the lines": `#chat-style-log`, `#chat-style-bubbles`, `#chat-style-blocks` (`settings.chatStyle`). "people": `#people-popup` or `#people-page` (`settings.profilePopup`). "links": `#links-ask` or `#links-open` (`settings.linkWarning`; `#leave-site` in `chat.md`, `ExternalLink.tsx`, `.cursor/rules/external-links.mdc`).
- **sidebar** — this browser's (`follows.md`). "where it sits": `#panel-side-left`, `#panel-side-right` (`settings.panelSide`). "its lists": `#sidebar-lists`, a row `#sidebar-list-<list>` each, `#sidebar-list-<list>-drag` and `#sidebar-list-<list>-on` (`settings.sidebarLists`); the last switch on is disabled.
- **advanced** — this browser's. the messages inspector (`status.md`), a checkbox (`#inspector`) and `#inspector-open-settings`, which opens the floating panel (`#inspector-panel`: `#inspector-filter`, `#inspector-pause`, `#inspector-clear`, `#inspector-copy`, `#inspector-count`, `#inspector-frames`, `#inspector-close`, `#inspector-resize-se`).

Name rules: lowercase `a-z 0-9 _ -`, 1 to 32 chars. The page lowercases input; the api trims and lowercases too, then rejects what is left if it does not match (400). A new name (sign up, rename, finishing an oauth sign-up) also cannot be `anon` or `anonymous` (400 `that name is kept for anonymous posts`), so an account can never read like an anonymous post. Existing accounts with those names still log in.

## processes

One machine. The services in `docker-compose.yml`; `certs` and `pages` run once and exit. Every long-running one logs to json-file capped at 3 × 10 MB (the `x-logging` anchor), so a box left alone does not fill its disk with caddy's access log.

```mermaid
flowchart TB
  certs -.->|cert volume| frontend
  pages -.->|pages volume| frontend
  browser[browser] -->|https :443| frontend
  frontend -->|/api| api
  api --> database
  api --> redis
  api --> s3
  frontend -->|/chat/server/channel| chat
  chat --> redis
  frontend -->|/events| events
  api -.->|XADD status| redis
  redis -.->|the events stream, tailed| events
  events -.->|who is this cookie, the choice| database
```

| container | job |
|---|---|
| pages | built from `frontend/`: node builds the React app (Vite); the final image only copies `dist/` into the `pages-data` volume (`publish-pages.sh`: the build is copied to a temp dir on the volume, the hashed assets renamed in next to the old ones, `index.html` renamed over the old one last — a rename is atomic, so a browser gets the whole old page or the whole new one — then the files the new build no longer has are removed) and exits. Re-running it is how the pages redeploy, without touching caddy |
| frontend | `caddy:2-alpine`, no custom build. serves the `pages-data` volume as a single-page app (`try_files … /index.html`). `/api/*` → `api:4000` (`/api/metrics` → `agent:4300`), `/chat/*` and `/rt` → `chat:4100`, `/events` → `events:4100`, `/voice` → `voice:7881`. https :443 with the volume cert. :80 redirects to https. The Caddyfile is a bind mount; `deploy.sh` reloads caddy in place when it changes |
| api | Rust (axum) in `api/`. bios, pictures, boards |
| chat | the `api` binary run as `api chat` (same image, no extra build) on `:4100`. one websocket per browser at `/chat/<server>/<channel>` (a group's channel, `groups.md`), lines in a redis stream per room (last 500) and every one in the database for good (kept lines, `chat.md`), the database to confirm that the speaker has joined, and to find the line a reply answers when redis no longer has it (replies, `chat.md`); a line's reactions are rows there too, read with the lines, and a change reaches the room through its `chatr:<room>` stream (reactions, `chat.md`). moves with `./scripts/deploy.sh api`. the whole design is in `chat.md`. its healthcheck asks `GET /health` for a `200`; `nofile` is raised to 65536 for the sockets |
| events | the `api` binary run as `api events` (same image, no extra build) on `:4100`, a container of its own: the gateway, `/events`. one socket per browser, open on every page, which marks its name here (`seen:<name>`), says which names it watches, and is pushed `me`, `presence` and `renamed` from the `events` redis stream the api writes (one task tails it and fans each fact out to the sockets that watch the name; the word is derived here from the key, the set and the column, never carried). answers `GET /online` inside the network. reads redis and the database, nothing else; keeps no state that matters: on a restart browsers reconnect in 3s and the tail replays the last 10s. moves with `./scripts/deploy.sh api`. `status.md`. its healthcheck asks `GET /health` for a `200`; `nofile` is raised to 65536 for the sockets |
| database | postgres. `users(id, name, bio, about_draft, about_published, avatar_at, socials, status, password_hash, created_at, updated_at, …)`, `logins(token_hash, name, user_id, created_at, last_seen, expires_at)`. no host port; peek with `docker compose exec database psql -U nodentity` |
| redis | `seen:<name>` = the sockets open as the name (a sorted set of socket ids scored by their last refresh, 90s). `events` = the stream of facts about names (`status`, `seen`; last 1000), tailed by the gateway; `redis-cli XRANGE events - +` reads it by hand. `status.md`. no host port; peek with `docker compose exec redis redis-cli` |
| s3 | `chrislusf/seaweedfs`, pinned (`weed mini`). an s3 bucket on this machine so the test does not pay aws. no host port; the login is `nodentity` / `nodentity-s3` (the literals in the compose file and in `api/src/s3.rs`). `S3_ENDPOINT=off` (the default, and an empty value) makes the api use it at `http://s3:8333`, path-style. the container creates `S3_BUCKET` (`nodentity`); the api creates it too if a head says it is missing, and waits until it answers. a url in `S3_ENDPOINT` sends the api at that bucket instead (`S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION`; that bucket is not created here) and the container still runs. profile pictures are `avatars/<id>.jpg`, keyed by the row's uuid (`ids.md`) |
| voice | Rust (webrtc-rs) in `voice/`, under the compose profile `voice`. the voice sfu for group voice channels and dm calls. media on udp 7883. Opus + VP8 |
| certs | `alpine/openssl`. writes a self-signed cert for `PUBLIC_IP` into a volume (EC P-256, 825 days, SAN = ip + 127.0.0.1 + localhost, serverAuth), exits. reused while the SAN still matches |

The api never builds pages of its own. `voice` never serves pages.

What each store holds:

- **database** — `users`: `name`, `bio` (the status: one line, 200 characters), `about_draft` and `about_published` (the block page, jsonb, `about.md`), `avatar_at`, `updated_at`, plus `password_hash` and `created_at` once the name has an account; `logins`: the hashed login tokens (see "accounts"). `avatar_at` is when the profile picture was saved (the `?v=` of its url); the picture itself is in the bucket. `socials` is one jsonb document, where else to find them (`socials.md`): `{ layout, size, links: [{ kind, url, label? }] }`, replaced whole like the status, checked at the door so the row never holds a link that is not http(s); the empty document by default. Survives a restart.
- **s3** — the bucket named by `S3_BUCKET` (default `nodentity`) on the seaweedfs container, while `S3_ENDPOINT` is `off`. profile pictures are `avatars/<id>.jpg` and about files `about/<id>/<file id>.<ext>` (the row's uuid, `ids.md`). survives a restart (the `s3-data` volume). a url in `S3_ENDPOINT` means the api is not using this container.

## browser https rule

`getUserMedia` only runs in a secure context. `http://<ip>` redirects to https. Serve the site on https with a self-signed cert. The browser warning is expected. After the user proceeds, the mic works.

## deploy

`./scripts/deploy.sh` on the machine. It picks `PUBLIC_IP`, writes `.env`, builds the pages and the Rust images (`api`, `voice`) one at a time, runs Docker Compose, and waits for `/api/health`. From another device on the same network, or from the public internet if the ports are open, browse to the machine IP.

```text
https://<PUBLIC_IP>/
```

`PUBLIC_IP` is the address browsers and WebRTC should use. LAN test: the LAN IP. VPS test: the public IP. Cloud VMs with a private NIC and a mapped public IP: the public one.

Ports that must be reachable:

| port | proto | use |
|---|---|---|
| 80 | tcp | redirect to https |
| 443 | tcp | pages, `/api`, `/chat`, `/events`, `/voice` |
| 7883 | udp | voice media |

The database volume keeps bios and accounts. The s3 volume keeps the bucket. Redis does not use a volume, so a restart of that container clears "who is here" (the `seen:` sets; the gateway puts them back from its open sockets within 30s), the `events` stream, every room's chat history and the login/signup/error-report counters. The cert is a named volume written by `certs`; nothing in the repo.

## config

`.env` holds the values that change per machine: `PUBLIC_IP` and `CARGO_BUILD_JOBS` (`deploy.sh` writes both and keeps every other line), `ENV_NAME` (what the box calls itself in `/api/health` and every stored error; empty, and `deploy.sh` writes the machine's hostname in once, never touching a set value; still empty by hand = `unnamed`), `ADMIN_NAMES` (accounts that may read `/api/errors` and open `/admin`; each needs an account on that box or the api drops it at boot with an error line), `OPS_TOKEN` (a machine's bearer token for `/api/errors`; 16 characters at least, shorter is ignored with a warn line), `GROUPS_PER_OWNER` (how many groups one login may own; empty = 2, under 1 is ignored with a warn line; `groups.md`), and the bucket: `S3_ENDPOINT` (`off` = the seaweedfs container; a url = that bucket), `S3_BUCKET` (default `nodentity`), `S3_REGION` (default `us-east-1`), `S3_ACCESS_KEY`, `S3_SECRET_KEY` (both required once `S3_ENDPOINT` is a url; ignored while it is `off`), `S3_PATH_STYLE` (empty = path-style, except `*.amazonaws.com`). The database password is `POSTGRES_PASSWORD` in `.env`: `deploy.sh` makes a random one on the first run (docs/fleet.md, "database password"). Redis and the container bucket's passwords are the literals in `docker-compose.yml` (no redis password / seaweedfs `nodentity` / `nodentity-s3`).

The api container receives:

```text
DATABASE_URL=postgres://nodentity:<POSTGRES_PASSWORD>@database:5432/nodentity
DEBUG_DATABASE_URL=postgres://nodentity:<POSTGRES_PASSWORD>@database:5432/debug
REDIS_URL=redis://redis:6379/0
PORT=4000
ENV_NAME=<hostname>      ADMIN_NAMES=            OPS_TOKEN=          (from .env, see debugging.md)
S3_ENDPOINT=off          S3_BUCKET=nodentity     S3_REGION=us-east-1
S3_ACCESS_KEY=           S3_SECRET_KEY=          S3_PATH_STYLE=
```

`BUILD` is a build arg, not `.env`: `deploy.sh`, `ship.sh` and the action set it to the commit the images are named after — the last one that touched what they are built from, the pathspecs in `image-paths` (`api/ voice/ frontend/` minus the Caddyfile, `Cargo.*`, `.dockerignore`, the workflow), 7 characters, `-dirty` when those have edits or new files — and the `pages`, `api` and `voice` images bake it in (`ENV BUILD`, vite `define` `__BUILD__`); it goes on the `compose build` command line as well as in the environment, so a `sudo docker` fallback cannot lose it. A hand-run `docker compose build` gets `dev`; `BUILD=$(git rev-parse --short HEAD) docker compose up -d --build` is the by-hand equivalent (HEAD is close enough by hand). `/api/health` and every error report carry it, and from the scripts and the action it is the image tag. Because the image carries it, a commit that touches an image path is a new image for every service, cache or not; one that touches none is not: see "deploy script".

The release is `v<n>`, a git tag. The action numbers every run that pushed the images — one more than the highest `v<n>` so far — tags the images `nodentity-<x>:v<n>` beside `:<commit>` (and labels them `org.opencontainers.image.version`), and, once all are there, the commit. It is baked into no image (an image that did not change between two releases is the same image under two tags) but recorded on the box: `deploy.sh` works out the highest `v<n>` reaching HEAD (`v<n>+<commit>` when the images are newer than that tag — the action still running, `--build` of unpushed work, a laptop's ship; the one named with `--images v<n>` wins) and, once `/api/health` has answered 200, runs `api release <version> <commit>`: one row in `deploys` (`api/migrations/0001-baseline.sql`, `api/src/release.rs`). `/api/health` says the newest row under `version` and `deployed_at`; the monitor logs a change as `release v12 → v13`. In the database rather than `.env` so a release that moved only the pages is reported without the api container being recreated for it, and a restart does not lose it. `null` on a box no run has ended well on yet.

Hostnames on the compose network are the service names: `frontend`, `api`, `chat`, `events`, `database`, `redis`, `s3`, `voice`, `agent` (`certs` and `pages` exit before anyone could call them).

## api

JSON. The browser calls these on the frontend origin. The frontend container forwards `/api` to `http://api:4000`.

"the bio's gate" below: the login whose name it is; 401 `not logged in` for nobody, 403 `that is not your name` for another login.

| method | path | behavior |
|---|---|---|
| PUT | `/api/users/:name` | body `{ "bio" }`: the status, one line about them (cleaned like a chat line, no control or invisible characters, runs of whitespace become one space, empty clears it; 400 `status: 200 characters at most` past that). the bio's gate. → `{ name, bio }` |
| GET | `/api/users/:name` | `{ name, bio, avatar, verified, oauth_verified, presence, socials, followers, following, follows_you, joined_at, badge, has_page }`. empty `bio` (the status) if they never saved one. `avatar` = when the picture was saved (unix seconds) or null. `socials` = where else to find them (`socials.md`), `{ layout, size, links }`, the empty document (`row`, `medium`, no links) for none. `presence` = `offline` `online` `dnd`: a socket open as the name and the choice; else offline (`status.md`). `followers` = how many follow the name; `following` = the asking login does, `follows_you` = the name follows the asking login, both false for nobody (`follows.md`). `joined_at` = the account's `created_at`. `badge` = `{ name, badge, color, icon? }`, the one group badge the person card shows under the name: the account's primary group, else the first it joined; null for no group (`groups.md`). `has_page` = their published about page has something on it; the lists of people carry it too (`follows.md`, the profile popup). a name with no account (never signed up, or only a bare row a follow left) is 404 `no such user`, here and on `GET /api/users/:name/about-blocks`; the profile page, the about page and the popup then show `no such user` with `go home` (`NoSuchUser.tsx`), and the share card is the site's. the person card reads this when it shows |
| PUT | `/api/users/:name/presence` | body `{ "status" }`, one of `online` `dnd` `invisible`, else 400 `bad status. one of online, dnd, invisible`. puts a `status` fact on the `events` stream so every socket of the name is told. → `{ status, presence }` |
| PUT | `/api/users/:name/avatar` | body: the picture bytes themselves. a jpeg, 256 kb at most (400 `not a jpeg`, 413 `picture too big. 256 kb at most`), cut to its middle square and redrawn at 96×96; or an animation, kept moving at 96×96. the bio's gate. stored as a webp in the bucket at `avatars/<id>.jpg` (the row's uuid) and the row keeps `avatar_at`. 500 `could not save the picture` when the bucket does not take it; the old version is left in place. → `{ name, avatar }` |
| GET | `/api/users/:name/avatar?v=` | the picture from the bucket, `Cache-Control: public, max-age=86400`. 404 `no picture`. 500 `could not load the picture` when the bucket does not answer. `v` is the `avatar` number above: a new upload is a new url, so the old one may be cached |
| DELETE | `/api/users/:name/avatar` | 204. the bio's gate. the bucket object is removed first; 500 `could not remove the picture` when that fails, and the row is left as it was |
| PUT | `/api/users/:name/about-file?type=image` | `type` is `image`, `video` or `sound`. the bytes themselves. the bio's gate. sniffed, not trusted from the content-type: a picture is png, jpeg, gif or webp, 2 mb; a clip is mp4 or webm, 12 mb; a sound is mp3 or m4a, 8 mb. 60 files at most. the object is `about/<row uuid>/<id>.<ext>`. → `{ id, type, src }` |
| GET | `/api/users/:name/about-file/:id` | the bytes, `nosniff`, immutable (an id's bytes do not change). 404 `no such file` |
| PUT | `/api/users/:name/socials` | body `{ layout?, size?, links: [{ kind, url, label? }] }`: where else to find them (`socials.md`), replaced whole. `layout` one of `row` `grid` (left out: `row`), `size` one of `small` `medium` `large` (left out: `medium`); each `kind` one of `tiktok youtube twitch kick discord instagram x threads bluesky facebook snapchat reddit github spotify soundcloud patreon telegram steam web`; each `url` absolute `http` or `https` with a host and no credentials, 500 characters at most, kept as the parser writes it; `label` cleaned like a chat line, one line, 40 characters at most, '' or left out for none. 20 links at most; `[]` clears. refused, not trimmed: 400 `bad url. http or https, 500 characters at most`, `bad kind`, `bad layout. one of row, grid`, `bad size. one of small, medium, large`, `too many links. 20 at most`, `bad json body` for a body of another shape; a 32 kb body limit. the bio's gate. → `{ name, socials }` as kept |
| GET | `/api/health` | `{ ok, env, build, up_secs, postgres, redis, debug_db, errors_dropped, s3, s3_bucket, s3_endpoint }`. 200 when postgres and redis answer, else 503 with the same body. the probes run concurrently; `debug_db` is capped at 1s and the bucket `HEAD` at 1.25s. `s3` is true when the bucket answers 2xx; it is not part of `ok`. `s3_endpoint` is `http://s3:8333` while `S3_ENDPOINT` is `off`, otherwise the url. `errors_dropped` = reports the rate limit refused in the current 10-min window. see `debugging.md` |
| POST | `/api/errors` | a page reporting its own failure: raw body ≤ 16 KB (413 above), `{ kind, message, stack?, page?, phase?, build?, ua?, extra? }` (text/plain, sendBeacon). `kind` is one of `crash` `error` `rejection` `soft` `api`. 204 always, also over the limit (60 per ip, then 2000 total, per 10 min; the ip is checked first, so one ip cannot spend the total) and with the debug database or redis down (logged, not stored); 400 only when the body is not that json or `kind` is not in the list. control characters are stripped from every field, `extra` over 2 KB is clipped. every accepted one is a `warn` line in the api log and a row in the debug database |
| GET | `/api/errors?limit=&since=&kind=&page=` | the stored reports, newest first, `limit` ≤ 500 (100), `since` rfc3339 (`Z` or url-encoded; a bare `+` is a space). for a login in `ADMIN_NAMES` or `Authorization: Bearer <OPS_TOKEN>`; 401 otherwise, 404 when neither is configured, 503 `no debug database` when the api has no `DEBUG_DATABASE_URL`, 500 `database error` when it has one and the database does not answer |
| POST | `/api/signup` | `{ name, password }` → 201 `{ name }` + the login cookie. 400 bad name or `password: 8 to 128 characters, with at least one number and one symbol`, 409 `name taken`, 429 after 20 signups from one ip in an hour. a `users` row with no hash (a name someone used without an account) is claimed by the first signup, bio and all |
| POST | `/api/login` | `{ name, password }` → 200 `{ name }` + the cookie. 401 `wrong name or password` for both cases, same timing (it hides which of the two was wrong, not that the name exists: `verified` is public). 429 `too many tries. wait 15 minutes` after 10 tries on a name from one ip, or 100 tries from one ip, in 15 minutes; counted before the check, so a parallel burst is counted too; a right one clears the name's count |
| POST | `/api/logout` | 204, deletes that login, clears the cookie. 403 `not from this site` when the browser's `Sec-Fetch-Site` is not `same-origin`/`none` (no header passes) |
| POST | `/api/logout-all` | 204, deletes every login of the account. 401 without one |
| GET | `/api/me` | `{ id, name, renamed_at, has_password, oauth_verified, held }`, every field `null` (`held` `[]`) for nobody. `has_password` false: an account made with a provider and no password yet. `oauth_verified`: a provider is linked (the verified mark, `accounts.md`). `held`: this account's old names still held for it. never an error |
| POST | `/api/users/:name/follow`, `/unfollow` | 204, also when already / not. 401 nobody, 400 `that is you`, 403 past 500 follows, 429 past 120 changes an hour. a free name gets a bare row. see `follows.md` |
| GET | `/api/following` | the login's follows with each one's `presence`. 401 nobody |
| GET | `/api/search?q=` | names holding the letters, the exact first, 20 at most, with `following` for the login. works for nobody. `/groups` asks it 200ms after the last letter and lists the people above the group squares |
| GET | `/api/search/all?q=` | `{ boards, threads, replies, groups, people }`, each `{ items, more }`, 5 items at most. works for nobody. see `site-search.md` |
| GET | `/api/me/threads?opened=` | `{ posted, opened }`: the 20 threads this login posted in last, and which of the asked `board/slug` places (20 at most, comma between) are still there. signed out `posted` is empty. `private, no-store`. see `site-search.md` |
| POST | `/api/chat-images` | a chat picture, png, jpeg, gif or webp, 10 mb at most as sent (4 mb for an animation), kept at its full size and stored as a webp of 1 mb at most (quality 82, softer until it fits, down to 40). 201 `{ id }`. 401 `log in to send a picture`, 400 `not a picture`, 413 `picture too big. 10 mb at most`, `picture too big. 1 mb at most once it is a webp`, 429 `slow down` past 30 in ten minutes, 503 `too many pictures right now, try again` when the line for encoding is full (`api-source-chat-groups.md`, `encoding.rs`). see `chat.md` |
| GET | `/api/chat-images/:id` | the bytes, `image/webp` or `image/jpeg`, cached a day. 404 `no such picture` |
| GET | `/api/people` | everyone with a row, online first, 100 at most. works for nobody |
| GET | `/api/dms` | the login's direct message threads, the newest line first: the other side as `/api/following` has people, `last` (the line), `unread` (their lines past what the login has read). 100 at most. 401 nobody. see `dms.md` |
| GET | `/api/dm/:name[?before=]` | `{ name, friends, lines }`: one page (50) of the thread with `name`, oldest first; the newest page, or the one before line `before`. a short page is the start. `friends`: a line may be sent now. 401 nobody, 400 `that is you`, 403 for a name with no account |
| GET | `/api/dm/:name/after?id=` | the page (50) right after line `id`, oldest first, same shape and refusals |
| POST | `/api/dm/:name` | `{ text }` → 201 `{ id, from, to, text, at }`, the line as kept; a `dm` fact follows and the gateway pushes the same line to every socket of both names. 401 nobody, 400 `nothing to say` / `too long` (500 chars, cleaned the chat's way) / `that is you`, 403 `not friends…` unless both follows are there, 429 `slow down` past 60 a minute |
| PUT | `/api/dm/:name/read` | `{ id }` → 204: the login has seen the thread up to that line (never backwards). a `dm_read` fact reaches the login's other sockets. the api's own lines read the thread for their writer, unless the page said the thread was not on screen (`viewing: false`; the line a call leaves and `shield/off` from settings never do); so are the inbox's `dm` rows from that friend (`notifications.md`) |
| GET | `/api/notifications` | `{ settings, items }`: the login's inbox, newest first, the last 30; and which kinds are kept (`follow`, `dm`, `chat`, `mention`). 401 nobody. see `notifications.md` |
| PUT | `/api/notifications/read` | `{ id }` → 204: everything up to that row is seen. a `notify_read` fact reaches the login's other sockets when anything was still unread |
| PUT | `/api/notifications/settings` | `{ follow, dm, chat, mention }` → 200 the same as kept: which kinds go in from now on, replaced whole, a key left out is on. 401 nobody |
| POST | `/api/name` | `{ name, password }` → 200 `{ id, name, renamed_at }`: the account's name changes and every login of it stays (`ids.md`). once in 30 days (back onto a name held for this account: any time, and `renamed_at` stays), with the password (an account with no password leaves it out); another account's or a held name is 409 `name taken`. the old name is held 30 days |
| POST | `/api/password` | `{ old, new }` → 204, every other login of the account is out. an account with no password (made with a provider) sets its first one with `old` left out. 400 when `new` breaks the new-password rule (8 to 128, a number and a symbol), 401 without a login, 403 `wrong password`, 429 on the login counter (a wrong `old` is a try at that name from that ip) |
| GET | `/api/oauth/providers` | `{ providers: ["google", "discord"] }`: the ones whose env vars are set, in `oauth.rs` `PROVIDERS` order (`accounts.md`). public |
| GET | `/api/oauth/{provider}/start` | 303 to the provider, with a fresh `state` and PKCE challenge; sets the `oauth_state` cookie (HttpOnly, `/api/oauth`, 10 min). `?link=1`: attach to the logged-in account (logged out: back to `/oauth?error=`). a provider that is off: 303 `/oauth?error=` |
| GET | `/api/oauth/{provider}/callback` | the provider's redirect. `state` must equal the cookie and be in redis (used once). then 303 to `/oauth?done=<p>` with the login cookie (a linked identity), `/oauth?linked=<p>` (a link), `/oauth?pick=<p>` with the `oauth_signup` cookie (nobody's yet), or `/oauth?error=<words>` |
| GET | `/api/oauth/signup` | the pending newcomer: `{ provider, suggested }`. 404 without one. never the email |
| POST | `/api/oauth/signup` | `{ name }` → 201 `{ id, name }` + the login cookie: the account, no password, the provider linked. the signup rules: 400 bad name, 409 `name taken` (or the provider account got linked meanwhile), 429 past 20 signups per ip per hour, 404 with no pending newcomer |
| GET | `/api/names/{name}` | `{ free }` for the sign-up name step, asked ~300 ms after typing stops. free = a valid name, no account (password or provider), not held. search tier (60 / min), `private, no-store` |
| GET | `/api/oauth/identities` | `{ has_password, oauth_verified, identities: [{ provider, linked_at }] }` for the login. `oauth_verified`: anything linked (the verified mark, `accounts.md`). 401 for nobody |
| POST | `/api/oauth/{provider}/unlink` | 204. 401 for nobody, 404 not linked, 409 when it is the last way in (no password, nothing else linked) |
| GET | `/api/groups` | `[{ name, badge, color, about, made_by, members, mine }]`, oldest first. `mine` is for the login cookie (false for nobody). see `groups.md`. a chat line's `groups` are badges, `{ name, badge, color, icon?, about?, members?, banner? }` (the last three for the badge's hover card, `#group-badge-card`; see `groups.md`) |
| POST | `/api/groups` | `{ name, badge, color, about?, public? }` → 201 with the group as the list shows it; the maker is in it. the body's `name` is the title; the answer's `name` is that title plus `-` and four digits (`title`, `tag`), so the same title can be made again. `public` defaults true. 401 nobody, 400 bad name / `badge: 1 to 12 characters` / `color: #rrggbb`, 403 `you own 2 groups already…` (at `GROUPS_PER_OWNER`, 2 unless `.env` says otherwise) or past 8 joined, 409 `name taken` (eight draws of the digits all taken) |
| POST | `/api/groups/:group/join` | 204, also when already in it. 401 nobody, 404 `no such group`, 403 for `you are banned` and past 8 groups |
| POST | `/api/groups/:group/leave` | 204, also when not in it. 401 nobody. 403 `name another owner first` when this login is the only owner and someone else is still in it. the last person out deletes the group |
| DELETE | `/api/groups/:group` | 204 for an owner, the one who made it, or an admin (`ADMIN_NAMES`); its members are out with it. 401 nobody, 403 `not your group`, 404 |
| GET | `/api/groups/:group` | the room: picture, banner, powers, roles. `?roster=<n>` cuts the roster to its first page, with `roster_next`. members, bans, kick, roles and owners are the rest of `groups.md` |
| GET | `/api/groups/:group/members` | the roster: bare, the whole array; `?limit=&after=&q=` one page, `{ members, next }`, `next` null at the end, 400 `bad cursor`. the room's list loads the next page as its end scrolls near (`#group-members-more`, `#manage-members-more`). see `groups.md` "pages" |
| GET | `/api/groups/:group/messages` | the last lines of every channel; `?limit=` per channel (100 at most), `?channel=&before=<id>` one channel's older page, `?seen=<tag>` 204 while the lines are still the ones that came with that `x-lines-tag`. see `groups.md` |
| PUT | `/api/groups/:group/channels/:channel/roles` | `{ roles: [id, …] }` → `{ channel, roles }`: who sees the channel, the whole list in one transaction; `[]` is everyone. the channels power (the manage dialog's channels tab, `#channel-seers-<name>-everyone` / `-roles`, a chip per role `#channel-role-<name>-<role id>`). see `groups.md` |
| GET | `/api/groups/:group/channels/:channel/pins` | `{ pins: [line + pinned_by, pinned_at] }`, newest pin first: a group channel's pinned lines, for whoever sees the channel. POST `.../pins/:message` pins one (the channels power; 200 the pin, 50 a channel at most, 400 past), DELETE unpins (204). `pin` / `unpin` facts on `group:<name>`; the room carries the ids as `pins`. group channels only. see `groups.md` |
| GET | `/api/explore` | `{ yours, discover, groups_per_owner }`: every server that this login may see, and how many a login may own (`GROUPS_PER_OWNER`). yours includes a private group they are in, each with `owner` (the pages offer `create` only while fewer than `groups_per_owner` are owned); discover is public ones they are not. see `groups.md` |

Errors are `{ "error" }`; unknown routes 404 `no such route`; bad JSON 400 `bad json body`; a missing or malformed query string 400 `bad query string`. `PUT` bio trims, and refuses past 200 chars.

### accounts

Optional. Without one you are whatever name you type. With one, the name is yours: only your login can save its bio, or talk as it in chat (an anonymous nick equal to a claimed name is refused). chat lines said by a login carry `verified`. See `accounts.md` for the why.

- password: normalised (nfkc), then 8 to 128 characters, the same rule at signup, login and change; a new one (signup, change) also needs a number and a symbol, login does not ask it. argon2id (19 MiB, 2 passes, 1 lane) in `spawn_blocking`, at most 4 at a time. the stored string carries salt and settings; a right password on a hash with other settings is rehashed on today's and swapped in by compare-and-set. the api never logs request bodies.
- login: 32 random bytes, hex, in `login=<token>; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`. the `logins` table keeps `sha256(token)`, `name`, `expires_at` (30 days, fixed), `last_seen` (moved at most once an hour). a new login does not end the old ones (many devices); a name's expired rows are swept when it logs in. `Secure` still sets on `http://localhost` (chrome, firefox), so `npm run dev` works. `SameSite=Lax` is the csrf story: another site's form cannot post with the cookie; `logout`, which needs no cookie, checks `Sec-Fetch-Site` as well.
- which names have an account is public: `verified` on `GET /api/users/:name`, the lists, the `✓`, and chat's refusal of an anonymous nick on a claimed name all say so. the login error hides which of name and password was wrong, nothing more.
- the cookie goes with the `/chat/:server/:channel`, `/rt` and `/events` handshakes too; that is how chat and the gateway know you (from inside the events worker as well: same origin).
- a login can join groups (`groups.md`): each puts a badge next to its name in chat.
- no email, so no reset: `./scripts/deploy.sh passwd <name>` (= `docker compose exec api api passwd <name>`) prints a new random password once and logs every login of that name out. on a name with no account it makes one.
- no new secrets. nothing to rotate.

Prefetch on press (`frontend/src/infra/prefetch.ts`, `.cursor/rules/prefetch.mdc`): a `pointerdown` on a way to a page asks the api for what that page asks first as it mounts, ~100-200ms before the click and the route land, and the page's loader takes that answer once instead of asking again. Links are seen by one capturing listener on the document (the closest `a[href]`, this origin, this tab, the main button or a finger or pen, no ctrl/meta/shift; `data-prefetch="off"` opts a link out); a button that navigates by hand spreads `usePrefetchOnPointerDown(path)`. An answer is kept 5s and taken once; a miss, an expiry, a failure or another login is the page's own ask as before.

## repo shape

```text
docker-compose.yml   certs, pages, frontend, api, chat, events, agent, database, redis, s3, voice
scripts/             the commands you run, from the repo root: deploy.sh, ship.sh, test.sh, seed.sh, manage.sh, …
.env                 PUBLIC_IP, CARGO_BUILD_JOBS, ENV_NAME (written by deploy.sh), ADMIN_NAMES, OPS_TOKEN (.env.example to start by hand)
.deployed            the commit the last deploy.sh run that ended well deployed (gitignored). --pull diffs from it
.dockerignore        keeps target/, frontend, docs, .env and .deployed out of the rust images
Cargo.toml           workspace: voice, api. one Cargo.lock (commit it: the images build with --locked)
voice/               rust voice sfu. ws 7881 internal, media udp 7883. Dockerfile with ARG CARGO_BUILD_JOBS
api/                 rust axum api on 4000. Dockerfile with ARG CARGO_BUILD_JOBS
api/src/chat.rs      `api chat`, the text chat on 4100. see docs/chat.md
api/src/chat_images.rs a picture on a chat line: POST/GET /api/chat-images. see docs/chat.md
api/src/events.rs    `api events`, the gateway on a listener of its own (the `events` container): /events, /online, the seen sets, the events tail. see docs/status.md
api/src/presence.rs  the word and the choice: presence(), PUT /api/users/:name/presence, the facts onto the events stream
api/src/socket.rs    the websocket plumbing chat.rs and events.rs share
api/src/auth.rs      accounts: signup, login, the cookie, the rename (POST /api/name), `api passwd`. see docs/accounts.md, docs/ids.md
api/src/oauth.rs     google, discord, twitch and kick logins (one `PROVIDERS` list): pkce + state, the callback, the pick-a-name signup, link and unlink, the verified mark's sql. see docs/accounts.md
api/src/groups.rs    groups and their badges: /api/groups, the badges a chat socket wears. see docs/groups.md
api/src/group_mod.rs owners, custom roles, kick and ban, the picture and the banner. see docs/groups.md
api/src/follows.rs   follows: /api/users/:name/follow and /unfollow, /api/following, /api/search, /api/people. see docs/follows.md
api/src/dms.rs       direct messages between friends: /api/dms, /api/dm/:name, /api/dm/:name/read, the `dm` and `dm_read` facts. see docs/dms.md
api/src/notify.rs    the inbox: /api/notifications, /read, /settings; the `notify` and `notify_read` facts. see docs/notifications.md
api/src/debug.rs     the pages' error reports: POST/GET /api/errors, the `debug` database. see docs/debugging.md
api/src/release.rs   the release this box runs: `api release <v<n>> <commit>` writes the `deploys` row deploy.sh records after the health check; /api/health reads the newest. see docs/debugging.md
api/src/deploy_log.rs the deploy log: GET /api/deploys (ops), POST /api/client-events (the stale-chunk counter). see docs/metrics.md
api/src/pages_scan.rs the agent's read-only look at the pages volume: assets/ and the .releases/ lists. see docs/metrics.md
docs/                overview, spec, chat, architecture, accounts, groups, ids, debugging. docs/README.md says which is which
frontend/            react app (vite). see "frontend" below. Dockerfile builds it, Caddyfile serves it. publish-pages.sh runs inside the pages image
monitor/             docker-compose.yml for the monitor droplet (uptime kuma). see docs/debugging.md
test/                browser tests, driven by scripts/test.sh. see "tests" below.
manage.py            the screen behind scripts/manage.sh: postgres and redis, read-only. --to <host> for the box
random-media/        the seed script's pictures
```

`certs` writes the cert for `PUBLIC_IP` into the volume before `frontend` starts and keeps it while the SAN still has that ip (so the browser's "proceed" choice survives redeploys). Browsers will still warn. That is fine. `index.html` is served with `Cache-Control: no-cache` and the hashed `/assets/*` as immutable, so a deploy never pairs old js with a new api.

## frontend

Same stack and conventions as Axiom-Frontend, scaled down: Vite 8 + React 19 + TypeScript (strict) + Tailwind 3 with the same token names (`background`, `textPrimary`, `primaryBlue`, `primaryStroke`, `increase`, `decrease`…) fed by css variables, Jotai 2 atoms, React Router 7, TanStack Query, `clsx` + `tailwind-merge`, Geist, oxlint + oxfmt (`printWidth` 169, single quotes, no trailing commas).

The look: hard edges. no box shadow at all (`.cursor/rules/no-box-shadow.mdc`, and `frontend/scripts/no-box-shadow.sh` fails `npm run build` on a `shadow-*` class or a `box-shadow`), a list to pick one option from is the page's own box and list (`shared-components/Select.tsx`, the same in every browser) and never the browser's select (`.cursor/skills/no-native-select`; `frontend/scripts/no-native-select.sh` fails `npm run build` on a `<select>`, an `<option>` or a `<datalist>`). `panelClassName()` in `shared-components/Panel.tsx` is the one place the box look lives. The monitor's page (`api/src/monitor.html`) copies the dark values by hand and stays dark (another box, another origin).

Conventions:

- Session state lives in atoms (`src/infra/atoms/`); sockets, the events worker's port, the inspector's ring and timers are module handles because nothing renders from them.
- `store` is the file-level `getDefaultStore()` in `src/infra/store.ts`.
- Element ids and status strings are stable because the browser tests key on them. everything about who is around says `presence`.

```text
frontend/
  package.json         dev, build (tsc + vite), preview, typecheck, lint (oxlint), format (oxfmt)
  vite.config.mts      port 42069; /api /chat /events /rt /voice proxied to $BACKEND, else https://<PUBLIC_IP> from ../.env
  .env.example         BACKEND=https://<server ip>  (copy to frontend/.env, gitignored)
  Dockerfile           node:24 build → alpine image holding dist/ (the `pages` one-shot)
  publish-pages.sh     publishes dist/ into the pages volume caddy serves: assets renamed in first, index.html renamed over last, stale files removed after
  Caddyfile            /api → api (/api/metrics → agent), /chat/* /rt → chat, /events → events, /voice → voice, spa fallback (try_files … /index.html), cache headers. bind-mounted into caddy
  index.html           the shell
  src/main.tsx         QueryClientProvider + RouterProvider; startEvents() once per page load
  src/router.tsx       / , /news (:slug) , /board , /board/:board (archive, :slug) , /groups , /groups/:server/:channel? , /login , /signup , /oauth , /people , /profile/:name , /join/:code , /link , /admin , * ; /fleet and /about-me/:name outside the shell
  src/app/             home, board, explore, profile, about-me, people, auth, admin, fleet, join, link, CrashPage, NotFoundPage, globals.css
  src/infra/           api.ts, events.ts (presence and the pushes over /rt, the verbs), frames.ts (the frames, the ring; pure), report.ts (the pages' own failures → /api/errors), names.ts, socials.ts (where else to find them: the document, the kinds, the rule a link passes, the hosts a kind is at), store.ts, theme.ts (the palette: presets, the derivation from a background and an accent), atoms/
  src/shared-components/  Button, Panel (the box look), Tooltip, PageFrame, UserPanel (who you are, pinned bottom left) + GeneratedAvatar (a picture made from the name) + Face (the picture, else the letter), UserModal + user-modal/ (the tabs), Notifications (`notifications.md`), Socials + SocialsEditor (the links' editor on your own /profile/<name>), ChatPanel, Avatar, ConfirmDialog, Inspector (the messages, floating)
```

Local work: `cd frontend && npm install && npm run dev`, open `http://localhost:42069`. `localhost` is a secure context, so the mic works over plain http. The dev server proxies `/api`, `/chat`, `/events`, `/rt` and `/voice` to one backend: `BACKEND` (shell env or `frontend/.env`, e.g. `https://<server ip>`), else the docker stack on this machine via `PUBLIC_IP` from the repo `.env`. Proxying keeps everything same-origin for the browser, so no CORS and no credentials are involved. The `pages` image builds the same code with `npm ci && npm run build`, so no node is needed on the server.

Volumes: `database-data`, `s3-data`, `certs-data`, `pages-data`, `caddy-data`, `caddy-config`, `agent-disk`; `down -v` drops all of them.

## deploy script

`scripts/deploy.sh`, run from the repo root. `--help` lists the modes and flags (bold on a terminal, plain when piped). By default nothing is compiled: every mode gets the images from a registry (the one the git remote implies, `ghcr.io/<owner>/`, or `IMAGES` in `.env`/the environment) at the tag of the last commit that touched what they are built from (`image-paths`); `--build` compiles them on the machine instead, `--images TAG` names a different tag:

- `./scripts/deploy.sh [PUBLIC_IP]` — full deploy, described below. First time on a machine, or whenever the ip changes.
- `./scripts/deploy.sh frontend|api|voice|stats …` — partial. Keeps `PUBLIC_IP` from `.env`, rebuilds only the named images, swaps only their containers (`compose up -d --no-deps`), then checks what it swapped — the container is `running` with no restart since the swap and, where it has a healthcheck, `healthy` within 60s — and then waits for `/api/health`; only once that passes does the image prune (`prune`, below) run. A container that is not up fails the run with its last 30 log lines; there is no rollback (the old image lost its tag), the way back is a fix and another deploy. Like a full run it checks free disk and adds the swapfile first (swap is session-only, so the first partial after a reboot would otherwise build without it). `frontend` rebuilds `pages` and re-runs the copy, and the one-shot's exit code is the verdict (a full disk fails the run); then caddy is brought up to `frontend/Caddyfile` (below) and checked like a swapped container. With the Caddyfile unchanged caddy is not restarted, so live websockets survive. `api` is a few seconds of 502 on `/api`; the `api` redeploy also creates the `s3` container when it is missing (the api starts without it, but pictures fail until it is there; an existing one is left alone, `--no-recreate`). An ip argument with services is refused: an ip change is a full deploy.
- `./scripts/deploy.sh --pull [services…]` — `git pull --ff-only` first (needs an upstream; refuses otherwise). With no services named, the files changed since the last deploy pick the services: `api/**` → api, `voice/**` → voice, `Cargo.toml`/`Cargo.lock` and the root `.dockerignore` → api + voice, `frontend/Caddyfile` → caddy brought up to it (below), other `frontend/**` (its `.dockerignore` included) → frontend, `docker-compose.yml` → `compose up -d`. They run in that order — pages and images first, `compose up -d` last — so the plain `up` starts the new images rather than the old ones. Docs, tests, `.env.example` and `scripts/` map to nothing. "Since the last deploy" is `.deployed` (gitignored), written with the commit at the end of every full or partial run that ended well, when it is an ancestor of HEAD; else the pre-pull HEAD. So a `--pull` that died in a build leaves `.deployed` where it was, and the next `--pull` — even with nothing new upstream — says so and redeploys what the failed one did not, instead of "nothing changed". A pull that moves HEAD without touching a service file says which commits it skipped, lands new `.env` keys, and advances `.deployed`. When the pull changed `scripts/deploy.sh`, the running script hands over to the new one (`exec`, same arguments, the pre-pull head passed along) before deciding anything; its last line is `main "$@"; exit $?` on purpose, so bash never reads a rewritten file past that point.
- Caddy and `frontend/Caddyfile`, after every full run, every `frontend` and every Caddyfile change: compose bind-mounts the single file, and such a mount follows the inode, not the path. `git pull` (an editor, `sed -i`) writes a new file and renames it over the old, so the container keeps seeing the file it started with, and `caddy reload` on the in-container path reloads the old config. So the script compares `/etc/caddy/Caddyfile` inside the container with the host's file (`caddy_stale`). Different: the host file is validated in the running caddy (`caddy validate --config -`, on stdin; a rejected file fails the run and caddy keeps the config it has), then `docker compose up -d --force-recreate --no-deps frontend` (open websockets drop, browsers reconnect). Same: `caddy reload --config -` with the host file on stdin, graceful and free when nothing changed. Never `caddy reload` the in-container path by hand; recreate the container, or run `./scripts/deploy.sh frontend`.
- `./scripts/deploy.sh passwd <name>` — `docker compose exec api api passwd <name>`: a new random password for that account, printed once, every login of it out. The only reset there is.
- `api release <version> [commit]` — not a flag: what every full or partial run that ended well runs once the health check passed (`record_release`), in the api container on a hub and in `fleet` on the edge (the edge has no api; `fleet` reaches the main postgres at `CORE_IP`). It applies the waiting migrations first, like an api that starts, so on the edge they land before the node rolls, and the run prints `migrations applied by the release step: <names>`, or `none`. One row in `deploys`, the newest of which `/api/health` says under `version`. The commit is the release tag's (`v12^{commit}`, fetched when missing), not the checkout's HEAD, and the subject is that commit's. A row identical to the newest (same release and commit) is not added again, so a re-run adds nothing. The call is cut off after `RECORD_TIMEOUT` seconds (120). A failed record prints a `RELEASE v12 WAS NOT RECORDED` block with the reason and the command below, and the deploy still ends well: the containers are healthy, only the log missed it. When the reason is a migration, the first new api tries that one again when it starts (`api/migrations/README.md`).
- `./scripts/deploy.sh release v12` — the record alone, on the box that deploys (the edge for nodentity.xyz): the same `record_release`, for a deploy whose row is missing. Exit 1 when it could not record.
- `--prune-deploy`, with any of the first three — first gives the disk back what the builds took, then deploys as asked. `docker builder prune -af` (buildkit's cache: every cargo target dir it ever kept, the usual 10 GB+ on a box that compiled a few times; it is docker's, not this project's, so every project's goes and each comes back on its next build) and `docker image prune -f` (untagged images). It runs before the free-disk check, so the box that failed with "only 2664MB free" passes it on the same command; the check's own error message says to try it. Volumes, containers, tagged images and the swapfile stay (the build needs the swap on a small box). A failed prune is noted, not fatal: the disk check right after it decides. A `--pull --prune-deploy` that finds nothing to redeploy still prunes.
- `./scripts/deploy.sh prune` — the image prune alone; every full and partial deploy also ends with it (`post_deploy_prune`), and every one of them runs it only after the health check passed: a failed check prints "skipping the image prune" and removes nothing. Per app image repository (`$IMAGES` and bare `nodentity-<x>` for pages, api, voice) it keeps every image a running container uses, the one `TAG` names, the newest image older than each of those (a rollback by `--images <tag>` still finds it here) and anything newer; with none of them present, the newest two. Every other tag of that repository goes with `docker rmi <repo>:<tag>` (no `-f`; a refusal is printed and skipped); an image any container uses, stopped too, is never picked. Then `docker image prune -f` for dangling images. `df -h /` before and after. Third-party images (postgres, redis, seaweedfs, caddy, openssl) are never listed and `is_app_repo` refuses their names; no volumes, no `docker system prune`, no build cache. `PRUNE_DRY_RUN=1` prints what it would remove and removes nothing. A prune that fails is a warning, never a failed deploy. The standalone target runs the health check itself and exits non-zero when it fails.
- images (the default, `--images TAG` to pick the tag) — nothing is compiled on this machine. `docker-compose.yml` names every built image `${IMAGES:-}nodentity-<x>:${TAG:-latest}`; `deploy.sh` exports both so compose resolves them to the registry's names, and writes them to `.env` so a `docker compose up -d` by hand later starts the same images. `IMAGES`: the environment, else `.env`, else `ghcr.io/<owner>/` from the git remote (lowercased; a remote not on github needs `IMAGES` set, or `--build`). `TAG`: the flag (a release by number, `--images v12`, since the action tags every image with its `v<n>`; or a commit; or what `ship.sh --to` printed), else the environment, else the last commit that touched what the images are built from (`image-paths`; 7 characters; a shallow checkout is refused with the `git fetch --unshallow` to run, since its boundary commit would pass for that), which is the rule the action and `ship.sh` tag with — so a commit that touched none of them (docs, `deploy.sh`, `docker-compose.yml`, the Caddyfile) runs the images of the one before it, and asks the registry for nothing it never built; `ship.sh` prints its tag, which a box at the same tree works out by itself (`-dirty` ones it cannot: `--images` names them). The `TAG` in `.env` is only the record of the last run, never a default: after a pull it would name the old images. `build_one`, the one function every path gets an image through, uses an image already present under that exact name (sent by `./scripts/ship.sh --to`, or pulled before: a tag is a commit) and otherwise `compose pull`s it; `up -d` gets `--no-build`, so a missing tag fails loudly instead of quietly starting an hour of compiling. The failure text tells `manifest unknown` (the action has not pushed that commit yet) from `denied` (a private package) and lists the `nodentity-<x>` images that are present. On a machine that is not amd64 (an arm laptop) the pull asks for the amd64 variant and docker runs it under emulation, with a note; `--build` makes native ones. The disk floor is 1.5 GB and no swapfile is made: a 1 GB box runs the stack. `--pull` in images mode skips the changed-files detection — the pulled commit's tag is the change — and `up -d` recreates only the containers whose image changed.
- `--build`, with any of the first three — compile the images on this machine with `compose build`, as `nodentity-<x>:latest` whatever `.env` names (`IMAGES` and `TAG` are exported empty for the run; `.env` is left alone). The 4 GB disk floor and the swapfile apply. For a laptop with changes that are not pushed, or a box with no registry. `./scripts/test.sh` uses it: the tests are about this checkout, not about what the action built.

`.github/workflows/images.yml` is the usual other half: on every push to `main` that touches what the images are built from (`image-paths`, copied into its `paths:` filter by hand, the Caddyfile left out; or by hand, `workflow_dispatch`), two parallel jobs, `rust` (api, slots-runner, voice) and `pages`, build the images whose sources changed natively on `ubuntu-latest` (x86-64, 4 cores) with the same Dockerfiles, `BUILD=<tag>`, `CARGO_BUILD_JOBS=4`, and push them to `ghcr.io/<owner, lowercased>/nodentity-<x>:<tag>`, `:v<n>` and `:latest` (labelled `org.opencontainers.image.version=v<n>`), the tag being the last commit that touched those paths (a push can end on a docs commit; `deploy.sh` names the images by the same rule), and a `release` job, only after all are pushed, takes the release (`v<n>`: the one already on the commit, else one more than the highest `v<n>` tag in the repo; runs are serialized with `concurrency`, so two pushes cannot take the same number), puts it on all four images, the unchanged ones too, and then puts the `v<n>` tag on the commit — so a tag always names images that exist; a failed image leaves no tag, and the next run takes the same number over the half-pushed set. All of it logs in with the workflow's own `GITHUB_TOKEN` (`permissions: packages: write`; `contents: write` for the release job alone; a tag pushed with that token starts no workflow), so no personal token exists anywhere. Buildkit's cache lives in the actions cache (`type=gha`, one scope per image, `mode=max`): a source change is a few minutes, a `Cargo.lock` change rebuilds the dependency layers once. The images carry `org.opencontainers.image.source`, which links each package to the repo, and packages a workflow creates take the repo's visibility: public, no step to click. Free for a public repo (minutes and public packages both). On the box, `./scripts/deploy.sh --pull --images` with no tag uses the commit it just pulled, which is the tag the action pushed; running it before the action finished fails on `manifest unknown` with a message that says so.

`ship.sh`, the by-hand half, runs on the laptop. `./scripts/ship.sh --to gcloud:<instance>` (or `--to user@host`, anything `ssh` takes) builds the images for `linux/amd64` (what the cloud boxes are; `PLATFORM=` to change) with the same Dockerfiles and the same `BUILD` rule (`<commit>`, `-dirty` when `api/ voice/ frontend/ Cargo.*` have edits), tags them `nodentity-<x>:<commit>`, and sends them into the box's docker as one `docker save | gzip | ssh … docker load`: layers the images share go once, nothing lands on disk at either end, and no registry or account is involved. It checks first that docker answers on the box. `./scripts/ship.sh` with no `--to` pushes to a registry instead (`IMAGES`, default `ghcr.io/<owner of the git remote>/` lowercased, as `<commit>` and `latest`) for several boxes or ci later; it refuses without a `docker login` to that registry (once: `gh auth refresh -s write:packages,read:packages`, then `gh auth token | docker login ghcr.io -u <you> --password-stdin`), and packages a laptop push creates are private on ghcr until made public once in their settings (unlike the action's). `--local` builds for this machine and keeps them here as `nodentity-<x>:local`. On an arm laptop the amd64 build runs under rosetta: `rustc` is about 8× slower than native there (the api image took 4 minutes with nothing cached), still far ahead of a small box, and the dependency layers are cached after the first time, so a source change is a minute or two. It prints the deploy command for the box at the end.

Every full or partial run, and a `--pull` that finds nothing to redeploy, also appends to `.env` whatever keys `.env.example` has that `.env` lacks (with its default; `ENV_NAME`, `ADMIN_NAMES`, `OPS_TOKEN`), so a pull that brings a new knob leaves it in `.env` to find. Existing lines are never changed, with one exception: an empty or missing `ENV_NAME` is filled in with this machine's hostname (lowercased, `a-z 0-9 -`, 32 chars at most), once.

The images carry `BUILD`, so a commit that touches an image path is a new image for every service even on a full cache hit, and `compose up -d` swaps every container whose image changed. Partial and `--pull` runs touch only what changed.

Full deploy (builds `pages`, `api`, `voice`): pick `PUBLIC_IP` (arg > `$PUBLIC_IP` > existing `.env` unless it is `127.0.0.1` > Linux: ipify, `ip route`, `hostname -I`; macOS: en0/en1 > `127.0.0.1` with a warning; warns when `.env` disagrees with what the machine looks like; on Linux, when the pick is on no local interface and the box has a lan ip, a loud warning names both and the command to switch; the pick stands either way); Linux: install docker + compose plugin if missing, refuse if 80/443 are taken by something else (macOS too, via lsof), refuse under 4 GB free disk (6 GB when the swapfile is about to be made out of it), add a 2G swapfile when RAM < 2GB and there is no swap (session only), `ufw allow 80/tcp 443/tcp 7883/udp` if ufw is active (docker-published ports bypass ufw anyway; the rules keep `ufw status` honest); macOS: refuse if Docker Desktop's credential helper hangs; pick `CARGO_BUILD_JOBS` = `$CARGO_BUILD_JOBS` if set, else RAM / 1.5 GB capped at the core count (the `.env` value is overwritten each run); write `.env`, fill in `ENV_NAME` if empty; `docker compose build`, each image with `--build-arg BUILD=` (a build failure prints the out-of-memory hint), then `up -d`; poll `https://<PUBLIC_IP>/api/health` with `curl -k` every 3s for up to 120s, accepting `https://127.0.0.1` after 30s (cloud 1:1 nat); when that passed, the image prune (`prune`, above); print the url; write `.deployed`; exit non-zero if nothing answered. Rerunnable. Cloud firewalls: open 80/tcp, 443/tcp, 7883/udp by hand.

## tests

`./scripts/test.sh [https://ip]` at the repo root drives the installed Google Chrome through Playwright (`test/`, `npm install` on first run) with a fake camera and mic, so no prompt and nothing recorded. Needs node and Chrome on the machine running the tests; with a url that is any machine, without one it is the server itself (the local-only `monitor` starts a compose project, and `auth` and `errors` read redis and the database the same way). With no url it targets the local stack from `.env` and starts it if `/api/health` is down.

The suites are the files in `test/` (`test/README.md`): `follows.js`, `dms.js`, `notifications.js`, `auth.js`, `groups.js`, `presence.js`, `errors.js`, `socials.js`, `voice.js` and the rest.

Pages keep stable ids and strings for these: the user panel's (bottom left) `#username #me #you-badge #logout #signup-link #login-link #settings #you #my-presence #my-status`, the user modal's `#user-modal #user-tabs #tab-<tab> #user-modal-close`, its profile tab's `#profile-avatar-open #profile-avatar-status #profile-name #profile-bio #profile-bio-count #profile-bio-status #profile-your-page #profile-about-me`, the presence pieces `#presence-online #presence-dnd #presence-invisible #presence-note`, its groups tab's `#group-list #group-<name> #group-primary-<name> #group-leave-<name> #group-status`, its security tab's `#sec-old #sec-new #sec-change #sec-status #sec-logout #sec-logout-all`, its appearance tab's `#theme-<name> #theme-custom #color-background #color-accent #color-text #color-text-auto #theme-reset #text-size-<n>`, its chat tab's `#chat-style-log #chat-style-bubbles #chat-style-blocks #people-popup #people-page #links-ask #links-open`, the inspector's `#inspector #inspector-open-settings #inspector-panel #inspector-filter #inspector-pause #inspector-clear #inspector-copy #inspector-count #inspector-frames #inspector-close #inspector-resize-se`, the about me page's `#about-page #about-page-profile #about-page-name #about-page-empty #about-page-failed #about-page-retry`, and the form's `#auth-name #auth-password #auth-submit #auth-error`.

## known limits

- Rate limits: the api's per-route tiers (`ratelimit.rs`), the login, signup and error-report counters (see "accounts" and `debugging.md`) and the chat's token bucket per speaker (`chat.md`).
- One `/events` socket per browser, open on every page, on the events process: a file descriptor each (`nofile` 65536 on the container), tens of kilobytes each. `GET /online` inside the network says how many.
- No cpu or memory limits on the containers: small vms vary. `voice` carries `pids_limit: 256` and `agent` 64; watch `docker stats` for the rest.
- IPv4 only.

## done when

- `./scripts/deploy.sh` on a machine, then `https://<PUBLIC_IP>/` loads after the cert warning; `http://` redirects
- the site still works if the only configured address is an IP
