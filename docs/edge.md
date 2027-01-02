# edge and data node

Two machines run the site.

| machine | where | runs | keeps |
| --- | --- | --- | --- |
| **edge**: the edge machine, `<edge ip>` | a data center | caddy (TLS, routing), nginx edge cache, fleet, voice, stats, agent | nothing that matters: pages, caches, stats history, backups of the node |
| **data node**: the home machine | home | api ×3, chat, events, postgres, redis, seaweedfs (s3), agent, node-ctl | every account, chat, upload |

They talk over WireGuard `10.66.7.0/24`: the edge is `10.66.7.1` (`wg0`, udp 51820), the node
dials out to it (`wg-slop`, keepalive 25 s, `wg-quick@wg-slop` enabled at boot). The home router
forwards nothing.

```
browser ─ Cloudflare ─ edge caddy :443 ─┬─ signed-out GET /api/* ─ nginx cache ─ caddy :8081 ─┐
                                        ├─ everything else (api, chat, events) ───────────────┤─ wg ─ home
                                        └─ /voice ─ voice (on the edge)                      ┘
```

## files

- `fleet/edge.yml`: the edge overlay. `COMPOSE_FILE=docker-compose.yml:fleet/hub.yml:fleet/edge.yml`.
  database, redis, s3, api, chat and events are in the inactive `core` profile, fleet
  reads the node's postgres and redis at `CORE_IP`, voice reaches the api through caddy's
  internal `:8081` (voice's own redeem, attached, left and beat, the ones with no forwarding headers, go on
  without `X-Forwarded-For`, which the api refuses on them). voice listens on `10.66.7.1:7881` too, so the node's api reaches it at `VOICE_URL`.
  `FLEET_SCALE_REALTIME=1`, because the edge has no chat or events of its own.
  `FLEET_HUB_HAS_SERVICES=0` for the same reason: fleet counts the edge's own api, chat and events as down
  without asking for them, so only the node is checked. To run an api on the edge by hand (`--profile core`), put
  `FLEET_HUB_HAS_SERVICES=1` in `.env` and `docker compose up -d --no-deps fleet` first, or fleet never routes to it.
- `frontend/Caddyfile.edge`: the edge's caddy. `scripts/deploy.sh` picks it when `COMPOSE_FILE` has
  `fleet/edge.yml`.
- `frontend/edge-cache/default.conf`: nginx in front of caddy `:8081` for signed-out reads. The directory is
  mounted (not the file), so after a `git pull` nginx sees the new file and `nginx -s reload` is enough.
- `frontend/maintenance.html`: the page shown while the node is away.
- `fleet/node-core.yml`: added by `scripts/node.sh` when the node runs database, redis or s3. the
  apps use the local `database`, `redis` and `s3`, and postgres and redis are published on the
  node's tunnel address for the edge's fleet.
- `scripts/backup-pull.sh`: the edge pulls a backup from the node every night.
- `scripts/node-host.sh`: once on the node. lid close and sleep do nothing, and docker keeps its
  data in `/home/docker`.

## edge cache

Caddy sends a request to nginx only when it is a `GET`/`HEAD` with no `login=` or `board_poster=` cookie and no
`Authorization` header; nginx bypasses those itself too. nginx decides *whether* to keep an answer from the
api's `Cache-Control`, and decides *how long* itself, so a takedown is gone from the edge within its TTL
without any purge (nginx has no purge, and the api on the node cannot reach it):

- kept only when `Cache-Control` has `s-maxage` above 0, or `public` with `max-age` above 0, and no
  `private`, `no-store` or `no-cache`, and the answer has no `Set-Cookie`. Only `200`s are kept; a 404 after a
  takedown is never kept and never answered from an old copy (no background update).
- lists, 5 s: `/api/boards`, `/api/boards/...` (catalogues, archives, thread pages), `/api/board-threads`, `/api/feed`,
  `/api/explore`, `/api/groups`, `/api/groups/<group>`, `/api/groups/trending`, `/api/users/<name>`,
  `/api/config/turnstile`, `/api/oauth/providers`.
- everything else under `/api` (chat pictures and thumbs, videos, avatars, emotes, about files, cards), 60 s, then
  revalidated with `If-None-Match` where the api sends an `ETag`.
- a small picture (`?thumb=`) that is not made within 250 ms is answered with the full one, `public, max-age=0, s-maxage=60`
  and no `ETag`: no browser uses it again, and the edge holds it for its 60 s and then has to fetch the small one, which is made
  meanwhile (`new_thumb` in `chat_images.rs`). Not `no-store`: without a copy at the edge every visitor of a new board reaches
  the api (100 new cards, 60 visitors in 15 s: 2.7 GB and refused answers instead of 33 MB). A picture that never gets a small
  one (small already, moving, broken) keeps the usual headers.
- never: anything `private`/`no-store`, anything with `Set-Cookie`, any write, DMs, private groups,
  admin, stats. The api answers `private, no-store` to anything that sets no `Cache-Control` (`media::no_store_by_default`).

The browser still gets the api's own `Cache-Control`. Cloudflare caches no `/api/*` (only DNS can be changed there),
so the edge is the only shared cache. A stale copy is served only while the node is down or for the moment a refetch
is in flight. Caddy retries its dial to nginx for 5 s, so recreating `cache` drops nothing.

Every answer through nginx has `X-Edge-Cache: HIT|MISS|EXPIRED|STALE|UPDATING|BYPASS`. A cached
answer never crosses the tunnel.

Every promote and rollback that names `cache` applies `frontend/edge-cache/default.conf` with
`./scripts/deploy.sh cache`, after the node roll (`deploy.sh --pull` does the same when the file changed). By hand it
is the same command. It:

- runs `nginx -t`, in the running container, or in a one-off one when the container settings in `fleet/edge.yml`
  changed. A file nginx rejects stops there, and nginx goes on with the settings it has.
