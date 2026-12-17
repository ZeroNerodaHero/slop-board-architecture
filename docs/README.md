# docs

nodentity is an anonymous boards forum, with groups, dms and voice beside the boards. the short start for a person who just cloned the repo is the root `README.md`. this folder is the long docs. read `overview.md` first. a doc that says "a plan, not a build" describes something not in the repo; a plan is not stale.

the code carries no comments (`.cursor/rules/no-comments.mdc`). where a file's reasons used to be written in it, they are in the source notes at the end of this list.

the database starts from one migration, `api/migrations/0001-baseline.sql`, applied by the api at boot to an empty database. a change to the tables is a new `api/migrations/NNNN-what.sql`, applied at the api's next boot, no reset (`api/migrations/README.md`). a `migrate-<n>` left in a topic file (the history block in `groups.md`) is the order things were built in, not a file.

## the product and the whole

- `overview.md` — the short one. what the site is, its pages, what runs, how to deploy, test, and work on it. read this first.
- `idea.md` — the product, not a build. `overview.md` is what runs.
- `spec.md` — the long one. every port, route, env, timeout and rule, for a person or an llm building on it.
- `chat.md` — the text chat: why redis streams and a websocket, the protocol, the limits, the panel.
- `rt.md` — built, server side. one always-on websocket per browser for chat and events topics (`/rt` in the chat process): full-set `sub` frames with a rising `rev`, the caps, `say` and `react` with an ack, ticket auth for a login without a reconnect.
- `chats.md` — the map of the chats. a group's channel and a direct message: where each one is, who may write, what is kept. the rules stay in `chat.md`, `groups.md` and `dms.md`.
- `architecture.md` — background from before the build. the big picture of calls vs broadcasts, not the repo layout.
- `architecture-picture.md` — the repo as pictures. what runs, what talks to what, what builds into what. no new rules, just diagrams of what is already here.
- `accounts.md` — username + password, optional: argon2id on the api, hashed login tokens in a cookie, what an account protects, what a breach gets.

## topics

