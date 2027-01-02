# scripts and config

what the comments in the shell scripts, the Caddyfile, `image-paths` and the monitor files used to say, kept here now that those files carry no comments (`.cursor/rules/no-comments.mdc`). the scripts' `--help` text is still the header block at the top of each script (`scripts/ship.sh`, `test.sh`, `seed.sh`, `manage.sh`): `-h` prints it with `awk` from the script itself, so it stays until each script gets a `usage()` of its own.

## `scripts/deploy.sh`

bring the lab up on this machine, or redeploy part of it.

```
  ./scripts/deploy.sh                   everything. first time, or any time. the images come from the
                                registry (ghcr.io/<you>/, from the git remote), named after the
                                last commit that touched what they are built from (./image-paths):
                                what the github action pushed. nothing is compiled here
  ./scripts/deploy.sh --pull            git pull, then the images for the tree just pulled
  ./scripts/deploy.sh api               only the api (also: frontend, voice): get its image, swap it
  ./scripts/deploy.sh stats             apply STATS_* from .env: caddy and the agent are recreated, the
                                monitor (compose project monitor) is brought up to date. the only
                                command that touches the monitor (https://stats.nodentity.xyz, docs/metrics.md)
  ./scripts/deploy.sh --images TAG      a tag of your choosing, e.g. the one ./scripts/ship.sh --to printed
  ./scripts/deploy.sh --build           compile the images here instead (a laptop with uncommitted changes,
                                a box without a registry). goes with --pull and services
  ./scripts/deploy.sh --prune-deploy    first give the disk back what it can spare (docker's build cache,
                                untagged and unused images, the system's rotated and oversized logs,
                                apt's cache), then deploy as asked. for the small box that says
                                "only 2664MB free". volumes, containers and the swapfile stay
  ./scripts/deploy.sh 203.0.113.7       everything, with this ip
  ./scripts/deploy.sh passwd billy      a new password for an account (there is no email reset)
  ./scripts/deploy.sh prune             check health, then drop old app image tags and dangling images
                                (PRUNE_DRY_RUN=1 only prints what would go)
  ./scripts/deploy.sh cache             the edge only: nginx takes frontend/edge-cache (docs/edge.md, "edge cache")
  PUBLIC_IP=10.0.0.5 ./scripts/deploy.sh
```