- runs `docker compose up -d --no-deps cache`, which recreates a container whose settings changed.
- reloads nginx, unless it runs this file already. nginx cannot say what it loaded, so after a reload that took, the
  checksum of the files and the ids and start times of nginx's processes go to `/run/edge-cache.loaded` in the
  container. Anything else that loads settings (a reload by hand, a restart) starts other processes, so the note no
  longer fits and the next run reloads. The first run on a new container always reloads once.
- recreates the container when nginx kept its old processes 10 seconds after the reload. That happens for a change
  nginx takes only on a start, such as `levels` in `proxy_cache_path`.
- fails when nginx does not answer `/edge-health` on 8080 afterwards.
- changes nothing when the runner stops the run within 5 minutes.

A cache step that fails does not hold back the roll, admin or blog. The run then ends with `the main deploy is done but
cache did not deploy` and counts as failed, since live would otherwise read as deployed on settings nobody runs. The
next promote tries again.

`test/edge/edge-config-test.sh` runs caddy, nginx and a fake api in docker and checks all of this
(`edge-config-check` in CI). `test/edge/cache-reload-test.sh` checks the promote's cache step against a real nginx.

Check it:

```
curl -sI https://nodentity.xyz/api/users/<name> | grep -i -e x-edge-cache -e cache-control   # MISS, then HIT
curl -sI -H 'Cookie: login=<64 hex>' https://nodentity.xyz/api/users/<name> | grep -i -e x-edge-cache -e cache-control   # no header, private
```

## share cards (link previews)

Every page the edge serves from `/srv` is `og-shell.html`: `index.html` with its `<title>nodentity</title>`
swapped at build time (`frontend/scripts/share-shell.ts`) for a caddy template action, delimiters `[[og` `]]`:

```
[[og httpInclude (print "/api/og/head" .OriginalReq.URL.EscapedPath)]]
```

Caddy (`share_head` in `frontend/Caddyfile.edge`) asks itself for `/api/og/head/<path>`, which goes
without cookies to nginx (cached 5 min, `s-maxage=300`) and on to the api (`api/src/share.rs`).

That inside call comes from `127.0.0.1`, so the visitor's address travels in `CF-Connecting-IP`. For every request
that is not such a call, the `request_header` line at the top of `:443` writes the address caddy resolved (`{client_ip}`)
into it, so a page head is counted for the same address as every other route.

The api answers the `<title>`, description, Open Graph and Twitter tags:

- `/groups/<name>`: `join <title>` (`join <title> · nodentity` in `<title>`), the about cut to 150
  (or `<n> members`, `1 member`), theme-color, and `/api/og/groups/<name>.<png|jpg>?v=<hash>` (png when
  the group has no icon and no banner, jpg otherwise). With no
  title the name loses its `-<tag>` suffix. A private, adult or
  missing group gets the site card, word for word, so nothing about it leaks.
  The url and image use the group's current slug. An old slug (`group_slugs`) gets a 301 to
  `/groups/<slug>` with the rest of the path and the query kept: `@group_page` in the Caddyfile
  sends every `/groups/*` page through the head first and passes anything but a 2xx straight on.
- `/about-me/<name>`: the picture alone. The head is `<title>`, canonical, `og:type`, `og:url`, `og:image`
  (`/api/og/about/<name>.<png|jpg>?v=<hash of the name and avatar>`, png only for the centred card with no
  avatar) with its type, width and height,
  `twitter:card summary_large_image` and `twitter:image`; no `og:title`, `og:description`, `og:site_name`,
  `twitter:title`, `twitter:description` or description, so Discord draws the image with no words (Discord
  only reads `<title>` together with `<meta name="description">`, so the tab title alone adds none). The card is a picture of the
  published page (`api/src/share/about.rs`): the page colour `#0f1115` with the primary glow at the top, the grid
  1152 px wide (24 px in from each side, square cells, gap 8, or 4 at 32 columns) drawn from the layout json in
  view mode, block shape, dark theme, cut at 630 px; then a 0 to 70% black fade over the bottom 160 px with the
  profile picture as a 72 px circle (4 px ring in the page colour) 40 px in from the left and the foot, and the name
  in Geist Bold 44 px, white, 16 px to its right. Only the pictures of blocks that reach the card are read from s3.
  `?v=` is a hash of the published layout (columns and blocks) and the avatar, so a publish refreshes the embed;
  the png is kept in memory under that hash. With nothing published (no blocks left once blank ones are dropped)
  the card is the centred one: `#0f1115`, a black fade from 0 to 55% over the
  bottom 40%, the profile picture (else the generated face) as a 280 px circle at y 280 with a 6 px ring, and the name
  in Geist Bold 64 px centred 56 px above the foot.
- `/board/<slug>`: `/<slug>/ on nodentity` (`/<slug>/ on nodentity (new board)` with no threads), the
  description, category, thread and post counts and the latest subject (`Latest: “…”`) cut to 150,
  theme-color in the board colour, and `/api/og/board/<slug>.<png|jpg>?v=<hash>` (jpg when a recent
  thread has a picture, png otherwise). The hash covers `BOARD_RENDER`, the board's words, hue, counts
  and its 4 recent threads. An archived or missing board gets the site card word for word.
- `/board/<board>/<thread>`: og:title `<subject> — /<board>/`, og:description the opening post cut to 180 (`a thread on
  /<board>/` when it has no words), theme-color the board colour, and
  `/api/og/threads/<board>/<thread>.<png|jpg>?v=<hash>` (jpg when the lead image or video poster is shown, png
  otherwise). A thread on an archived board, a thread a mod archived (`archive_reason = 'admin'`) and a missing or
  deleted thread get the site card, word for word.
- `/board/<board>/<thread>/<number>`: one comment (`share/post.rs`). og:title `<who> on “<subject>” — /<board>/`, where
  who is `anonymous` unless it was posted under an account, og:description its words cut to 180, or what it has when
  there are none (`2 pictures`, `a video`, `a file`, `a voice message`), theme-color the board colour, and
  `/api/og/threads/<board>/<thread>/<number>.<png|jpg>?v=<hash>`. The number of the opening post, of a deleted comment,
  of one in another thread, or of none gets the thread's own tags. Where the thread gets the site card, so does it.
  The page itself turns this address into `/board/<board>/<thread>#p<number>` (`infra/post-link.ts`).