- `groups.md` — a login joins a group and its chat lines wear the group's badge, discord style. `bot` is built in and automatic (a socket says `bot: true`), and the chat panel can hide the bots' lines. a group is also a server: a picture, a banner, an owner, custom roles, and a room whose chat is blocks. `/groups` is where a login makes one.
- `ip-bans-and-vpn.md` — a group ban also bans the account's recent networks for 30 days: the real ip, `net_hash` (/32, /64, the key), `account_nets` and its sweeps, alts flagged not kicked, the `ip_banned` 403 and its appeal, exempt accounts and the whitelist.
- `ids.md` — built. a uuid on every `users` row that never changes; logins, memberships, groups and the bucket keys point at it instead of the name, so a login can change its name (`POST /api/name`, the profile tab: once a month, with its password) and keep everything. the old name held 30 days with links that follow. the migration, proven on a copy first and run at boot on the real database, with a way back.
- `follows.md` — built, the first half. a login follows a name: one edge table in postgres keyed on the ids of `ids.md` (why not a graph database, redis sets or a counter column), the sidebar beside the page (who you follow, friends who follow back, the site's search box) and `N followers`. still a plan: the toast, the modal tab with the followers list.
- `posts.md` — a plan, not a build. a login writes a short post, with one picture or without, and a reply is a post pointing at another: one table in postgres (why a bigint id, why no counters, why a like is the one thing that wants a second table), the feed as a read over `follows` and not a timeline per follower, and the post itself as one fact on the `events` stream so every follower's tab has it the moment it lands.
- `dms.md` — built. direct messages between friends (a login and a name that follow each other): one table of lines keyed on the ids of `ids.md`, http to write and to read a page, the line pushed to every device of both sides through the events gateway, a read mark per thread so the count of what is new holds across reloads and devices. the window: a tab per friend, the grid to pick one, the counts on the sidebar.
- `notifications.md` — built. a login's inbox: the last 30 things that happened to them (a new follower, a friend's line), one table keyed on the ids of `ids.md`, clipped to 30 on every write, one `notify` fact per thing naming every login it reached, pushed to each one's own sockets. the bell at the right end of the title row with how many are new and the list under it; which kinds are kept as three switches on a `notifications` tab of the user modal, saved with the account.
- `kubernetes.md` — a plan, not a build. what k8s would buy here, the code to change first, the steps.
- `debugging.md` — how you find out something broke. the health answer, the pages reporting their own failures to `/api/errors`, the separate debug database, `/admin`, and the monitor (`api monitor`, its page and compose file in `monitor/`). the monitor box itself, the watcher bot and grafana are not built.
- `fleet.md` — partly built. home pcs join the VM over wireguard (`scripts/pair.sh`, `slop-fleet-hub` on the VM), each on its own address that can reach the VM and nothing else. the plan for the rest: a menu for which services a pc runs, routing by health, read replicas, and the `fleet` page with stats and a shell.
- `local-stats.md` — built. `scripts/slop-stats`, a read-only curses screen of one machine from that machine alone: cpu, the tunnel, the hub, the local api and agent, containers and their log errors. works with the hub or the internet down.
- `metrics.md` — cpu, memory, disk and network per container and per box, in our own code: `api agent` on every box, the monitor keeping an hour, a day and a week and drawing it at https://stats.nodentity.xyz behind its own sign-in. setting its login, adding a vm, who can reach what. alerts on the numbers are still a plan.
- `status.md` — presence, built: `offline`, `online`, `do not disturb` next to a name. a gateway websocket in a container of its own (`events`), one per browser in a shared worker, open on every page; sorted sets in redis for "here", one stream for the facts, one column for the choice. plus the messages inspector: the frames the browser gets, the last 1000 in a ring, in a panel over the page. every container's change, the tests, the questions still open.
- `audio.md` — a plan, partly built: the mix in the page (the mic into one opus, with a fader, a mute and a meter). still a plan: a tab's sound.
- `about.md` — built: the `about` tab, a page of the person's own on a canvas: blocks of fixed kinds (text, a picture, a clip, a sound, lines and boxes) with a place, a size and a few checked look fields, the files uploaded and moderated, the text a cleaned fragment of a few html tags. no scripts and no css of their own. a sample until the name saves a page. the older `about` column (the about me) is still on the reads.
- `socials.md` — built. the `socials` tab, after `about` and `calendar`: where else to find them, their links as icons (tiktok, youtube, twitch, discord, x and the rest, a globe for any other site), in a row or a grid, at a size they pick. one jsonb document on `users`, replaced whole through the bio's gate, checked at the door (http(s) with a host and nothing else, a kind off the list refused, twenty at most) and again by the page before it draws; the editor on the tab itself, under the strip on the owner's own page, with one save, the strip following the draft as it is typed. with it the corner panel changed: the picture is your own page, the gear moved from the title row to the end of your line, the `following` button went.
- `voice.md` — built, off on the live box. voice channels in a group: who is in each on the group page's right, the call where the chat is, cameras and screens in it, `video voice` as the server.
- `blog.md` — blog.nodentity.xyz: Markdown posts, Postgres `blog` database, S3 bucket `blog`, admin editor tab, moving the stack to another host.
- `admin.md` — admin.nodentity.xyz: user and group search, a user detail page with group add and remove (audited), its temporary username and password login, its own compose project in `admin/`.
- `github-edit.md` — GitHub sign-in on top of the password login on admin and stats: every change needs an allowlisted GitHub account; the two OAuth apps, their env vars and callbacks, the flow, what fails closed.
- `shield.md` — Shield (end-to-end encrypted dms and groups) for operators: flags, `SHIELD_TOKEN_KEY`, the rollback runbook, what the server sees, monitoring.
- `rate-limits.md` — every route's limit (`api/src/ratelimit.rs`, `video/src/limits.rs`), the `429` with `Retry-After`, the numbers.
- `image-moderation.md` — every uploaded picture checked by openai's moderation endpoint before the api keeps it (`api/src/moderate.rs`, migration `0015-image-moderation.sql`), the adult lock on groups, the follow-ups not built.
- `chat-audit.md` — a dated audit (2026-11-19): why picture in picture showed the wrong chat, every chat surface, the bugs and the fixes. a record; the names in it are that day's.

## running it

- `cloudflare-cache-rules.md` — the cache rules to set up by hand for `nodentity.xyz`, what to check after, how a takedown and a deploy purge, how to back it out.
- `cloudflare-turnstile.md` — the human check on signup and login: the widget, the env to turn it on, the one free-plan rate limiting rule, test keys, rollback.

## the source notes

- `scripts-and-config.md` — what the scripts (`scripts/deploy.sh` and the rest), the Caddyfile, `image-paths`, `.env.example` and the monitor files do, knob by knob. the scripts' `--help` is still the header block at the top of each.
- `api-source-core.md`, `api-source-realtime.md`, `api-source-chat-groups.md` — what each file and top-level item in `api/src` is for, moved out of the source when it lost its comments. check a detail against the code.
- `frontend-app.md`, `frontend-infra.md`, `frontend-shared-components.md`, `frontend-build.md` — the same for `frontend/src/app` and the loose files, `frontend/src/infra`, `frontend/src/shared-components`, and the frontend's build and config files.

## the short ones

- `tech-docs/` — the short ones, for a person: the topics above retold in small words as plain html pages with css animations, at `http://localhost:42069/tech-docs` while `npm run dev` runs with `SHOW_DOCS=1` in `.env`. written and kept current by the `tech-docs` skill (`.cursor/skills/tech-docs`), which reads the last 100 commits and no further; `built-from` in the folder is the commit they last looked at (`58a0fba`, 31 oct 2026, so they are behind the code: regenerate with the skill). nothing in them is a rule: the docs above are.