Full run, Linux (Ubuntu 22.04/24.04, Debian 12): installs docker if missing,
refuses if 80/443 are taken, opens ufw ports, writes .env (PUBLIC_IP,
CARGO_BUILD_JOBS, and ENV_NAME = this machine's hostname unless you set one),
gets the pages image and the rust images (api, voice), starts
everything, waits for /api/health. Exits non-zero if the health check fails.
With --build the images are compiled here one at a time (several minutes, a
2G swapfile is added on small boxes). macOS (Docker
Desktop): same, minus install / swap / ufw; PUBLIC_IP comes from en0/en1.

Partial run: keeps PUBLIC_IP from .env, gets (or builds) the named services'
images, swaps only their containers. frontend = the pages; caddy keeps
running. api = a few seconds of 502, and the s3 container is created first when it is missing (never
recreated).
Afterwards the swapped containers are checked: running, healthy where the
image has a check, or the script exits non-zero (no rollback).

With fleet on the hub (`COMPOSE_FILE=docker-compose.yml:fleet/hub.yml` in .env), `api`
(and `--pull` with an api change, and a full deploy once api and fleet already run) rolls
instead of swapping (`roll_app`): pages, then `fleet`, a caddy sync and `POST /hub/kick`, then
api, chat and events one instance at a time, then the agent. each instance is drained
through fleet (`POST /hub/roll`, the `OPS_TOKEN` on curl's stdin), recreated, waited for (docker's
health, 90 s), confirmed (`done`), soaked 5 s, written to `.roll.json`, then the next. a service
with one instance first gets a second one beside it (`<svc>-2`, the surge, skipped under 1.5 GB
available) so the drain isn't refused, and loses it after. an instance that doesn't come back goes
back to the image id it ran before (tagged `nodentity-api:rollback-<id>`) and the deploy stops with its
last 30 log lines; the rest never left the old image. no 502s. `ROLL=off ./scripts/deploy.sh api` swaps them all at once, and so does a
hub without fleet. docs/rolling-deploys.md.

knobs for the roll, from the environment, not `.env.example` (all for tests, the defaults are what
a deploy wants): `ROLL` (`off` swaps), `FLEET_URL` (default `http://<HUB_WG_IP or 10.66.0.1>:4400`),
`FLEET_WAIT` (60 s for fleet's health), `ROLL_DRAIN_API` (10), `ROLL_DRAIN` (3, chat and events), `ROLL_READY` (90), `ROLL_SOAK` (5), `ROLL_WAIT` (120, how long a refused drain is asked
again), `ROLL_RETRY` (5), `ROLL_SETTLE` (5), `ROLL_FREE_MB` (pretend this many MB are available; the surge needs 1536).

Right after the pages are published (a full deploy, `frontend`, or `--pull` when the
pages changed) it purges the html from cloudflare, when `CF_PURGE_TOKEN`, `CF_ZONE_ID` and
`PUBLIC_URL` are all set in .env: one POST for the exact shell urls (`/`, `/groups`,
`/login`, `/signup`) and one prefix purge for `<host>/groups/`, 10 s each.
The publish deletes the old build's `/assets/*`, so an html the edge kept would name files that
are gone. Any of the three unset: one "skipped" line. A failed purge is a warning with the HTTP
status and cloudflare's error messages, never the token, and the deploy goes on: the edge drops
the old html within its `s-maxage` (60 s). docs/cloudflare-cache-rules.md.

Every run that ends well writes the commit it deployed to .deployed (gitignored).
--pull diffs from there, not from HEAD, so a --pull that died in a build is
picked up whole by the next one instead of reporting "nothing changed".

### image prune after a deploy

Every deploy that redeploys containers (a full deploy, any named service, `--pull` that
found something to redeploy) ends with `post_deploy_prune`, and `./scripts/deploy.sh prune`
runs the same step alone. It only runs once the health check passed; when it did not, it
prints "skipping the image prune" and removes nothing, so the images from before stay for a
rollback. The standalone `prune` runs the health check first and exits non-zero when it fails.

What it does, between a `df -h /` before and after:

- for each app image repository, `$IMAGES` + `nodentity-<x>` and the bare `nodentity-<x>` a `--build`
  makes, for x in `APP_IMAGE_SERVICES` (pages, api, voice: the only images
  docker-compose.yml names after this stack; chat and events run the api image), it ranks the tagged images by created time and keeps: every image a running
  container uses, the image `TAG` names, the newest image older than each of those (the rollback),
  and anything newer than them (pulled but not yet deployed). when none of them is present it
  keeps the newest two. every other tag in that repository goes with a plain `docker rmi
  <repo>:<tag>`, never `-f`, never by id; a refusal is printed and the run goes on.
- an image any container uses, running or stopped, is never picked.
- then `docker image prune -f` for dangling images (no `-a`, so unused third-party images stay).
  in a `--build` deploy the previous build is untagged once `:latest` moves, so this drops it:
  the rollback image is only kept for registry deploys, whose tags are commits.
- third-party images (postgres, redis, seaweedfs, caddy, alpine/openssl) are never looked at:
  only exact app repositories are listed, and `is_app_repo` refuses any name containing
  postgres, redis, seaweed, caddy or openssl before each `rmi`. no volumes, no `docker system
  prune`, no `docker volume`, no build cache (that is `--prune-deploy`).
- `PRUNE_DRY_RUN=1` prints "would remove <repo:tag>" for each pick and the dangling count,
  and removes nothing.
- a prune that stumbles is a warning; it never fails the deploy.

It also records the release it put up: the highest v<n> tag reaching HEAD (the
github action numbers every push to main it built images for: v1, v2, ..., and
tags the commit and the images with it; v<n>+<commit> when the images are
newer than the tag), written into the database through `api release` once the
health check passed, so /api/health says it under `version`. --images v13 deploys
that release's images by name.

Stop everything later with:  docker compose down

## `image-paths`

what the images (pages, api, voice) are built from, as git pathspecs, one per line. blank lines and lines starting with `#` are skipped by every reader (`deploy.sh`, `ship.sh`, `.github/workflows/images.yml`).

- the images are named after the last commit that touched one of these paths: `deploy.sh` (`image_commit`) asks the registry for that tag, `ship.sh` builds and tags with it, and `.github/workflows/images.yml` builds and pushes it. the workflow's `paths:` filter is the same list written out by hand, because a workflow filter cannot read a file: change both together.
- a commit that touches none of these (docs, `deploy.sh`, `docker-compose.yml`) has no images of its own and runs the ones before it, so nothing is recreated for it.
- the Caddyfile is excluded: it is bind-mounted, in no image.
- `frontend/tests` is excluded: `frontend/Dockerfile` copies none of it, and the api reads three files there only in its own tests (`#[cfg(test)]`). a merge of tests alone makes no release; tests together with anything on the list still do. a new image that needs a file from there has to take this line out first. `test/fleet/image-paths-test.sh` holds the three lists together, and `test/ci/check-paths.test.mjs` fails when the api or voice program itself reads that folder. as with docs, a merge of tests alone does not make up for an images run that failed before it: re-run that one.
- `random-media` (the seed script's pictures) is in no image.

## `frontend/Caddyfile`

- `auto_https off`: no acme, nothing to get certs for. the cert is ours (`/certs/cert.pem`, `/certs/key.pem`); the one block with a hostname, `stats.nodentity.xyz`, names it by hand.
- `protocols h1 h2`: compose publishes 443/tcp only, so http/3 is not advertised.
- `trusted_proxies static ...` is cloudflare's ranges, from cloudflare.com/ips-v4 and /ips-v6; refresh it when they change. only a request from one of them gets its `CF-Connecting-IP` trusted as the client ip; a direct request cannot spoof it, the header is ignored. `trusted_proxies_strict` reads the header right to left, stopping at the first ip that is not a trusted proxy.
- the `(real_ip)` snippet overwrites `X-Forwarded-For` with the client ip caddy resolved. without it caddy keeps a trusted proxy's own `X-Forwarded-For` and appends, so a visitor could prepend a fake first entry, and `api/src/ratelimit.rs` and `auth.rs` read the first one. every `reverse_proxy` imports it.
- `http://` redirects to `https://` on the same host.
- every `reverse_proxy` has `stream_close_delay 1h`. caddy reloads its whole config on each change (a `deploy.sh` reload, every fleet push), and without it closes every proxied websocket of the old config right then: every voice, `/rt`, chat and events. with it the old sockets stay up to an hour. a drained chat instance still closes its own sockets (docs/rolling-deploys.md, A1).

routes on `:443`:

| path | goes to | notes |
|---|---|---|
| `/api/metrics` | `agent:4300` | this box's host and container numbers (`api/src/agent.rs`, `docs/metrics.md`). an exact path, before `/api/*`. the agent answers 404 without an `OPS_TOKEN` on the box and 401 without the right bearer token |
| `/api/*` | `api:4000` | json api, path kept: `/api/x` -> `api:4000/api/x` |
| `/voice` | `voice:7881`, rewritten to `/ws` | voice channel websocket (`voice/src/voice.rs`, listens at `/ws`). an exact path. a 502 until the voice profile is up (`docker-compose.yml`) |
| `/chat/*` | `chat:4100` | text chat websocket, one per person |
| `/events` | `events:4100` | presence and pushes, one per browser, open on every page; the api binary run as `api events`. an exact path. see `docs/status.md` |
| `/assets/*` | `/srv` | hashed vite assets, `immutable` for a year, but only on a hit (`@hit file`). brotli 11 is built beside each asset (`frontend/scripts/precompress.mjs`, `precompressed br`), the rest compressed on the fly: ~23% fewer bytes for the main bundle, which a cold load gets in tcp slow start (`docs/debugging.md`, "Watch startup timings") |
| `/`, `/groups`, `/groups/*`, `/login`, `/signup` | `/srv/index.html` | always the shell. `Cache-Control: public, max-age=0, s-maxage=60, must-revalidate`: the browser asks every time, cloudflare may answer for a minute (docs/cloudflare-cache-rules.md, "Cache HTML shell"), and `deploy.sh` purges it on every publish |
| `/robots.txt`, `/sitemap.xml`, `/site.webmanifest`, `/favicon.ico`, `/favicon-{16x16,32x32,48x48}.png`, `/apple-touch-icon.png`, `/icon-{192,512}.png` | the file in `/srv` (`frontend/public/`) | `public, max-age=3600`, the content type set by caddy (`text/plain`, `application/xml`, `application/manifest+json`), and a 404 when the file is missing, never the shell. the old site's icon and manifest urls (`/favicon_io/*`, `/logo192.png`, `/logo512.png`, `/manifest.json`) are a 301 to these |
| everything else | the file, or `/srv/index.html` | `Cache-Control: no-cache`, so a deploy never leaves someone running old js against a new api. `/oauth`, `/admin`, `/explore*`, unknown paths (the spa's 404) and other real files stay here |

the `https://stats.nodentity.xyz` block (`docs/metrics.md`):

- the same self-signed cert as `:443`, named by hand (`tls /certs/cert.pem /certs/key.pem`): with `auto_https off` a host block would otherwise have none. cloudflare's "full" mode accepts it.
- `header` sets `Cache-Control: private, no-store` (and noindex, `DENY` framing, `nosniff`, `no-referrer`) on every answer, the monitor's 401s included. the proxy drops the monitor's own `Cache-Control` (`header_down -Cache-Control`) so there is one.
- everything goes to `stats:3002`: the monitor, from its own compose project, on the network `nodentity_stats` with the alias `stats`. only caddy and the monitor are on it. no `basic_auth`: the monitor has its own sign-in page and session cookie (docs/metrics.md, "sign in"), and a second prompt in front of it would ask twice.

`monitor/Caddyfile` is the same block for the monitor's own caddy (`monitor-caddy`, profile `tls`): the same headers and the plain proxy, to `monitor:3002`, with `tls {$STATS_TLS:internal}` (caddy's own ca, which cloudflare's "full" accepts, or an acme email), `auto_https disable_redirects` (only 443 is published), `skip_install_trust`, and cloudflare's ranges as trusted proxies so the monitor's rate limit sees `CF-Connecting-IP`.

`handle_errors`:

- `/api/*` (not `/api/metrics`), `/chat/*`, `/rt` and `/events` with caddy's own 502 or 503 (every upstream fleet pushed refused the dial or is marked down: a node lost power) are proxied to the hub's `api`, `chat` and `events` instead, so the request answers in the seconds before fleet notices and pushes the hub (docs/rolling-deploys.md, a hub fallback inside the request). an app answering 503 itself doesn't come here: caddy passes that through. fleet never rewrites anything under `handle_errors`.
- a missing `/assets/*` file (a tab on an old build asking for a chunk the new publish removed) is a `no-store` 404, so the next publish or a rollback is asked again. with the catch-all's fallback instead, that tab would cache `index.html` as immutable for a year.

## the monitor (`monitor/`)

its own compose project, `monitor`, on the edge machine beside the app or on a box of its own. app deploys never stop, restart or recreate it; only `./scripts/deploy.sh stats` does (`docs/metrics.md`, "the monitor and app deploys"). our own code, the api binary run as `api monitor` (`api/src/monitor.rs`): one container, one json file for its memory, one page built into the binary. see `docs/debugging.md`, "the monitor box".

it asks every box's `/api/health` every 15s, pulls its `/api/errors` every minute and its agent's `/api/metrics` every 15s, remembers up/down, restarts and new builds, posts down/up to a webhook, and serves the page on the box's loopback `:3002`.

- `monitor/docker-compose.yml`: `monitor` (`container_name` from `MONITOR_CONTAINER`, default `monitor`; `restart: unless-stopped`; `read_only`, every capability dropped, `no-new-privileges`; the volume `monitor-data`; a healthcheck on its own `/health`, since the image's looks at the api port) and `caddy` under the profile `tls` (`monitor-caddy`, `STATS_HTTPS_PORT`, default 443, published). the env takes the `STATS_*` names and falls back to the monitor's older `TARGETS`, `OPS_TOKENS` and `ALERT_WEBHOOK`.
- `monitor/beside-app.yml`, on the edge machine only: the image the app's api runs (`IMAGES`, `TAG`), `TARGETS` defaulting to `<ENV_NAME>=https://frontend`, and the external network `nodentity_stats` with the alias `stats`. `deploy.sh stats` runs `docker compose -p monitor --env-file .env -f monitor/docker-compose.yml -f monitor/beside-app.yml`, adding `--profile tls` when `STATS_HTTPS_PORT` is set.
- on its own box: `cd monitor`, `cp .env.example .env`, `docker compose --profile tls pull && docker compose --profile tls up -d --no-build`. `docker compose logs -f monitor` (every down and up is a warn line) or `docker compose exec monitor cat /data/monitor.json` to peek.
- `test.sh` runs the monitor's compose file as a throwaway project beside a stack and sets `MONITOR_IMAGE` to the image that stack's api was started from, so the monitor under test is that checkout's.

### `monitor/.env.example`

| variable | what it is |
|---|---|
| `STATS_TARGETS` | the boxes to watch: `name=url`, comma separated. the name is what the page and the alerts call it |
| `STATS_TOKENS` | each box's `OPS_TOKEN` (the one in its own `.env`), `name=token`, for its error reports and agent numbers. a box without one is still watched, without those |
| `STATS_PROBES` | not in `.env.example`: unset or empty is none. `name=url`, comma separated: a `GET` every `CHECK_EVERY_SECS`, an http answer under 500 is up (docs/metrics.md) |
| `STATS_ALERT_WEBHOOK` | where down and up go: a url that takes json `{"content": "..."}` (a discord webhook does; so does anything that reads `"text"`). empty means nowhere; the page and the log still show them |
| `STATS_HOST`, `STATS_TLS`, `STATS_HTTPS_PORT` | the site's name (`stats.nodentity.xyz`), `internal` or an acme email for its cert, the port its caddy publishes (443) |
| `ADMIN_ACCOUNTS_URL` | the same as in the root `.env`: where the shared accounts are checked (docs/shared-accounts.md) |
| `STATS_GITHUB_CLIENT_ID`, `STATS_GITHUB_CLIENT_SECRET`, `STATS_GITHUB_ALLOWED_IDS`, `STATS_GITHUB_CALLBACK_URL` | the same as in the root `.env`: GitHub sign-in for editing (docs/github-edit.md). empty: read-only |
| `MONITOR_IMAGE` | the api image to run, `ghcr.io/<owner>/nodentity-api:<tag>`; `nodentity-api:latest` for one built here with `--build` |
| `MONITOR_PORT` | the page, on this box's loopback. reach it over `ssh -L` |
| `CHECK_EVERY_SECS`, `ERRORS_EVERY_SECS`, `METRICS_EVERY_SECS` | how often, in seconds, health, errors and each box's agent numbers are checked |
| `DOWN_AFTER` | how many failed rounds in a row make "down" |
| `CARGO_BUILD_JOBS` | how many cores the rust build may use with `--build`. 1 is safe on a small box |

## `docs/tech-docs/style.css`

the tech docs' look and every animation. the pages reach these by class and carry no css of their own (`.cursor/skills/tech-docs/SKILL.md` lists the classes). the site's palette (`frontend/src/app/globals.css`), 1px strokes, no radius, no shadow (`.cursor/rules/no-box-shadow.mdc`). every animation shows a fact: a dot moving is data moving, a blink is live, a bar filling is a limit. all of them stop under `prefers-reduced-motion`, at the bottom of the file, with the end state readable.

## `.env.example`

every knob in the root `.env.example`, with what its comment said. `./scripts/deploy.sh` appends any of these a box's `.env` does not have yet (`sync_env_keys`), with the default shown here, the line alone without its comment.

| variable | default | what it is |
|---|---|---|
| `SHOW_DOCS` | `0` | the human docs (docs/tech-docs, short pages the tech-docs skill writes from the last 100 commits) at http://localhost:42069/tech-docs while `npm run dev` runs in frontend/. 1 serves them, 0 does not. only vite reads this; the docker stack ignores it, and no deploy ever serves them. |
| `PUBLIC_IP` | `127.0.0.1` | the ip people type in the browser. deploy.sh fills this in. 127.0.0.1 counts as "not set": deploy.sh will detect the ip instead. |
| `CARGO_BUILD_JOBS` | `1` | how many cores the rust build may use. a full ./scripts/deploy.sh overwrites this every run (ram / 1.5 GB, capped at the core count); partial runs and --pull compute the same number but leave this line alone. to force a value: CARGO_BUILD_JOBS=2 ./scripts/deploy.sh |
| `IMAGES`<br>`TAG` | (empty)<br>(empty) | where ./scripts/deploy.sh gets the images. empty IMAGES: the registry the git remote implies (github.com/<you>/… → ghcr.io/<you>/), where the github action pushes them on every push to main. set it for another registry. TAG is what the last deploy ran (a commit, or a release like v12: the action tags every image with its v<n>); deploy.sh writes it. `./scripts/deploy.sh --build` compiles the images here instead and ignores both. |
| `ENV_NAME` | (empty) | what this box is called in /api/health and in every stored error. empty: deploy.sh fills in this machine's hostname. use prod, dev, ... if you prefer.  see docs/debugging.md |
| `ADMIN_NAMES` | (empty) | who may read /api/errors and open /admin: account names, comma separated. empty = nobody. each name needs an account on this box (sign up, or ./scripts/deploy.sh passwd <name>), else the api drops it at boot |
| `OPS_TOKEN` | (empty) | a machine's key for /api/errors and the agent's /api/metrics (Authorization: Bearer ...). empty = off.  make one: openssl rand -hex 32 16 characters at least: a shorter one is ignored, with a warn line in the api log |
| `PUBLIC_URL`<br>`GOOGLE_CLIENT_ID`<br>`GOOGLE_CLIENT_SECRET`<br>`DISCORD_CLIENT_ID`<br>`DISCORD_CLIENT_SECRET`<br>`TWITCH_CLIENT_ID`<br>`TWITCH_CLIENT_SECRET`<br>`KICK_CLIENT_ID`<br>`KICK_CLIENT_SECRET` | (empty)<br>(empty)<br>(empty)<br>(empty)<br>(empty)<br>(empty)<br>(empty)<br>(empty)<br>(empty) | log in with google, discord, twitch, kick (docs/accounts.md). empty = that provider is off, no button. PUBLIC_URL is the https origin people type, no trailing slash. each provider's console needs the redirect uri {PUBLIC_URL}/api/oauth/<google\|discord\|twitch\|kick>/callback, exactly (https://nodentity.xyz/api/oauth/google/callback, .../discord/callback, .../twitch/callback, .../kick/callback). google refuses a bare ip and plain http (except localhost): this needs a real domain + cert. |
| `TURNSTILE_ENABLED`<br>`TURNSTILE_SITE_KEY`<br>`TURNSTILE_SECRET` | `false`<br>(empty)<br>(empty) | cloudflare turnstile, a human check on signup and login (docs/cloudflare-turnstile.md). on only with TURNSTILE_ENABLED=true and both keys; the flag on with a key missing logs an error and stays off. the site key is public (the pages draw the widget with it); the secret never leaves the api. |
| `CF_PURGE_TOKEN`<br>`CF_ZONE_ID` | (empty)<br>(empty) | cloudflare in front (docs/cloudflare-cache-rules.md): a takedown of a public picture or video purges its url (under PUBLIC_URL) from the edge. the token's only permission: Zone > Cache Purge, on this zone alone. either empty = no purge (the edge keeps it until its max-age runs out). `scripts/deploy.sh` reads the same two (and PUBLIC_URL) from .env to purge the html after publishing the pages; unset = skipped |
| `S3_ENDPOINT`<br>`S3_BUCKET`<br>`S3_REGION`<br>`S3_ACCESS_KEY`<br>`S3_SECRET_KEY` | `off`<br>`nodentity`<br>`us-east-1`<br>(empty)<br>(empty) | where objects go. off (the default): the s3 container in docker-compose (seaweedfs), bucket "nodentity", no aws bill. set a url to use a real bucket instead, and then the key, the secret and the bucket name. the container still runs either way; a url only changes where the api sends.   https://s3.us-east-1.amazonaws.com   https://<account>.r2.cloudflarestorage.com |
| `S3_PATH_STYLE` | (empty) | empty: path-style, except amazonaws.com which wants virtual-hosted. 1 or 0 forces it. the container always uses path-style, and this line does not apply to it. |
| `MODERATION_ENABLED`<br>`OPENAI_API_KEY` | `false`<br>(empty) |  |
| `PROXYCHECK_KEY` | (empty) | optional free proxycheck.io key for the vpn check. empty: 100 asks a day per querying ip, the api stops at 95. set: 1,000 a day, it stops at 950. the api and chat processes read it; never logged. docs/ip-bans-and-vpn.md |
| `SHIELD_KEYS`<br>`SHIELD_DMS`<br>`SHIELD_MEDIA`<br>`SHIELD_GROUPS`<br>`SHIELD_UNFURL`<br>`SHIELD_ALLOW_NAMES`<br>`SHIELD_GROUP_MAX_MEMBERS` | (empty, all off)<br><br><br><br><br>(empty)<br>`500` | shield (end-to-end encrypted dms and groups). each flag is `1`/`true`/`on` to turn its part on. `SHIELD_MEDIA` also needs `SHIELD_TOKEN_KEY`: without it the media routes are 404 and the config says media is off; encrypted files already sent stay readable. a sealed message carries at most 14 files (10 pictures, a video and its poster, a voice message, a link preview). a minute after an api starts and then every 10 minutes one api (redis lease `shield:sweep`) deletes files never sent after a day, then the s3 objects of deleted files (`shield_blobs_gone`, claimed with `SKIP LOCKED`); a sent file is only deleted with its message. `SHIELD_UNFURL`: the sender's client asks for a link preview card before sending. `SHIELD_ALLOW_NAMES`: comma-separated account names allowed before launch; empty is everyone. operator notes, the rollback runbook and monitoring: `shield.md`. |
| `SHIELD_TOKEN_KEY` | (empty) | a secret: the 32-byte ed25519 seed (base64url, no padding) that signs media moderation tokens. its public key is published in `/api/shield/config` as `moderation_keys: [{mkid, ed25519}]`. never logged; keep it out of the repo. make one with `openssl rand 32 \| basenc --base64url \| tr -d =`. |
| `CHAT_PERSIST` | (empty) | group chat lines are saved in postgres for good, so a room can be scrolled past the last 500, searched, and jumped to. empty: on. `0`, `false`, `off` or `no`: redis only (the last 500, gone a week after the last line). the chat process saves and the api process reads, so both get it. a preview never saves (docs/chat.md). |
| `GROUPS_PER_OWNER` | (empty) | how many groups one login may own: the ones it made plus the ones it was named owner of. empty: 2. at most 8, the groups a login may be in (its own included); more is read as 8. the pages offer create under it, and the api refuses at it. see docs/groups.md |
| `ADMIN_ACCOUNTS_URL` | (empty) | where the stats mod tab's relay goes (docs/shared-accounts.md). empty: `http://10.66.7.2:4600`, admin-web on the home machine over the tunnel. `off` or `none`: off |
| `STATS_GITHUB_CLIENT_ID`<br>`STATS_GITHUB_CLIENT_SECRET`<br>`STATS_GITHUB_ALLOWED_IDS`<br>`STATS_GITHUB_CALLBACK_URL` | (empty) | GitHub sign-in for editing on https://stats.nodentity.xyz (docs/github-edit.md). the allowlist is numeric GitHub ids, and an allowlisted GitHub id may sign in. empty: read-only |
| `ADMIN_LOGIN_USER`<br>`ADMIN_LOGIN_PASSWORD` | (empty) | admin.nodentity.xyz's shared login (docs/admin.md). empty: that login is closed |
| `ADMIN_GITHUB_CLIENT_ID`<br>`ADMIN_GITHUB_CLIENT_SECRET`<br>`ADMIN_GITHUB_ALLOWED_IDS`<br>`ADMIN_GITHUB_CALLBACK_URL` | (empty) | GitHub sign-in for editing on admin.nodentity.xyz, read on the home machine (docs/github-edit.md). the allowlist is numeric GitHub ids, and an allowlisted GitHub id may sign in. empty: admin is read-only |
| `STATS_GITHUB_IDS_URL` | (empty) | where admin-api reads the stats GitHub allowlist for the accounts page, with its `OPS_TOKEN` (docs/shared-accounts.md). empty: `http://10.66.7.1:3003/github-ids`, the monitor's push listener on the edge over the tunnel. `off` or `none`: the stats column says `unknown` |
| `BLOG_BIND`<br>`BLOG_PORT`<br>`BLOG_DB_PASSWORD`<br>`BLOG_ADMIN_TOKEN`<br>`BLOG_API_URL`<br>`BLOG_PUBLIC_URL`<br>`BLOG_S3_BUCKET`<br>`BLOG_UPSTREAM` | (empty) | blog.nodentity.xyz (docs/blog.md). `deploy.sh blog` makes password and admin token. `BLOG_API_URL` on admin-api defaults to `http://blog-api:4800`. edge `BLOG_UPSTREAM` is tunnel `ip:4701` |
| `STATS_TARGETS`<br>`STATS_TOKENS`<br>`STATS_ALERT_WEBHOOK` | (empty)<br>(empty)<br>(empty) | what the stats monitor watches: `name=url` pairs, comma separated (empty: this box alone, `<ENV_NAME>=https://frontend`; a url may be an agent alone, `http://<ip>:4300`, checked at `/health`); `name=token` for a box whose `OPS_TOKEN` differs from this one's; where down and up are posted. the monitor's `TARGETS`, `OPS_TOKENS` and `ALERT_WEBHOOK` under other names. `STATS_API_SOURCE` (not in `.env.example`; `STATS_DEPLOYS_SOURCE` still works) names the targets asked first for the deploy log and the error reports; empty, any fleet node's api on 4000 with its node token, then the boxes (docs/metrics.md) |
| `STATS_PROBES` | not in `.env.example` | `name=url` pairs for boxes seen only from outside: a `GET`, no redirects, 5 s, and an http answer under 500 is up. unset or empty: none. the monitor's `PROBES` |
| `STATS_BACKUP_STATUS_DIR` | not in `.env.example` | the folder with the time of the last whole nightly backup, mounted read-only into the monitor beside the app. unset or empty: `/srv/backup-status` (docs/edge.md, backups) |
| `STATS_HTTPS_PORT` | (empty) | a port (8443): `deploy.sh stats` also runs the monitor's own caddy on it, so the page answers while the app's caddy restarts, once a cloudflare origin rule sends `stats.nodentity.xyz` there (docs/metrics.md). empty: the app's caddy only |
| `API_REPLICAS`<br>`CHAT_REPLICAS`<br>`EVENTS_REPLICAS` | `1`<br>`1`<br>`1` | how many of each app process the hub runs, 1 to 8. above 1 needs fleet (`COMPOSE_FILE=docker-compose.yml:fleet/hub.yml`): `deploy.sh` refuses it without. `scripts/fleet/replicas.py` writes the extra ones (`api-2`, `api-3`, ...) to `.replicas.json` (gitignored), and `fleet/hub.yml` hands the counts to fleet, which checks and routes each. lowering one and running `./scripts/deploy.sh api` drains and removes the extra instances. docs/rolling-deploys.md |
| `VOICE_SECRET` | (empty) | voice channels (the voice container, docker-compose.yml). the api signs grants with it and the voice container redeems them with it. make one: openssl rand -hex 32 stays empty until voice is turned on; empty, the api answers voice joins with a 503. |

not in `.env.example`; `docker-compose.yml` passes it to the api and chat containers, unset means off:

| variable | default | what it is |
|---|---|---|
| `DRAIN_GRACE` | (empty) | seconds an app process (api, chat, events) keeps serving after SIGTERM while its health says `draining` (503), before it stops accepting and closes its websockets with 1001. empty: 12 (5 on images from before that). `0` stops at once, as before. a fraction like `2.5` is fine. a container keeps the value it was created with, so a change counts from its next stop, not for the roll that brings it. 12 lets caddy's own check fail twice and take the instance out. `slop-node --force` creates the new container with 12. docs/rolling-deploys.md, the in-process drain |

read by `fleet` on the hub (`fleet/hub.yml` passes it from `.env`), not in `.env.example`:

| variable | default | what it is |
|---|---|---|
| `FLEET_SCALE_REALTIME` | (empty) | `1` lets fleet route `chat` and `events` to nodes. off by default. a room's count and the chat send bucket are shared through redis, so two chat instances agree (docs/rolling-deploys.md, A8 and A9); turn it on once `test/fleet/roll-test.sh` has passed on linux with chat on two instances and the hub runs that build: `FLEET_SCALE_REALTIME=1` in `.env`, `docker compose up -d fleet`, then on the node `sudo ./scripts/slop-node --services api,chat,events --start` (`--replicas chat=2,events=2` for more). off again: remove the line, `docker compose up -d fleet`. the hub's own `CHAT_REPLICAS` and `EVENTS_REPLICAS` are routed either way |
| `FLEET_HUB_HAS_SERVICES` | (empty) | `0` says this hub runs no api, chat or events of its own: fleet counts them as down without a request or a dns lookup, and routes, `/routes` and the maintenance page act as they do for services that never answer. anything else checks them every 2 s. only `fleet/edge.yml` passes it, as `0` unless `.env` says otherwise |

set by compose or by hand, never in `.env`:

| variable | default | what it is |
|---|---|---|
| `INSTANCE` | `1` | which instance of its service a process is, 1 to 8. `replicas.py` sets it on every instance; the api, chat and events answer `X-Served-Instance: <INSTANCE>` beside `X-Served-By` |
| `BIND` | `0.0.0.0` | the address api, chat and events listen on. nothing sets it in compose (a container has its own address). `test/fleet/roll-test.sh` uses it to run the hub's processes on 127.0.0.5 and the node's on 127.0.0.1 on one host. anything that isn't an ip is logged and read as `0.0.0.0` |

## `scripts/slop-node` (`scripts/fleet/node.py`)

the node manager (docs/fleet.md, node manager). what replicas and rolls added:

- `--replicas api=3,chat=2`: how many of api, chat and events run on this machine, 1 to 8 each, saved as `REPLICAS` in `/etc/slop-node/node.env`. `--start` applies it.
- `--roll [api,chat]`: restart those services' instances one at a time through fleet, on the image this machine is set to (all of them when none is named). `--start` rolls only what changed.
- `--no-roll`: with `--start` or `--services`, recreate what changed all at once.
- `--force`: roll without fleet (it is down), on the process's own drain. the container being stopped waits the `DRAIN_GRACE` it was created with (its image's default when unset: 12 s, 5 s on older images); the new one is created with `DRAIN_GRACE=12`.
- `/etc/slop-node/replicas.json` is written by `scripts/fleet/replicas.py` on every apply and roll; don't edit it.
- `.roll.json` in the repo root is the roll's last step (`slop-stats` shows it). `SLOP_ROLL_FILE` moves it.
- for tests only, from the environment: `SLOP_ROLL_TIMES=stop=0,drain_api=0,drain=0,ready=1.5,soak=0,wait=1,retry=0.2,done=1,poll=0.1` (the waits, in seconds), `SLOP_NODE_HEALTH=http://127.0.0.1:<port>/health/{service}/{i}` (where an instance's health is asked), `SLOP_NODE_DIR`, `SLOP_FLEET_PORT`.

## `test/fleet/`: the roll tests

- `roll-test.sh`: the whole roll with the real binary. postgres, redis and caddy containers, a real fleet, a hub (api and chat on 127.0.0.5) and a node `pc1` (api on 4000, 4012, 4013, chat on 4100, 4022) as host processes, `node.py --roll api,chat` through `fake-docker-procs`, 20 clients of load (`load.py`) and a `/rt` socket that reconnects like the browser (`ws_client.py`). it asserts no failed request, nothing on the hub, every instance before and after its restart, fleet's steps and one drain per service, every chat line once and in order, then a bad api-2 rolled back. `cargo build -p api && ENGINE="sudo podman" ./test/fleet/roll-test.sh`, linux only, about 4 minutes. `ROLL_TIMES` passes `SLOP_ROLL_TIMES` to node.py for a quicker run, `RECONNECT_MAX` (2) is the socket's allowed gap in seconds. docs/rolling-deploys.md, test plan.
- `fake-docker-procs`: a `docker` for `roll-test.sh` that runs processes instead of containers: `compose up --force-recreate <svc>-<i>` sends SIGTERM to that port's process and starts the binary again with `BUILD` from the env file's `TAG`. `API_FAIL_START=1` makes api-2's next start exit at once. `proc-start`, `proc-stop` and `proc-alive` are for the test itself.
- `load.py run|report`, `ws_client.py run|report`: the load and the socket, and what they saw.
- `deploy-roll-test.sh`: `deploy.sh`'s roll with a fake docker and a fake fleet, on the host.
- `api-stop-test.sh`: how long an api gets to stop, read from the compose file, `deploy.sh`, `node.py` and `node_ctl.rs`: the same everywhere, longer than the api's own waits, and short enough for fleet's lease, a promote and the fleet page. on the host, no docker.
- `lower-count-test.sh`: `node.py --replicas` with a lower count, against a fake docker and a fake fleet that keeps one drain per service like the real one: every extra instance goes in one run, never two out of traffic at once (also when fleet lost its state, docker holds on to a container or another service goes off in the same run), and a run that stopped halfway is finished by the same command. it also fails or garbles each container listing of a `--roll` and a `--start`, with every kind of `ss` answer: the instances still go one by one, or nothing is touched. on the host, no docker.
- `node-test.sh` and `fleet-test.sh` cover node.py's roll and fleet's roll endpoints (docs/fleet.md, the test table).

## `docker-compose.yml`

- certs makes the https cert once, then exits pages builds the react pages, copies them into a volume, then exits frontend caddy. serves the pages. /api -> api, /chat -> chat, http -> https api save a bio and a picture. also /api/health and /api/errors chat the text chat. websocket per viewer, last 500 lines per room in redis database the bio. plus a second database, debug, for the pages' error reports redis s3 a seaweedfs bucket on this machine. S3_ENDPOINT=off (the default) uses it; a url uses that bucket instead voice rust, its own image. voice channels, media on udp 7883. off until `--profile voice` (see the service below) start: ./scripts/deploy.sh everything, first time or any time ./scripts/deploy.sh api only the api (also: frontend, voice) ./scripts/deploy.sh --pull git pull, then rebuild what changed since the last deploy that ended well ./scripts/deploy.sh --images TAG no build here: pull the images ./scripts/ship.sh pushed from a laptop (IMAGES=ghcr.io/<you>/ and TAG in .env name them; empty = built here) (by hand: cp .env.example .env, set PUBLIC_IP, BUILD=$(git rev-parse --short HEAD) docker compose up -d --build) the images carry BUILD and are named after the last commit that touched what they are built from (./image-paths). open: https://<PUBLIC_IP from the .env file> ports: 80/tcp 443/tcp peek: docker compose exec database psql -U nodentity docker compose exec database psql -U nodentity -d debug (the pages' error reports) docker compose exec redis redis-cli health: https://<PUBLIC_IP>/api/health errors: https://<PUBLIC_IP>/admin (ADMIN_NAMES in .env) (at `name: nodentity`)
- every long-running container logs through this: 3 files of 10 MB each, then the oldest goes. docker's default json-file has no cap, and caddy writes a line per request, so a lab left alone fills its disk. (at `x-logging: &default-logging`)
- builds the react pages (vite) and copies them into the volume caddy serves. runs once per deploy, then exits. redeploying pages never restarts caddy. (at `build:`)
- the commit, from deploy.sh. the pages send it with every error report (at `BUILD: ${BUILD:-dev}`)
- image names spelled out: compose would derive them from `name:` above, and chat below names the api image by hand, so they must not move with the project name (at `image: ${IMAGES:-}nodentity-pages:${TAG:-latest}`)
- not read by caddy. a change forces a restart so the new cert is loaded. (at `PUBLIC_IP: ${PUBLIC_IP:-127.0.0.1}`)
- off turns the per-route request limits off (docs/rate-limits.md). unset: on (at `RATE_LIMITS: ${RATE_LIMITS:-}`)
- `stop_grace_period`, 48s on api and 40s on chat and events: on SIGTERM each one drains (docs/rolling-deploys.md, in-process drain): health answers 503 `draining`, it keeps serving for `DRAIN_GRACE` (env, seconds, default 12, `0` stops accepting at once), then finishes what is in flight and closes its sockets with 1001. docker's default of 10s would cut that short. an api gets the most the limits around it allow (docs/rolling-deploys.md), so an upload or a video encode that is still running can end.
- the pages' error reports. a second database in the same postgres, made by the api when missing. the api runs fine without it. see docs/debugging.md (at `DEBUG_DATABASE_URL: postgres://nodentity:${POSTGRES_PASSWORD:-}@database:5432/debug`)
- what this box is called in /api/health and in stored errors. deploy.sh writes the hostname into .env when it is empty; still empty (by hand) and the api says "unnamed" (at `ENV_NAME: ${ENV_NAME:-}`)
- who may read /api/errors: these accounts (the /admin page), or a bearer token (a machine) (at `ADMIN_NAMES: ${ADMIN_NAMES:-}`)
- log in with google, discord, twitch, kick (docs/accounts.md). a provider is on only with both its id and secret, and PUBLIC_URL (callback: {PUBLIC_URL}/api/oauth/<provider>/callback) (at `PUBLIC_URL: ${PUBLIC_URL:-}`)
- cloudflare turnstile on signup and login (docs/cloudflare-turnstile.md). on only with TURNSTILE_ENABLED=true and both keys (at `TURNSTILE_ENABLED: ${TURNSTILE_ENABLED:-false}`)
- purge a taken-down public picture or video from cloudflare's cache, by its url under PUBLIC_URL. either empty: no purge. see docs/cloudflare-cache-rules.md (at `CF_PURGE_TOKEN: ${CF_PURGE_TOKEN:-}`)
- how many groups one login may own. empty: 2. see docs/groups.md (at `GROUPS_PER_OWNER: ${GROUPS_PER_OWNER:-}`)
- signs voice grants and lets the voice container in. empty: voice is off (joins are a 503) (at `VOICE_SECRET: ${VOICE_SECRET:-}`)
- where a moderator's mute or disconnect is sent (voice.rs `tell_voice`): the voice container, inside (at `VOICE_URL: http://voice:7881`)
- off (the default): the s3 container below. a url: that bucket, with the key and secret. the container's own login is not these two; it is the literals on the s3 service. (at `S3_ENDPOINT: ${S3_ENDPOINT:-off}`)
- no host port. browsers reach this through the frontend, at /api (at `chat:`)
- the text chat. the api binary run as `api chat`, same image, no extra build. one websocket per person at /chat/<server>/<channel>; the live lines are a redis stream. see docs/chat.md. the chat only: presence and the pushes are the `events` container below. each line is also saved in postgres, so a room can be scrolled, searched and jumped to. (at `image: ${IMAGES:-}nodentity-api:${TAG:-latest}`)
- off turns the per-route request limits off (docs/rate-limits.md). unset: on (at `RATE_LIMITS: ${RATE_LIMITS:-}`)
- empty: every line is saved in postgres. 0: redis only, last 500 lines. (at `CHAT_PERSIST: ${CHAT_PERSIST:-}`)
- the site admins see every channel of a server, kept to a role or not (docs/groups.md): the same names the api reads (at `ADMIN_NAMES: ${ADMIN_NAMES:-}`)
- healthy, not started: the api creates the tables (accounts included) on its way up, and the chat reads them from its first socket on (at `api:`)
- the image's own check looks at the api port; this one looks at ours, and asks for a real answer: a wedged process still accepts connections (the kernel's backlog does), it just never answers. GET /health is "ok" from the same listener /chat hangs off (at `healthcheck:`)
- a socket per person per room: a file descriptor each. docker's default soft limit is 1024 on recent daemons, and a rust process does not raise its own the way go does: a thousand people, then accept fails.
- no host port. browsers reach this through the frontend, at /chat (at `events:`)
- the gateway: presence and the pushes. one websocket per browser at /events, open on every page; it marks its name here (`seen:<name>`), says which names it watches, and is told `me`, `presence` and `renamed` as they happen. the facts come off the `events` redis stream the api writes (a status change); this process tails it and fans each one out to the sockets that watch the name. the api binary run as `api events`, same image, no extra build. it reads redis and the database, nothing else, and keeps no state that matters: if it restarts, browsers reconnect in 3s and it replays the last 10s of the stream. see docs/status.md (at `image: ${IMAGES:-}nodentity-api:${TAG:-latest}`)
- off turns the per-route request limits off (docs/rate-limits.md). unset: on (at `RATE_LIMITS: ${RATE_LIMITS:-}`)
- healthy, not started: the api creates the tables (accounts included) on its way up, and the gateway reads them from its first hello on (at `api:`)
- one socket per browser, every page: a file descriptor each (see the chat's note) (at `ulimits:`)
- no host port. browsers reach this through the frontend, at /events (at `database:`)
- no host port. older docker leaks "127.0.0.1" ports to the lan. peek with: docker compose exec database psql -U nodentity (at `healthcheck:`)
- no save file. a restart loses every room's chat history and the login/signup counters. the database keeps the bio and the accounts. (at `command: redis-server --save "" --appendonly no`)
- no host port. peek with: docker compose exec redis redis-cli (at `healthcheck:`)
- minio's images are not public any more. seaweedfs `weed mini` is one process: s3 on :8333, and it creates S3_BUCKET itself. login is nodentity / nodentity-s3, the same literals api/src/s3.rs signs with when S3_ENDPOINT is off. path-style. (at `image: chrislusf/seaweedfs:4.48`)
- a 403 is the server up and asking for the signature. no answer is down. no host port. the bucket name is S3_BUCKET. (at `healthcheck:`)
- the voice sfu for the servers' voice channels: its own image (voice/Dockerfile, voice/src/voice.rs). a page brings a grant from the api, we redeem it with VOICE_SECRET (the api's own) for the person and the room, and tell the api who is in. off by default: the profile keeps a plain `up -d` and deploy.sh from creating it. turn it on with a VOICE_SECRET in .env, udp 7883 open in the firewall (docs/voice.md), then docker compose --profile voice up -d voice until then /voice is a 502 and the api answers voice joins with a 503. (at `image: ${IMAGES:-}nodentity-voice:${TAG:-latest}`)
- no ffmpeg here, only webrtc (at `pids_limit: 256`)
- off turns the per-route request limits off (docs/rate-limits.md). unset: on (at `RATE_LIMITS: ${RATE_LIMITS:-}`)
- empty: no grant can be redeemed, and every join is "voice is not open" (at `VOICE_SECRET: ${VOICE_SECRET:-}`)
- webrtc_ice at error: at warn it logs one line per stray udp packet (at `RUST_LOG: "warn,voice=info,webrtc_ice=error"`)
- all the voice packets, one port. host port must equal container port. (at `- "7883:7883/udp"`)
- 7881 (the voice websocket) stays inside. browsers reach it through the frontend, at /voice (at `volumes:`)

- `agent`: the api image as `api agent`, on every box, no profile. root (`user: "0:0"`) for the docker socket and the host's `/proc`, both read-only, with `read_only`, every capability dropped, `no-new-privileges` and 64 pids. `/proc` is bind-mounted at `/host/proc` rather than `pid: host`, which would let it signal host processes. the named volume `agent-disk` at `/disk` is there for its `statvfs`: a volume lives on docker's own filesystem, so its size is that disk's, on any host. no port; caddy reaches it at `agent:4300`. `TIMINGS_FROM` names the api processes whose endpoint timings it pulls each sample, at `<service>:9300/timings` on the default network (`docs/metrics.md`, "endpoint and call timings"), and `HEALTH_FROM` the services whose http health endpoint it asks each sample, `chat`, `events` and `voice` by default, overridable per box in `.env` (`docs/metrics.md`, "the agent"), and `COUNTS_FROM` where it reads the site counts (online, voice) each sample, the events gateway's `/online` and voice's `/health` by default, numbers only (at `agent:`)
- `api`, `chat`, `events` each also listen on `:9300` (`TIMINGS_PORT`) for the agent's `GET /timings`: unpublished, not in the Caddyfile
- the network `stats` (`nodentity_stats`): caddy's, and the monitor's from its own compose project (`monitor/beside-app.yml`). the monitor is not a service here, so no `up`, `down` or `restart` of the app reaches it; `down` leaves this network while the monitor is on it (at `networks:`)

## `Cargo.toml`

- Smaller binaries. strip runs after the link, so it saves image size, not build memory (that is CARGO_BUILD_JOBS, in deploy.sh). debug = false is already the release default; spelled out so nobody wonders. (at `[profile.release]`)

## `.dockerignore`

- rust build output (at `target`)
- not part of the rust images (at `.git`)
- host config, must not end up inside an image (at `.env`)
- the seed script's pictures (seed.sh) (at `random-media/random-pfps`)
- editing these must not invalidate COPY layers (at `docker-compose.yml`)

## `.github/workflows/images.yml`

- builds the four images (pages, api, slots-runner, voice) on github's machines on every push to main that touches what they are built from (`paths` below: the list in ./image-paths, written out by hand because a filter cannot read a file) and pushes them to ghcr.io/<owner>/nodentity-<x>:<tag>, :v<n> and :latest. the tag is the last commit that touched ./image-paths (not the push head: a push can end on a docs commit), 7 characters; deploy.sh and ship.sh name the images by the same rule, so a docs-only commit runs the images of the one before it and nothing is recreated for it. v<n> is the release: one more than the highest v<n> tag in the repo, taken by the `release` job after the images are built, put on every image, and — once all are pushed — on the commit as a git tag by the same job. an image whose sources did not change since the last release is not built again: `release` puts the new number on the one before. so v13 is a set of images that exist, and the commit they came from. a commit already tagged (a re-run) keeps its number. one run at a time (`concurrency`), so two pushes cannot both take v13. on the box, deploy.sh finds the highest v<n> reachable from its HEAD and records it after the health check: /api/health says it under `version`. `./scripts/deploy.sh --images v13` pins the set by hand. see docs/spec.md, "deploy script", and api/src/release.rs. the box then runs ./scripts/deploy.sh --pull --images and pulls those, building nothing. free: actions minutes are unlimited for a public repo, and public packages cost nothing. the runners are x86-64, so no emulation: the same dockerfiles ./scripts/deploy.sh and ./scripts/ship.sh use, built natively on 4 cores. the dependency layers are cached between runs (type=gha), so a source change is a few minutes; a Cargo.lock change rebuilds them once. the GITHUB_TOKEN pushes the packages and the tag; no personal token anywhere. packages a workflow creates take the repo's visibility, so from a public repo they are public from the first push and the box pulls without a login. (a push from a laptop with ./scripts/ship.sh makes them private instead; then: github › your profile › Packages › nodentity-x › Package settings › Change visibility.) a tag pushed with the GITHUB_TOKEN starts no other workflow, by github's rule; nothing here wants one. (at `name: images`)
- the list this filter copies: a change to it always builds, so the two cannot drift unnoticed (at `- image-paths`)
- `admin/` and `blog/` are in no image (the node builds them from its checkout), but a change there still cuts a new v<n> over the unchanged images, so live follows beta promotes it and slot-apply.sh deploys admin or blog beside the node roll (at `- admin/**`)
- one run at a time, in order: the version is counted from the tags, and the tag lands at the end of the run. a push during a run waits; a third replaces the one waiting (its commit gets no number of its own, the next run's set covers it) (at `concurrency:`)
- the names everything below uses: the image tag, the registry owner, the release (at `version:`)
- the whole history, tags included: the image tag is found by walking back to the last commit that touched the image paths, and the release by the highest tag so far (at `- uses: actions/checkout@v4`)
- github sometimes says nothing for minutes while it sends the files: 5 of 1,146 checkouts of this workflow took 137 to 401 s, all others 28 s or less. `actions/checkout` tries a fetch that fails again, but not one that hangs. so the first try is stopped after a minute and does not fail the job, and the second is the same checkout with 8 minutes, longer than any hang seen, so nothing that would still come through is stopped. a second try that fails does fail the job. the action itself throws away what a stopped try left in the folder (at `id: checkout`)
- between the two, `stop what is left of a hung checkout` ends the git of the first try. at a step's limit the runner stops only the action's node process, and its git stays, waiting in the same folder. when that git ends during the second try, it removes the `index.lock` of the second one, which then fails with `unable to write new index file`. `kill -9`, because a git that is asked nicely removes the lock too. only processes named `git*` whose folder is the workspace are stopped (at `- &stop_checkout`)
- the tag: the last commit that touched what the images are built from, 7 characters, the same rule and the same list (./image-paths) as deploy.sh and ship.sh. owner lowercased, ghcr wants that (at `- id: meta`)
- BUILD stays the commit, not the release: it is what the image was built from, and /api/health says the release from the database (api/src/release.rs), so an image that did not change between two releases is the same image under two tags (at `--build-arg "BUILD=$TAG"`)
- links the package to this repo on github; the version is on the image for `docker image inspect` (at `--label`)
- the build cache is only a help for the next build, so its upload holds a release for a minute at most: each image is pushed by a build with no `cache-to`, then another build with nothing left to do uploads the cache, stopped after 60 s by `timeout` (a cold cache has taken 32 s), and its failure is ignored. buildkit's own `timeout` on `cache-to` is not enough: for `type=gha` it only limits how long a request is retried after a 429, not an upload that is stuck, and `ignore-error` does not cover a cache that cannot be set up (buildkit v0.35.2). after an upload that was cut off, a build that finds a piece missing builds that piece again. reading the cache (`cache-from`) is part of every build here, also of the first one (at `keep the pages cache` and `build()`)
- the git tag, last: only once all four images are in the registry under v<n>, so the tag never names a release that is not there. a failed image leaves no tag, and the next run takes the same number again, over the half-pushed set (at `release:`)
- before anything is published, `refuse an old commit` fetches main and the tags (up to 4 tries of 30 s) and stops the job when the run's commit is not on main, when a later release already includes it, or when it does not include the newest release on main (a branch commit that was just merged): a re-run of an old run would otherwise get the next number, and beta and live follow the highest number. a commit no release includes yet still releases, also while newer merges wait, and a re-run of the newest release keeps its number. to go back to an older version, deploy that version; do not re-run its images run. github re-runs a run with the workflow file of its own commit, so runs from before this check do not have it, and github lets a run be re-run for 30 days (at `- name: refuse an old commit`)
- it starts only when both image jobs succeeded: a job stopped by its time limit counts as cancelled, not failed (at `needs: [rust, pages]`)
- the registry can be a moment late: it has answered "unknown" for a tag 0.26 s after taking it (the run of #1340). so `again` tries each registry and git call of the `publish` step up to 5 times, 2, 4, 8 and 16 s apart, each cut off after 60 s. once the step is 5 minutes old a failed call is not tried again, so the step ends within about 13 of the job's 20 minutes. then it fails with `gave up after`, which names the call. a push that is tried again sends the same thing, and the version tag is never forced, so a number someone else took fails the run (at `again()`)
- `v<n>` has to read back as the very image that was just pushed (`shows`): a run that stopped halfway can have left older code under the same number. the commit tag and `latest` are then set from that image's digest, not from `v<n>`, and only once all the images passed (at `stamp()` and `retag()`)
- the image jobs try the login 5 times and fetch the builder's own image from docker hub before starting it, up to 3 times, 60 s each; starting it is one more try, and `start images` waits 240 s for it. (at `log in to the registry`, `warm` and `fetch the builder`)
- an image is built first and pushed after, in two builds with the same arguments. the first pushes nothing, so the limits of the two can differ. the second has nothing left to build, so it is only the upload: it is stopped after 150 s and tried again, 3 tries in all, 2 and 4 s apart. buildkit itself tries again only when the registry answers with an error or drops the connection, not when it says nothing: the pages upload of run 51988988331 was silent for 622 s and then took 2 s. of about 1,800 uploads no other was longer than 124.5 s, and nearly all took 2 to 3 s, so 150 s stops none that would still come through. every try pushes by digest, and only the digest of a try that ended well is handed to `release`, so one version never gets two contents (at `build()`, `build the pages` and `push the pages`)
- the first build has a limit too, because it downloads the base images: in run 53119792814 one layer of the node image came at 0.23 MB/s, the pages took 942 s, and every release behind it waited. the pages build is stopped after 300 s, the api, slots-runner and voice images after 240 s, and each is tried once more 2 s later. the longest of 855 pages builds that were not held up by a download took 236 s (a slow machine), and of 353 rust runs none needed more than 131 s for its images, a build without a cache among them. stopped is `docker buildx build` itself, by `timeout`, so buildkit drops the slow connection and the second try opens a new one. a limit on the step would end only the step's own program and leave the build, with its slow download, running (at `build()` and `build the pages`)
- the rust image that compiles is fetched by `warm` while the cargo cache is read: stopped after 90 s and tried once more (the longest of 100 took under 30 s). `compile` waits for that, up to 200 s, before it starts a container, because docker shares one download between everybody who asks for the same image, and a container that waited for the slow one would keep it going (at `warm` and `compile`)
- `compile` stops 600 s after it starts, the wait and both programs together. the longest of 353 took 340 s, and with nothing kept the api took 286 s and voice 114 s. it has no second try: what was compiled is saved also after a failure, and the next run goes on from there. only a build with nothing kept on a machine half as fast would not fit. `--init` is there for the stop: without it cargo is the first process of its container, which ignores the signal, and it would go on writing to `target` while that is saved (at `compile`)
- all of it fits: the wait of the step `images` is 1280 s (240 for the builder, the 2 builds, the 3 uploads, the cache), the `rust` job stops after 30 minutes and the `pages` job after 27. `test/fleet/workflow-timeouts-test.sh` adds it up (at `start images` and `images`)
- whether the pages were built, and which version they were compared with, is said by the pages job, not the rust job: each asks the registry for itself, and one bad answer made them disagree. the two answers have to come from the same job: "re-run failed jobs" runs one job again, and it can find a newer release than the other did (at `BUILT_PAGES` and `BASE_PAGES`)

## `.github/workflows/api-check.yml`

- runs the api and admin api tests on pull requests and pushes to main that touch `api/`, `admin/api/`, the cargo files, `scripts/admin.sh`, a file elsewhere that these tests read, or the check itself. a newer push to a pull request cancels its older run. read only, no secrets: every password in it belongs to a database that is gone when the job ends
- `api`: in the image the api is built in (`rust:1-bookworm`), with the ffmpeg and poppler of the same debian as the live image, and `postgres:17-alpine` and `redis:7-alpine` as in `docker-compose.yml`. first the tests that need nothing, then the `#[ignore]` ones, which need postgres and redis
- `admin`: makes the tables from `api/migrations` and the roles with `scripts/admin.sh role`, so the grants are the real ones, then runs every test
- `test/ci/api-tests.sh api plain`, `api services` and `admin` run the same parts by hand; it names the variables it misses
- `test/ci/api-skip.txt`: the tests that do not run there, one per line: crate, full test name, reason. a name that no longer exists fails the check, and the run's summary on github lists what was skipped
- no `cargo fmt` (`docs/rolling-deploys.md`) and no clippy, which has old warnings in both crates
- `test/ci/check-paths.test.mjs`, the last step here, one of the last in `frontend-check.yml` and the last in the blog pages job of `admin-blog-check.yml`: collects the files the tests of `api/`, `frontend/`, `admin/` and `blog/` read outside their own folder and fails when one is missing from the `paths` of its check, with the path to add and where. each workflow gives its own name (`node test/ci/check-paths.test.mjs api-check`, without `--test`, which would take the name for a file) and judges only its own list, so a path missing from one list does not turn the other check red; a name it does not know fails. by hand: `node --test test/ci/check-paths.test.mjs` judges every list, under a second, no install. it reads the test text, so a test writes the whole path from the top of the repo (`read("fleet/hub.yml")`); a test that leaves its folder without naming any file fails too
- `scripts/kept-images.sh`, `admin/docker-compose.yml` (both used by `scripts/admin.sh role`) and `voice/Cargo.toml` (in the same cargo workspace) are on the list of `api-check` by hand, and `Cargo.toml` on that of `admin-blog-check` (its `exclude` line keeps `admin/api` and `blog/api` out of the root workspace): the jobs need them, no test names them
- what it does not cover: a folder a test walks beside files it names, and what a workflow step or `npm run lint` reads by itself. so `frontend/tests/word-guard.test.ts` reads every file in the repo and the lint step `no-box-shadow.sh` reads all of `api/src`, but `frontend-check` starts only for the files on its list

## `.github/workflows/frontend-check.yml`

- lint, types and the unit tests of `frontend/`, on pull requests and pushes to main that touch `frontend/` or a file elsewhere that these tests read. a newer push to a pull request cancels its older run; a run on main finishes
- the unit tests take nearly all of the time (4 minutes on 2026-12-22, 11 to 14 on 2027-01-01, when three runs were cut at the limit of 15), so they run in parts, side by side on machines of their own (`parts`). `TEST_PART=2/3 npm test` in `frontend/` runs the second of three parts; without it `npm test` runs all. node sorts the files by name and deals them out in turn (`--test-shard`), so a new file is in exactly one part without a list to keep (at `TEST_PART`)
- when the parts come near 10 minutes, add a number to `part: [1, 2, 3]`; nothing else changes. that does not split a file: a file that is too long for one part runs in shares (next lines). each part takes one of the 20 machines all workflows share, the release builds too, so not more than needed (at `matrix:`)
- the cases of the late windows are in `frontend/tests/late-window.cases.ts`, a name the unit list does not pick up. `late-window-1.test.ts` and its numbered siblings hold one line each, which loads that file, and each runs its share: the cases are dealt out in turn, in the order they are registered, to as many shares as there are such files. so a new case goes into `late-window.cases.ts` and lands in a share by itself (at `dealer()` in `frontend/tests/shares.ts`)
- to run one case: `node --test --experimental-strip-types --test-name-pattern='<words of its name>' tests/late-window.cases.ts` in `frontend/`. run directly like this, the file is not shared out and has all its cases
- when a share takes longer than about 45 seconds there, copy one of the numbered files to the next number; nothing else changes. a case must stand alone, because its neighbours change with the number of files
- a last share file that is deleted loses nothing: the others take its cases. a gap in the numbers, a second file for one number, a share file with other content, none at all, a case file that takes `test` from `node:test`, or a `late-window.test.ts` beside `late-window.cases.ts` (kept when a merge said "modify/delete": move its new cases into the case file and delete it) turns `frontend/tests/shares.test.ts` red, and two cases with one name turn the second one red
- a red part does not stop the others, so one run shows every red test, unless lint or types fail: then the unit tests of part 1 do not run (at `fail-fast: false`)
- lint, types and the two checks at the end run in part 1 only (at `matrix.part == 1`)
- `test` is the name pull requests show for the whole check. it is red when a part failed or was cut at its limit, which GitHub counts as cancelled, and does not start when a newer push cancels the run (at `if: ${{ !cancelled() }}`)
- `test/ci/frontend-parts.test.mjs` runs the real step once per part over empty files with the names of all test files, and over some added ones, and fails unless each ran exactly once and a red test makes its part red. by hand: `node --test test/ci/frontend-parts.test.mjs`, a few seconds, no install

## shell comments inside YAML

- `.github/workflows/images.yml`, in a shell block: already there (a re-run): fine on this commit, wrong on another
- `.github/workflows/images.yml`, in a shell block: an empty list would make `git log -1 --` plain HEAD, a tag deploy.sh never asks for
- `.github/workflows/images.yml`, in a shell block: the release: the v<n> already on this commit (a re-run keeps its number), else one
- `.github/workflows/images.yml`, in a shell block: more than the highest anywhere in the repo (a number taken on another branch stays taken)
- `docker-compose.yml`, in a shell block: 825 days and serverAuth: the most apple devices will accept if you ever trust it by hand

## `test/voice-spike.js`

Voice spike (voice/src/voice.rs): two browsers hear each other through `voice`. A and B
join spike/lounge, each offering one sendrecv m-line (the fake mic) and 15 recvonly ones; each
hears the other on the m-line the seats frame names, and getStats shows those packets growing.
C comes and goes without anyone renegotiating (negotiationneeded and signalingState are
counted), and A and B keep hearing each other while their seats frames show C come and go.
Closing B's browser frees B's seat: A's seats frame drops it and the next comer sits there.
Not in scripts/test.sh. Run a server first, then:
  VOICE_DEV_OPEN=1 PUBLIC_IP=127.0.0.1 cargo run -p voice
  node test/voice-spike.js            (VOICE_URL=ws://127.0.0.1:7881/ws by default)
A server without VOICE_DEV_OPEN turns the join away and this fails with 'voice is not open'.

## `test/voice-video.js`

Video in voice (voice/src/voice.rs, docs/voice.md): three headless chromes with fake devices
(a beeping mic, the moving test picture) in one voice room of a `voice` started with
VOICE_DEV_OPEN=1. Each joins with the page's offer (1 sendrecv mic + 15 recvonly audio), then:
A and B turn their cameras on (a new sendonly VP8 m-line, offered again with its mid named
`camera`), and every one of A, B and C gets the others' audio and video with frames decoding,
each picture on the mid its seats frame names; A shares its screen mid-call (a second sendonly
line named `screen`) and B and C decode it next to A's camera, at the screen's size; A's camera
goes off (its line inactive) and the others' seats frames drop it while the screen keeps
going; B's mute and deafen show in A's seats frame; C leaves and the rest go on. How long a
new viewer waits for its first picture (the PLI on subscribe) is printed and kept under 3s.
Not in scripts/test.sh: it needs its own voice server. Run one first, then this:
  VOICE_DEV_OPEN=1 PUBLIC_IP=127.0.0.1 VOICE_WS_PORT=17881 VOICE_UDP_PORT=17883 cargo run -p voice
  VOICE_URL=ws://127.0.0.1:17881/ws node test/voice-video.js

## `test/voice.js`

Voice channels (api/src/voice.rs, voice/src/voice.rs). Two parts.
The api part always runs: a voice channel is made (kind voice in the room and on the channel
fact; a kind that is neither 400), it is no chat (its socket and its search say `no such
channel`), the voice power is reached like any other (a roles holder cannot hand it out, the
owner can), and the join route's answers: nobody 401, not a member 403, a channel that is not
there or kept from you 404, a text channel 400, a member gets a 64-hex grant for /voice good for
30s (a stack with no VOICE_SECRET answers it 503 `voice is off` instead), and the internal
redeem route is a 404 from outside. Locally it also writes who is in voice
straight into redis (as the voice server's calls would) for `already in voice` 409, `channel
full` 409 (the owner never kept out) and the room's `voice`, which hides a channel you cannot see.
The voice server part runs only with VOICE=1, against a stack started with `--profile voice` and
a VOICE_SECRET: two logins join through grants and hear each other, a watcher of group:<name>
on /events hears `voice` for both, the room shows them, a grant used once is `bad grant` the
second time, and a closed page is `voice_left` within 20s.
Run through ./scripts/test.sh (VOICE=1 ./scripts/test.sh voice for both parts), or:
BASE_URL=https://<ip> [LOCAL=1] [VOICE=1] node voice.js
The local-only and voice-only steps say SKIP when they cannot run, not PASS.