- anything else: the site card: `nodentity`, the description, theme-color `#4f8bff` and
  `/api/og/site.jpg?v=<hash>`. The hash covers `SITE_RENDER` and the live numbers drawn on it.

Every value is HTML-escaped, and `[ ] { }` too, because caddy runs the included head as a template.
When the api is down or refuses (429), nginx serves its last copy of the head if it has one
(`proxy_cache_use_stale ... http_429 http_5xx`). With no copy it answers `<title>nodentity</title>` (`@no_head`), and that
answer also runs `.RespHeader.Set "Cache-Control" "no-store"` in caddy's template, so the page without its card
is never kept by Cloudflare or Discord. If even that fails caddy serves the plain `index.html` (`@shell_unshared`),
so the page always loads.

The cards are 1200x630, drawn by resvg with Geist Bold, SemiBold and Medium (`api/src/share/`, OFL).

The site card (`site_svg`, on its own so it is easy to swap): `#0f1115`, the pixel face wall from
`bury::wall` (seed `nodentity`, 170 px faces outlined in the base colour) at 42% under a left-to-right
fade of the base colour, a blue glow, the mascot (`share/mascot.png`, a copy of `frontend/public/icon-512.png`)
at its native 512 px on the right, bottom aligned, drawn with `optimizeSpeed` so the pixels stay sharp.
On the left: `nodentity` (Geist Bold up to 136 px), `join, no account needed` in light blue, the live
totals (`1,234 threads · 9,876 posts`), `newest thread` with the board as a `/<slug>/` pill in the
board colour (`hsl(hue 55% 62%)`, black or white text) and the subject cut to 8 words and the column
width, and `nodentity.xyz`. A strip of eight board colours runs along the foot. The live numbers count
threads and their replies on boards and threads that are not archived; the newest thread is the most
recent such thread. They are read at most every 15 min per api, in a background task that the first
head or site image after that starts (one at a time); requests never wait for it and use whatever
numbers are held, so the first card after a start has none. A failed or slow read (over 2 s) is retried
after a minute and the last good numbers stay. With no numbers the name and the invite line sit in the middle.

Thread cards (`share/thread.rs`, `thread_svg`): a 4chan opening post on the board colour (`hsl(hue 75% 58%)`) with the
site hatch, a pale copy of the site icon at 42% peeking over the top right, a `/<board>/` tab and `No.<op>` over a 12
px ink frame filled with `hsl(hue 100% 91%)`. Inside, on the left, a 410 px square, 20 px from the top, left and foot
of the frame: the lead image or video poster when it is public and not nsfw or graphic, else a bury. It is drawn from
the stored original (the 320 px thumbnail is too small and only stands in when the original can't be read). To its
right: the file line, the subject (Geist Bold 44, shrunk to 38 to stay on one line, else two lines), the name and date
line (without the number when it does not fit), up to five wrapped lines of the post (four under a two-line subject),
then a bury for each of the last three replies and `nodentity` with the site icon. No reply or image counts are drawn,
in the head either. A bury comes from the account name, so an anonymous post never gets its poster's own: its bury is
picked from the post number. Only a post made under an account shows that account's bury and its name in place of
`Anonymous`. `THREAD_RENDER` is in the `?v=` hash with everything drawn, so a new face or a new lead changes the url.

Comment cards (`share/post.rs`, `post_svg`): the same sheet as the thread card, with the comment's own number, name, date,
words and first public picture or video poster, by the same rules for nsfw, graphic and removed ones. A picture without
words is drawn wide, short words are drawn larger, and a file or a voice message without words is named in their place.

Group cards (`group_svg`): the banner or the face banner in the group colour, the icon or face, the
name, the exact member count and the about; a join or leave changes the url, and the new card draws in
well under a second. `GROUP_RENDER` is in the group `?v=` hash; bump it when
the group card changes so Discord refetches.

Board cards (`board_svg`): the board colour with the site hatch and the site girl at 42% on the right
under a 18% wash of the board tint, the site icon top right, `/<slug>/` on an ink box (150, 132 or 110 px
by length, shrunk then cut to fit), the description, and an ink box with the category and counts. Below
on ink: `RECENT THREADS`, the board url, and up to 4 tiles of the newest bumped threads (sunk last): the
thread's lead picture (only a public picture that is not nsfw, graphic or removed) with an `IMG` tag, or
a bury on hatched stripes. A bury on an anonymous thread is seeded by `<slug>/<thread number>`, never the
poster; only a thread posted under an account shows that account's bury. With no threads the strip is
one dashed box: the board's bury (seed `/<slug>/`), `No threads yet` and the counts. `BOARD_RENDER` is in
the `?v=` hash; bump it when the board card changes.

Images (`/api/og/site.<png|jpg>`, `/api/og/groups/<name>.<png|jpg>`, `/api/og/about/<name>.<png|jpg>`, `/api/og/board/<slug>.<png|jpg>`, `/api/og/threads/<board>/<thread>.<png|jpg>`, `/api/og/threads/<board>/<thread>/<number>.<png|jpg>`):

- the extension picks the format, and the card is always sent in it, so `Content-Type` and the head's
  `og:image:type` agree. png is written at the best compression with adaptive filters; jpeg starts at
  quality 85 and drops to 75, 65 or 55 only when over 150 KB. The head points at the format that is
  smaller for that kind of card. Old `.png` links keep working.
- `?v=` equal to the card's current hash: `public, max-age=3600, s-maxage=3600`. Missing or old `?v=`:
  `public, max-age=300, s-maxage=300`, with the current card. ETag and 304 either way. Nothing is cached
  for longer, because a group can go private, a profile can lose its tick and a thread can be archived.
- at most two draw at once (`RENDERING`), off the async threads. Each api keeps 96 drawn cards for 10 min
  by hash, and the last good card per card name (with its pictures, so a changed picture is never
  shown from it). When no draw slot frees up in 3 s, the draw fails, or postgres fails, the answer is
  that last good card, else the last site card, with `public, max-age=60, s-maxage=60`; 503 only
  when neither exists yet. The last site card is never pushed out. A private, adult or missing group
  or profile gets the site card.
- when a picture the hash expects can't be read (an icon, banner, avatar or a page block's file), the
  card is drawn without it and sent with the 60 s cache, under its own ETag, and kept nowhere; a last good
  card with the same hash is sent instead when there is one.
- limited to 30 a minute per address (`share-card` in `ratelimit.rs`).

Render every card from sample art, and see sizes and timings:

```
cd api && OG_OUT=/tmp/og-report/after cargo test write_sample_cards -- --ignored --nocapture
```

Check a live page as Discord, Twitter, Slack, Telegram and Facebook see it, then its image:

```
scripts/og-check.sh https://nodentity.xyz / /groups/<name> /about-me/<name>
```

Check it:

```
curl -s -A 'Discordbot/2.0' https://nodentity.xyz/groups/<name> | grep -e '<title' -e 'og:' -e 'twitter:'
```

## routes after a caddy reload

The edge runs no api, chat or events. fleet pushes the node's instances into caddy, and a caddy reload brings the
Caddyfile's own upstreams back until fleet pushes again. So in `Caddyfile.edge` every api, chat and events route lists
the node first (`{$CORE_IP:10.66.7.2}`: api `:4000 :4012 :4013`, chat `:4100`, events `:4101`) before the hub dial fleet
looks for (`api:4000`, `chat:4100`, `events:4100`), with `lb_policy first`, a 1 s dial timeout and 5 s of retries
(`node_first`). `deploy.sh` also `POST /hub/kick`s fleet after every reload, and on an api deploy reloads caddy before it
recreates fleet, so the push is immediate.

Every change fleet pushes is a reload too, and a request can still land on the settings being replaced for some
milliseconds. Caddy cuts off the health checks those settings had on the way and counts each as failed. With caddy's
default of 1 failed check, all three apis were then down there, and the visitor got the 56-byte maintenance 503 at once,
without the retries (seen live on 2026-12-22 at 12:57:09 UTC: one reload, 20 ms into a routine check). So fleet sets
`"fails": 2` in the active checks: one cut-off check takes nothing out. The new settings start with every api usable.
The price: an api that hangs gets visitors for about 6 s instead of 5, one that answers errors for 5 s instead of 2 (with
caddy alone, while fleet is down, a hung one for 10 s instead of 4). A dead one is skipped at once either way.

What stays open: caddy never forgets a lone failed check while the same settings run, so an api that failed one check
earlier and is cut off later is out in the old settings for those milliseconds. It takes that on every api at once to
answer a 503. And it needs caddy 2.11.6 or newer: 2.8 to 2.11.4 know `fails` but count per address over all routes and
reloads, so two reloads close together can still answer a few. Older than 2.8 refuses fleet's whole push.
`test/fleet/reload-test.py` makes both kinds of reload (one during a routine check, two back to back) under load.

A reload also opens a new listener on `:443` and closes the old one. By default Linux resets every connection that is
still opening on the old one, and Cloudflare shows the visitor a 525. So `fleet/edge.yml` sets
`net.ipv4.tcp_migrate_req=1` on `frontend`, which hands those connections to the new listener. It needs Linux 5.14 or
newer: on an older one the container does not start. The setting belongs to the container, not to the machine, and a
change to it recreates the container. A promote does not do that by itself; `deploy.sh stats`, a full `deploy.sh` and a
changed `Caddyfile.edge` do, and the site is away for half a second, or up to 11 when a visitor's request is still
running. `test/edge/handshake-test.sh` counts the lost connections with and without it.

The setting does nothing for connections that are already open. At every change caddy closes the ones that are idle at
that moment, and a request already on its way gets no answer. With HTTP/2 caddy says which requests it did not take, so
the other side can safely send them again; with HTTP/1.1 the connection just closes. The same test prints both counts.

When fleet starts without its state (`fleet.json` is missing, unreadable or doesn't parse), the hub dials would be the
only routes it knows, and nothing listens there. So with `FLEET_HUB_HAS_SERVICES=0` it first reads caddy's routes: every
dial on a trusted paired node's address and service port counts as registered and healthy, as it would from a good file.
From there the usual checks decide: a node that is really down is out after 3 failed checks and the maintenance page
comes on, and the node's own registration replaces what was taken back. Until caddy has answered and each route taken
back has passed a check or failed 3, fleet pushes no routes, starts no roll (409) and leaves the maintenance flag alone.
It waits about 20 s at most, and stops waiting for caddy as soon as no node's agent answers. The file
says `"lost": true` until then, so a second restart in between does the same.

## maintenance page

fleet health-checks the node's api every 5 s. When no api is healthy anywhere it writes
`/maint/down` (`MAINT_FLAG`), and caddy serves `frontend/maintenance.html` as `503` with
`Retry-After: 30` and `no-store` for every page, `{"error": ...}` 503 for `/api/*`. When an api is
healthy again fleet removes the flag and the site is back by itself. A request that fails on the
way (502/503/504) gets the same page, so it shows even before the flag.

## stats

The node's agent pushes its samples to the edge's monitor (`PUSH_URL=http://10.66.7.1:3003/push`,
bearer = the node's ops token) every 15 s. Each push measures the link:

- `network`: half the round trip of the push, minus the monitor's own time
- `server`: the node's api answering `/api/health` locally, no network in it
- `data … old`: how old the newest sample was when it arrived, clock offset taken out

They are the **link to the edge** chart on the node's Host tab of https://stats.nodentity.xyz. A
machine that pushes isn't pulled; one that stops pushing for 45 s is pulled again, and after
`DOWN_AFTER` failed pulls it shows `agent DOWN`. No webhook alerts.

## ssh to the home machine from the edge

```
ssh <user>@<edge ip>
ssh thinkpad            # the home machine, over the tunnel
```

`thinkpad` is a name in the edge's `~/.ssh/config` for the home machine's tunnel address. `deploy.sh`
(`NODE_PAGES_SSH`) and `backup-pull.sh` (`SLOP_BACKUP_HOST`) use it when nothing else is set, and so do the commands
below. The home machine takes connections only from the edge, over the tunnel.

## backups

`slop-backup.timer` on the edge (03:17 America/Chicago, `systemctl list-timers slop-backup.timer`)
runs `scripts/backup-pull.sh` as the edge's own login. It pulls `nodentity.dump`, `debug.dump`, `blog.dump` (pg_dump `-Fc`), `s3/` (the uploaded files) and `admin-audit.tar.gz` into `/srv/backups/<date>`, keeps
14 days, `/srv/backups/latest` is the newest. The `debug` and `blog` databases are skipped only when the node
answers that they do not exist. When the question itself fails three times, 10 seconds apart, the run fails and
`latest` stays where it was. `test/edge/backup-dbs-test.sh` checks this.

`s3/` is one `tar.gz` of the storage's `/data`, cut into pieces of about 1 MB: put behind each other in the order of their
names they are the whole archive. A piece that is the same in the backup before is a hard link to it, so it takes no room
again, and every night is still complete by itself. The storage keeps pictures and videos in a few big `.dat` files that
grow at the end, so a night costs what was added, and the last piece of each file that changed. When the storage cleans up a
`.dat` file after many deletes, that file costs its full size once. The whole archive still comes over the tunnel every
night.

Once a week a night is written fresh and links nothing, so one bad piece can never reach every night. `s3/fresh` holds the time
(in seconds since 1970) of the last fresh night, and every night that shares takes it over from `latest`. When it is six and a
half days old or more, missing, not a time or in the future, the night is fresh. So a missed night only moves it to the next
one that runs, and more runs on one day do not bring it forward. With 14 days kept and a run every night, the nights on the
disk always come from three fresh ones: what the site still had on the newest fresh night and already had on the one before is
there at least twice, independently. What was added since then is there once, until the next fresh night, and so is a file that
was there for less than a week. All nights together take about three full copies of the uploaded files, plus what changed,
and four while a fresh night is being made, before the oldest nights go. Eight or more nights missed in a row can leave one.

A fresh night may not leave less than a tenth of the disk free, because the edge serves the site too. The script looks before
it starts, with the size of the night before, and again before every piece. When the size cannot be read in full, it goes by
what `du` did say, or only looks before every piece. When it gets tight, the rest of the night shares as
before. It is whole, the log says `no room for the weekly fresh copy`, stats is told (below), and the next night tries
again.

How safe it is:

- Every piece is made anew from what the node sent. Only when the old piece holds exactly the same bytes is it linked. A
  piece that is damaged, cut off or gone in the backup before is written again, the log says `is damaged` and stats is told
  (below). `s3/pieces` holds how many pieces a night has, so the last ones or all of them being gone is seen too. In a night
  from before that file, only a gap in the numbers or no piece at all is seen. A fresh night checks the night before too. Only the night before is checked, not the ones further back. The nights
  that share the damaged piece stay damaged: the script never writes into an older backup.
- `s3/cksum` is the checksum of the tar as it came in. The pieces are read back and must give the same one, and the tar must
  have its end. Otherwise the run fails.
- When a link cannot be made, the piece is a copy.
- An old night that is removed frees only the pieces no other night has, so a deleted file is gone with the last night that
  held it, after the same 14 days as before. Only the hidden `.<date>.part` of a run that was killed outright, or a `keep-`
  folder, can hold it longer, as before.
- Backups made before this have `s3.tar.gz` instead of `s3/`, and nothing touches them. A machine without `perl` still makes
  that kind, a full copy.

`du -sh` of one night shows its full size, `du -sh /srv/backups` what all of them take together.
`test/edge/backup-pieces-test.sh` checks this.

A run that stops after `nodentity.dump` is done (a database question or a later dump fails, copying the s3 data fails,
or the service is stopped) still exits non-zero, and leaves the dumps it finished in `/srv/backups/partial-<date>`.
`latest` never points there, and a partial run never prunes a complete backup. Only the newest partial folder is kept,
so failing every night cannot fill the disk: a run removes the older one as soon as its own dumps are verified, before it
copies the s3 data. When the main dump itself fails, the older partial folder stays. A run killed outright (`kill -9`,
power loss) leaves a hidden `.<date>.part` instead, which nothing removes. From a fresh night that can be a full copy.
`test/edge/backup-partial-test.sh` checks this.

`admin-audit.tar.gz` is the admin log, the `admin_admin-audit` volume (`docs/admin.md`), read with `tar` inside the running
`admin-api` container. It is copied last, after the rest is in place as `/srv/backups/<date>` and `latest` points there. When it
cannot be copied in three tries, 10 seconds apart, or the hour is up, the rest stays a complete backup and old ones are
removed as on any night. The run still exits non-zero, so the service shows `failed`, and `last-ok` (below) does not move, so
stats shows the backup as `old` after 26 hours and posts its alert. An empty volume gives an archive without files. A node
without the volume is no failure: there is no archive and the log says so. The settings file (`.env`) is not in the backup.
`test/edge/backup-audit-test.sh` checks this.

A run that takes longer than an hour (`SLOP_BACKUP_LIMIT`, `0` for no limit) is stopped with everything it started and
ends like any other stopped run, with exit 124, so the service shows `failed` and the next night runs. A backup that is
already whole when the hour is up is still put in place. A run that ignores the stop for a minute is killed (137). The
limit is in the script: `slop-backup.service` and `slop-backup.timer` were made by hand on the edge and are not in the
repo. `test/fleet/backup-limit-test.sh` checks this.

Once a backup is whole and in place, the script writes the time to `/srv/backup-status/last-ok`
(`SLOP_BACKUP_STATUS_DIR`; with another `SLOP_BACKUP_DIR` and that unset it writes none), one line such as `2026-12-22T09:21:07Z` and nothing else. A failed, partial or
stopped run leaves it alone. When the folder cannot be written, the backup still counts and the script says so in its log.
When a night found a damaged piece in the night before, or had no room for the weekly fresh copy, the script also writes
`/srv/backup-status/trouble`: the time and one word, `damaged` or `no-room`. After `no-room` comes the time of the last fresh night, as in `s3/fresh`
(`0` when it is not known). The night itself is whole and `last-ok` moves.
Stats mounts that one folder read-only (`monitor/beside-app.yml`, `STATS_BACKUP_STATUS_DIR` to move it), never
`/srv/backups`, and shows it in `https://stats.nodentity.xyz/health` as `backup`:

- `status`: `ok`, `old` when the last whole backup is more than 26 hours ago, or `unknown` when the folder or file is
  missing, unreadable, not a time, or in the future. `last_ok` is the time, `null` when unknown. For 26 hours after a night
  that wrote `trouble`, an `ok` reads `damaged` or `no-room` instead.
- `ok` never depends on it, so an old backup or a missing folder never stops stats from starting or updating.
- With `STATS_ALERT_WEBHOOK` set, stats posts `nightly backup OLD: …` once when it turns old, not again after a restart,
  and again only after a newer backup has turned old. A webhook that never took it in about an hour gets it anew. Stats remembers the last time it read (`backup-last-ok` in its data
  folder), so a file that disappears later still ends in that post. `unknown` from the start posts nothing. Each night that
  finds damage is posted once too: `nightly backup of <time> DAMAGED: …`. `… NO ROOM …` is posted once for all nights
  without room in a row, and again only after a fresh night was made in between. A `no-room` line without the time of the
  last fresh night, from an older script, is posted once per night.

The folder has to belong to the login the backup runs as: as that login, `sudo install -d -o "$(id -un)" -g "$(id -gn)" -m 0755 /srv/backup-status`. When it is missing,
docker makes it as root on the first start, stats runs, and the script cannot write to it until that command is run. Do not
delete the folder and make it again while stats runs: the container keeps the deleted one until it is recreated.
`test/fleet/backup-status-test.sh` checks the script and the mount.

### restore on a fresh node

**Stop and read this first.** These steps replace everything the node holds: accounts, posts, pictures, blog. They are only for a
fresh node that has nothing worth keeping, and only with the owner's own yes. On a node that still has its data they
take the site's data away. If you are not sure which one you have, step 2 shows it.

Run them from top to bottom, on the edge in one terminal unless a step says "on the node". When a step fails or shows something
else than it says here, stop there. The site is down until step 6. Until the end, nobody deploys to the node or touches it from
the fleet page. `test/edge/restore-steps-test.sh` runs steps 1, 4, 5, 7 and 8 as they
stand here against a real storage and a real postgres in CI.

1. Pick the last backup from before the loss, by its date, and put the date in `day`. Do not take `latest` on trust: once
   the fresh node runs, the next night makes `latest` a copy of the empty node. The second line keeps the backup from being
   removed after 14 days (it takes no room), and the last ones read the pictures' archive to its very end. `pictures` gives
   that archive from either kind of backup, `s3/` or the older `s3.tar.gz`; step 5 needs it, so stay in this terminal.

```
day=<date>
cd /srv/backups && [ -s "$day/nodentity.dump" ] && mkdir -p "keep-$day" && { cp -alf "$day/." "keep-$day/" 2>/dev/null; diff -r "$day" "keep-$day"; } && cd "keep-$day" && ls -l
pictures() { if [ -d s3 ]; then find s3 -name '*.gz' | sort | xargs cat; else cat s3.tar.gz; fi; }
same() { [ ! -d s3 ] || [ "$(pictures | gunzip -c | cksum)" = "$(cat s3/cksum)" ]; }
whole() { same && pictures | gzip -t && pictures | tar -tzf - >/dev/null && [ "$(pictures | gunzip -c | tail -c 1024 | tr -d '\0' | wc -c)" -eq 0 ]; }
pictures | tar -tzvf - | grep -E '/filerldb2/$|\.dat$'
whole && echo "the archive is complete, it needs $(pictures | gunzip -c | wc -c) bytes on the node"
```

   A night with `stream.dump` and no `nodentity.dump` (2026-12-17 and before) does not fit these steps: it needs the images of its own
   time. Every night with `nodentity.dump` works with today's.

   There must be `nodentity.dump`, `debug.dump`, `blog.dump`, `s3` (or `s3.tar.gz`) and `admin-audit.tar.gz` (older backups
   have no admin log: skip step 7). It must say `the archive is complete` and list `filerldb2/`, a `nodentity_<n>.dat` and a
   `blog_<n>.dat`, none of them 0 bytes. If not, take another backup. Nights share pieces, so the
   ones next to it can have the same damage: run these lines on each until one is complete.
   When you come back later and the backup itself is gone, use `day=keep-<date>`.

2. Start the fresh node with the "first start" command under "deploy" below. The lost node still holds the three primary locks,
   so before the fresh one is paired (`docs/fleet.md`), release `database`, `redis` and `s3` here, each with
   `sudo slop-fleet-hub primary release <kind> <lost node>`. Then look at what the node holds:

```
ssh thinkpad 'hostname; sudo docker exec database psql -U nodentity -d nodentity -tAc "SELECT count(*) FROM users"'
ssh thinkpad 'echo "fs.verify /buckets" | sudo docker exec -i s3 weed shell | tail -n 1; sudo docker exec s3 df -h /data'
```

   The name must be the fresh node's. The accounts, and the files in `verified <n> files`, must be 0 or close to it: if one is
   not, this node has data, so stop and ask the owner. `/data` needs more room than the archive.

3. On the node, from the repo: make what the backup needs, then stop everything that writes. The api made its tables and the
   `debug` database when it started. `blog` makes the `blog` database and role (`scripts/blog.sh`), `admin` makes the roles
   `admin_ro` and `admin_rw` and the admin log's volume. Both need the node's `.env`, which is not in the backup. An api that
   writes during step 4 costs tables their keys, so none may run, a preview slot's neither.

```
./scripts/deploy.sh blog
./scripts/deploy.sh admin
sudo ./scripts/slop-node --services database,redis,s3 --allow-primary
sudo docker stop blog-api admin-api
```

4. The databases, from the edge again, in the folder of step 1. Paste the whole block, never a part of it. In this order it
   - looks that nothing is connected to `nodentity`, `debug` or `blog`. The live site always is, so there it stops;
   - reads the three dumps of the backup to their end, and looks that `nodentity.dump` has the accounts and `blog.dump` the posts;
   - copies what the node holds now to `/srv/backups/before-restore-<time>` on the edge and reads each copy to its end;
   - only when all three copies are whole and still nothing is connected, empties the `nodentity` database and restores the three,
     each only after the one before it ended well.

   Only `the databases are in` means it worked: do not go on before it says so. When it says `STOP`, the lines above it often say
   why. Fix the cause and paste the whole block again: an app that still runs (step 3), somebody who just used the fleet page
   (gone after two minutes), a full disk or a dropped connection. When it names only `pg_restore`, `pg_dump` or `psql`, an earlier
   try still runs on the node: run `sudo docker restart database` there first. When it says a dump is of another database or an
   empty one, take another backup (step 1). After `STOP: nothing was restored` the node's databases are as they were before this
   paste. After any other `STOP` they are not whole, or can be empty: the apps stay stopped until the block has run well.

```
now="before-restore-$(date +%Y%m%d-%H%M%S)"
part="/srv/backups/unfinished-$now"
unused() {
  who="$(ssh thinkpad "sudo docker exec database psql -U nodentity -d nodentity -tAc \"SELECT 'still connected to the database ' || datname, usename, client_addr, application_name FROM pg_stat_activity WHERE datname IN ('nodentity', 'debug', 'blog') AND backend_type = 'client backend' AND pid <> pg_backend_pid()\"" </dev/null)" &&
    { [ -z "$who" ] || { echo "$who"; false; }; }
}
readable() {
  { [ "$(head -c 5 "$1")" = PGDMP ] && cat "$1" | ssh thinkpad 'sudo docker exec -i database pg_restore -f /dev/null'; } ||
    { echo "$1 is not whole"; false; }
}
holds() {
  case "$PWD" in */before-restore-*) return 0 ;; esac
  list="$(ssh thinkpad 'sudo docker exec -i database pg_restore -l' <"$1")" &&
    { grep -q " TABLE DATA public $2 " <<<"$list" || { echo "$1 is of another database or an empty one: it has no $2"; false; }; }
}
copy() { ssh thinkpad "sudo docker exec database pg_dump -U nodentity -Fc $1" </dev/null >"$part/$1.dump" && readable "$part/$1.dump"; }
if unused && readable nodentity.dump && readable debug.dump && readable blog.dump &&
  holds nodentity.dump users && holds blog.dump blog_posts &&
  mkdir -m 0700 "$part" && copy nodentity && copy debug && copy blog && [ ! -e "/srv/backups/$now" ] && mv "$part" "/srv/backups/$now" &&
  echo "what the node had is in /srv/backups/$now" &&
  unused; then
  if ! { [ -s "/srv/backups/$now/nodentity.dump" ] && ssh thinkpad "sudo docker exec database psql -U nodentity -d nodentity -v ON_ERROR_STOP=1 -qc 'SET client_min_messages = warning; SET lock_timeout = 5000; DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION pg_database_owner; GRANT USAGE ON SCHEMA public TO PUBLIC'" </dev/null; }; then
    echo "STOP: the nodentity database can be empty. Do not start the apps. Paste the whole block again"
  elif cat nodentity.dump | ssh thinkpad 'sudo docker exec -i database pg_restore -U nodentity -d nodentity --clean --if-exists' &&
    cat debug.dump | ssh thinkpad 'sudo docker exec -i database pg_restore -U nodentity -d debug --clean --if-exists' &&
    cat blog.dump | ssh thinkpad 'sudo docker exec -i database pg_restore -U nodentity -d blog --clean --if-exists'; then
    echo "the databases are in"
  else
    echo "STOP: the databases are NOT whole. Do not start the apps. Paste the whole block again"
  fi
else
  rm -rf "$part"
  echo "STOP: nothing was restored"
fi
```

   The database is emptied because a restore replaces only what the backup knows. A table made after that night would stay, the api
   would make it again and end at each start. `debug` and `blog` are not emptied: they make a table only when it is missing.

   After a dropped connection, go back to the folder of step 1 and paste the whole block again, never one line of it. That is
   always safe: it makes a new folder and leaves the first one alone.

5. The pictures. The storage has to be stopped and its `/data` empty before the archive goes in: a running one keeps its own
   list of files and does not see the restored ones, and its own volumes next to the restored ones make pictures come and go
   with each restart. Paste the whole block. It checks the archive again, stops the storage, moves what is in `/data` to
   `/data/before-restore-<time>` (nothing is deleted), unpacks, and starts the storage. A part that fails ends it there: fix
   the cause and run the whole block again. Only `the pictures are in` means it worked.

```
aside="before-restore-$(date +%Y%m%d-%H%M%S)"
stopped() { [ "$(ssh thinkpad 'sudo docker inspect -f "{{.State.Running}}" s3')" = false ]; }
whole &&
  ssh thinkpad 'sudo docker stop s3' &&
  stopped &&
  ssh thinkpad "sudo docker run --rm --volumes-from s3 --entrypoint sh chrislusf/seaweedfs:4.48 -c 'mkdir /data/$aside && find /data -mindepth 1 -maxdepth 1 ! -name before-restore-\* -exec mv {} /data/$aside/ \; && ! find /data -mindepth 1 -maxdepth 1 ! -name before-restore-\* | grep -q .'" &&
  (set -o pipefail; pictures | ssh thinkpad 'sudo docker run --rm -i --volumes-from s3 --entrypoint tar chrislusf/seaweedfs:4.48 -C /data -xzf -') &&
  stopped &&
  ssh thinkpad 'sudo docker start s3' &&
  echo "the pictures are in"
```

6. On the node, start the apps again. The api adds what is newer than the backup when it starts. When `admin role`
   says something does not exist, the api is not done yet: run it again.

```
sudo ./scripts/slop-node --services api,chat,events,database,redis,s3 --allow-primary --replicas api=3 --start
sudo docker start blog-api admin-api
./scripts/deploy.sh admin role
```

7. The admin log, from the edge, in the folder of step 1. Paste the whole block. It first copies the node's present log to the
   newest `before-restore-<time>` folder, the one step 4 made. An empty log is fine. When it says `STOP`, nothing was unpacked.

```
copies="$(ls -d /srv/backups/before-restore-20* | tail -n 1)"
log="$copies/admin-audit-$(date +%Y%m%d-%H%M%S).tar"
if [ -n "$copies" ] && [ ! -e "$log" ] &&
  ssh thinkpad 'sudo docker exec admin-api tar -C /var/lib/admin-audit -cf - .' </dev/null >"$log.part" &&
  [ -s "$log.part" ] && tar -tf "$log.part" >/dev/null && [ "$(tail -c 1024 "$log.part" | tr -d '\0' | wc -c)" -eq 0 ] &&
  mv "$log.part" "$log"; then
  echo "the node's own admin log is in $log"
  cat admin-audit.tar.gz | ssh thinkpad 'gunzip | sudo docker exec -i admin-api tar -C /var/lib/admin-audit -xf -'
else
  rm -f "$log.part"
  echo "STOP: the copy failed, nothing was unpacked"
fi
```

8. Read pictures back from the storage itself. `/api/health` can say `s3: true` when every picture is gone, and a page can
   show a picture from a cache.

```
ssh thinkpad 'echo "fs.verify /buckets" | sudo docker exec -i s3 weed shell | tail -n 1'
ssh thinkpad 'sudo docker exec -i s3 sh' <<'SH'
for b in nodentity blog; do
  echo "$b:"
  echo "fs.verify -v /buckets/$b" | weed shell | sed -n 's/^file: \(.*\) needles.*/\1/p' | tail -n 3 |
    while read -r f; do echo "$f $(wget -q -O - "http://127.0.0.1:8888$f" | wc -c) bytes"; done
done
SH
```

   The first line must say `error 0 files` and more than `verified 0 files`. Both `nodentity:` and `blog:` must list pictures,
   none with 0 bytes. An empty list means the pictures are not there. Then open a thread with a picture and a blog post with a
   picture.

**Where the copies are.** What the node held before is kept in two places, and both stay until the owner says they can go.

The databases and the admin log are on the edge, in `/srv/backups/before-restore-<time>`. Nothing removes them by itself, and they
hold private data. Each paste of step 4 makes one more folder. The first one of this restore holds the databases as the node had
them, and the oldest `admin-audit-<time>.tar` in these folders is its admin log. To go back, stop the apps with the last two lines of
step 3, then `cd` into that first folder and paste step 4 there: it restores the dumps of the folder you are in. A later
folder can hold an empty database, and the block does not look for that there. Start the apps with step 6. For the admin log, run
this in the folder that has it:

```
cat admin-audit-<time>.tar | ssh thinkpad 'sudo docker exec -i admin-api tar -C /var/lib/admin-audit -xf -'
```

The pictures are on the node. The `before-restore-<time>` folders stay in `/data`, and go into every later backup, until the
owner says they can go. The first holds what the node had. Each repeat of step 5 makes one more, with what a failed unpack left, or the rest of what the node had
when the move itself failed. To go back, stop `s3`, move the restored files out of `/data`, move the contents of the first folder back
into it, and start `s3`.

## slots

Preview hosts `alpha.nodentity.xyz`, `beta.nodentity.xyz` and `charlie.nodentity.xyz` are routed
here, in front of one frontend and one combined backend per slot on the data node. The gate
(`slot-gate`) and the wildcard that answers anything else with 404 live in `frontend/Caddyfile.edge`.
What each slot runs, who can open it, and how a version gets there is `docs/slots.md`.

`deploy.sh` and `slot-apply.sh` with services named never touch `slot-gate`. To apply a change to it, run
`docker compose up -d --no-deps slot-gate` on the edge. That also moves it to `TAG` in `.env` unless `TAG` is set for the
command. A full `./scripts/deploy.sh` applies it too, but swaps everything else as well, voice included. While it is recreated, alpha, beta and
charlie answer 502 for a few seconds. The live site does not go through it.

## deploy

On the edge: `cd ~/slop-stream-architecture && git pull && ./scripts/deploy.sh --images <tag>`
(fleet, agent, voice, caddy, nginx). The one thing it hands the node is the pages: whenever the edge
publishes pages it also runs `sudo ./scripts/slop-node --pages <tag>` over `ssh thinkpad` (`NODE_PAGES_SSH`, `NODE_PAGES_DIR`
in `.env` move it). That recreates only the one-shot pages container at that tag, saves nothing and
rolls nothing; if ssh fails the deploy warns with the command to run. A run that ended well writes the release row in the main postgres through `fleet` (`/api/health` `version`, the stats deploy log); the node's `slop-node --roll` writes none. A missing row: `./scripts/deploy.sh release <tag>` here. The monitor is
`./scripts/deploy.sh stats`. On the node, from the edge:

```
ssh thinkpad
cd <repo>
sudo git pull --ff-only
sudo ./scripts/slop-node --allow-primary --start        # add --tag <tag> to pin one
```

It keeps the saved choice: api ×3, chat, events, database, redis, s3. The first start was:

```
sudo ./scripts/slop-node --services api,chat,events,database,redis,s3 \
  --allow-primary --replicas api=3 --start
```

The edge's hub released the three primary locks to the node first
(`sudo slop-fleet-hub primary release database|redis|s3 hub`).

## firewall (edge)

Open to the internet: ssh, http and https, voice (udp 7883) and WireGuard. Everything else listens on `10.66.7.1` or `127.0.0.1` only. The monitor's own network (`monitor_default`) may also open tcp 3099 on `10.66.7.1`, the slots runner (docs/slots.md).
