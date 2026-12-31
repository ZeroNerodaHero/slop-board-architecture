# debugging

how you find out something broke, and what. three layers, each cheap.

- **is the box up** — a monitor polls every box and tells you. our own code: `api monitor`, one container, one json file, one page. it runs on the edge machine as the stats site, https://stats.nodentity.xyz, in a compose project of its own (`monitor/`), and the same compose file runs it on a machine of its own, which is the only place that sees the edge machine itself die.

**never restart the monitor during app deploys.** a full `./scripts/deploy.sh`, `--pull`, `api`, `frontend`, any named service, `docker compose down` or `up` of the app: none of them stop, restart or recreate it, and nothing you add to them should. only `./scripts/deploy.sh stats` deploys it. a monitor that goes down with the app sees nothing of the outage it is for. how that holds: `docs/metrics.md`, "the monitor and app deploys".
- **what broke for a person** — the pages report their own failures to `/api/errors`. the api keeps them in a separate `debug` database. `/admin` shows them, and so does the monitor, for every box at once.
- **what is the box doing** — `api agent` on every box: cpu, steal, load, memory, swap, disk, network, pressure, on a physical box its temperatures, fans, clock and battery, and every container's cpu, memory, network, disk io, restarts and uptime, every 15 s. the monitor keeps an hour, a day and a week of it and the stats page graphs it (`docs/metrics.md`). the same pull brings each route's, sql statement's, redis command's and s3 and voice call's count, errors and p50/p95/p99/max, in a table on the box's tab: where a slow page spends its time.
- **what is the browser being told** — the messages inspector (`status.md`): a setting in the user modal keeps the frames this browser sends and gets on its three sockets (the events socket, which lives in a shared worker and so never shows in a tab's devtools; the chat; `/rt`), the last 1000, with a filter, in a panel that floats over the page. tokens are taken out before anything is kept. nothing leaves the browser: frames are not failures, and the report budget below would go in seconds.

built: the health answer, the error reports, the debug database, `/admin`, the monitor (`api monitor`, its page, its compose project with its own caddy), the agent and its graphs, the stats site. not built: a monitor box of its own (the compose file is ready; the machine is not, `docs/metrics.md` says how to move it), a shell script for a one-off look at a box (there is no `status.sh` in the repo), grafana. see the end.

## the shape

```mermaid
flowchart LR
  subgraph prod["the edge machine"]
    pfe[pages] -->|"POST /api/errors<br/>same origin · sendBeacon"| papi[api]
    pstats["monitor · api monitor · own compose project<br/>stats.nodentity.xyz · github sign-in"] -->|"health · errors · metrics"| papi
    pstats -->|"/api/metrics"| pagent["agent<br/>docker + /proc"]
    papi --> pdb[(nodentity db)]
    papi --> pdbg[(debug db)]
  end
  subgraph dev["dev droplet"]
    dfe[pages] --> dapi[api]
    dapi --> ddb[(nodentity db)]
    dapi --> ddbg[(debug db)]
  end
  subgraph mon["monitor box · loopback only"]
    monitor["api monitor<br/>polls · remembers · alerts · one page"]
    file[("monitor.json")]
  end
  monitor --> file
  monitor -->|"GET /api/health every 15s<br/>GET /api/errors every minute"| papi
  monitor -->|"same"| dapi
  monitor -->|"webhook on down and up"| you[you]
  you -->|"ssh -L 3002 · http://localhost:3002"| monitor
  you -->|"https://stats.nodentity.xyz · sign-in cookie"| pstats
  you -->|"https://prod-ip/admin · login cookie"| papi
```

## four rules

1. **the monitor is somewhere else, and it pulls.** a dead droplet cannot post "i am dead". and it is our code, built from this repo like everything else: one more `api` subcommand, not a product nobody here has read.
2. **the browser reports to its own origin.** never to the monitor. the droplets have self-signed certs, and a browser silently refuses a cross-origin call to a second self-signed box you never clicked through. same origin also means `sendBeacon` with no cors, the same trick `stop` uses when a tab closes.
3. **debug plumbing can never hurt the app.** its own database, a lazy pool, every failure logged and swallowed, body capped, rate limited. the api starts and serves with the debug database gone.
4. **everything carries `env` and `build`.** which droplet, which commit. without those the error table is noise after the second deploy.

## env and build

- `ENV_NAME` in `.env`: `prod`, `dev`, whatever you call the box. empty or missing, `deploy.sh` writes this machine's hostname into `.env` once (lowercased, `a-z 0-9 -`, 32 chars at most) and never touches a value that is set; an empty value left by hand is `unnamed` in the api. (not `ENV`: `sh` reads `$ENV` as a startup file.) the api puts it in every health answer and every stored error.
- `BUILD`: `deploy.sh`, `ship.sh` and the action set it to the last commit that touched what the images are built from (`image-paths`: `api/`, `voice/`, `frontend/` minus the Caddyfile and `frontend/tests`, `Cargo.*`, `.dockerignore`, the workflow; 7 characters; the image tag), plus `-dirty` when those have edits or new files (docs, tests and the script itself do not count), and passes it as a build arg to `pages`, `api`, `voice`: in the compose file and again on the `compose build` command line, so the `sudo docker` fallback (which resets the environment) cannot lose it. it is baked into the image, so a container reports the commit it was built from, not the commit on disk. built by hand without `deploy.sh`: `dev`, or `BUILD=$(git rev-parse --short HEAD) docker compose up -d --build`. the pages get it in their head, `<meta name="build">`, never in the code: see `docs/frontend-build.md`.
- the release: `v<n>`, a git tag the action puts on every push to `main` it built images for (one more than the highest so far; the images carry it as a second tag, `nodentity-<x>:v<n>`, and as the label `org.opencontainers.image.version`). not baked into any image: `deploy.sh` works out the highest `v<n>` reaching HEAD (`v<n>+<commit>` when the images are newer than that tag: the action still running, `--build` of unpushed work, a `ship.sh`; `--images v<n>` names one outright) and, once `/api/health` answered 200, runs `api release <version> <commit>` in the api container (in `fleet` on the edge), which applies the waiting migrations first — one row in `deploys` (`api/migrations/0001-baseline.sql`, `api/src/release.rs`) per run that ended well, the newest of which is `version` and `deployed_at` in the health answer. in the database, not `.env`, so a release that moved only the pages is reported without the api container being recreated for it, and a restart does not lose it. before the first release, or on a stack built by hand without `deploy.sh`: `null`.
- the price: a new commit is a new image for every service, cache hit or not. a full `./scripts/deploy.sh` after a commit therefore swaps every service, where before it only swapped what the build changed. `./scripts/deploy.sh --pull` and `./scripts/deploy.sh api` still touch only what changed.

## health

`GET /api/health`:

```json
{ "ok": true, "env": "prod", "version": "v13", "deployed_at": "2026-10-27T19:21:18Z",
  "build": "d668007", "up_secs": 8123,
  "postgres": true, "redis": true, "debug_db": true, "errors_dropped": 0,
  "s3": true, "s3_bucket": "nodentity", "s3_endpoint": "http://s3:8333",
  "emotes": 412, "pages": true }
```

- 200 when postgres and redis answer, 503 otherwise, like before. `deploy.sh` and the image healthchecks still key on the status.
- `version` is the release the last `deploy.sh` run that ended well recorded (`v13`; `v12+a1f05a2` for a tree past the last tag), `deployed_at` when; both `null` before the first. the postgres probe is a `SELECT 1` on connections of its own (`health_db`), and the newest row of `deploys` is read beside it for 0.5s at most (`RELEASE_PART`). when that read takes longer, `version` and `deployed_at` are the last ones this api read, `null` if it has read none yet, and `postgres` stays true: `build_version` is the one that says what runs. both are `null` when postgres does not answer. `postgres` is also false when the shared ones are all out and none was taken for 10s. `build` stays the commit the api image was built from: the two differ by design, and `v13` with `build d668007` reads "release 13, whose api is the image from d668007".
- the probes run concurrently, and the optional ones are capped, the bucket at 1.25s and the debug database, `errors_dropped` and `emotes` at 1s (`HEALTH_PART`), so they fit inside fleet's 1.5s and the image healthcheck's 3s.
- `s3` is whether a `HEAD` of the bucket answered 2xx and a stored file could be read, both inside 1.25s. the file is one of the last 4 small ones this api read for somebody (one byte of it, at most every 5s, nothing is written or listed). an api that just started knows 4 posted chat or board pictures, which it takes from the database at random, so it can tell before anyone opens a picture. the start waits for that question at most 0.5s, an answer that comes later still counts, and when the database gives none the api starts knowing no file. when it fails or takes over 0.3s the others are asked too, with one that is not there. an api that knows fewer than 4 fills up with files that failed for people since the last one that worked. `s3` is false when 4 different files fail and none can be read, or when the storage does not even say 404 for the missing one. so an empty bucket, deleted files and a few damaged ones are fine. what it does not see: a storage that reads but refuses uploads, one that lost its old files, for an api that has read a new one since, and a lost storage while the api knows fewer than 4 files: a site with fewer pictures, a database that did not answer at the start, or known files that were deleted since. when most old files are lost and new uploads work, an api that just started can say `false` beside older ones that say `true`. then the roll refuses it (`has no storage while another api has it`) and beta is not promoted. it says `true` again as soon as it reads one good picture, so open one that loads on that api, or bring the files back. an api that starts without storage answers with `s3: false` and says `true` once the bucket is there, with no restart. `s3_endpoint` is `http://s3:8333` while `S3_ENDPOINT` is `off`, otherwise the url in `.env`; `s3_bucket` is the bucket name. not part of `ok`: a bucket the api cannot reach does not 503 the site. the container's login is not in this answer.
- `errors_dropped`: how many reports the rate limit refused in the current 10-minute window. a number that climbs is a page in a loop somewhere.
- `emotes` is the count of group emotes (`null` when postgres did not finish it in 0.5s, its own `statement_timeout`, or it took over 1s in all), `pages` whether the published pages have an `index.html`. neither is part of `ok`.
- `draining: true` shows up, and `ok` goes false with a 503, while the api is draining for a restart.
- `up_secs` resets when a process restarts, and with several api instances behind one address each answer carries its own instance's. so a lower `up_secs` alone is not a restart: now minus `up_secs` is when that process started, and a start newer than every one seen before means "api restarted at 03:12", with no docker access.


## what the pages report

one function, `report()` in `frontend/src/infra/report.ts`. five places call it:

- `<RouterProvider onError>` — a render crash inside a page, once per crash, with react's component stack and the route pattern (`/profile/:name`), so one broken page is one row however many names hit it. `createRoot(root, { onUncaughtError })` stays as the last resort for a crash outside the router (the crash page itself, say).
- `window` `error` — a throw in a handler or a timer. react does not see those.
- `window` `unhandledrejection` — a promise nobody caught.
- `events.ts` and `rt/client.ts` — a `soft` report when the shared worker socket fails and the tab falls back to a socket of its own, with `phase` `events` or `rt`. not a crash, the product working worse.
- `request()` in `api.ts` on a 5xx the api itself answered — the api dying, seen from outside. not caddy's 502/504 while the api restarts, not a network failure (those are the box being down, and the monitor's job). sent after the body is read, so it carries the api's own error text; the path goes without its query string. a 4xx is not a report: the api said no, nothing broke.

what goes in one report:

| field | what |
|---|---|
| `kind` | `crash` `error` `rejection` `soft` `api` |
| `message` | 500 chars max. something that is no `Error` of this page and prints as `{}` (an error of another frame or a browser add-on) sends its kind, and its message only if it is an error: 120 chars max, without anything from the first quote mark to the last, addresses past the site, IP addresses, or keys (19 letters or 8 digits in a row, or 12 letters and digits in a jumble) |
| `stack` | 8000 chars max. the component stack for a crash |
| `page` | `location.pathname`, `/profile/billy` |
| `phase` | for `soft`: which socket fell back, `events` or `rt` |
| `build` | `BUILD` of `infra/build.ts`: the page's `<meta name="build">`, `dev` when it has none |
| `ua` | `navigator.userAgent` |
| `extra` | whatever else the caller passed, like `source` (file, line, column) for an `error` |

the api adds `env`, `ip` (from caddy's `X-Forwarded-For`, like login), `me` (the login, if any) and `at`.

- transport: `navigator.sendBeacon('/api/errors', json)`, fallback `fetch` with `keepalive`. sendBeacon sends `text/plain`, so the api reads the raw body, not the json extractor.
- the same message inside 30s is not sent again. a budget per kind per page load: 20 each, `api` 5; then that kind goes quiet. a render loop otherwise produces thousands, and an api that is down for an hour would crowd out the one crash that mattered.
- a crash shows `CrashPage` ("something broke. a report went out. a reload usually fixes it.", a reload button) instead of react router's default page. it only displays; the report already went.
- production builds emit hidden sourcemaps: a `.map` beside each hashed asset, not referenced from the js, so browsers never fetch it. a minified stack from `/admin` plus that map, through any source-map tool, gives the file and line back.
- `npm run dev` reports too, to whichever backend the proxy points at, with `build: "dev"`.

## the api side

| | route | does |
|---|---|---|
| POST | `/api/errors` | raw body ≤ 16 KB (413 above that), parsed as the json above. 204 always, also when rate limited and when the debug database is down. 400 only for a body that is not that json, or a `kind` outside `crash` `error` `rejection` `soft` `api`. control characters are stripped from every field; `extra` over 2 KB is clipped. 60 per ip per 10 min, 2000 total per 10 min, counted in redis like the login limits: the ip's count is checked first and the total only bumped for a report that passed it, so one page in a loop cannot spend everyone's budget. drops are counted and shown as `errors_dropped` in `/api/health`. redis down: the report is logged, not stored. every accepted report is also one `warn` line in the api log: `docker compose logs -f api` is a working dashboard on day one |
| GET | `/api/errors?limit=&since=&kind=&page=` | newest first, `limit` ≤ 500 (100). needs an admin (below): 401 otherwise, 404 when no admin is configured at all, so the route does not exist for anyone else. 503 `no debug database` when the api has no `DEBUG_DATABASE_URL`; 500 `database error` when it has one and the database does not answer. `since` is rfc3339 ending in `Z`, or url-encoded: a bare `+` in a query string is a space |

who is an admin:

- `ADMIN_NAMES=billy,alice` in `.env`: those accounts, by the login cookie. that is what `/admin` in the pages uses. each name must already have an account on that box (sign up, or `./scripts/deploy.sh passwd <name>`); a name without one is dropped at boot, with an error line in the api log.
- `OPS_TOKEN=<long random string>` in `.env`: `Authorization: Bearer <that>`. for a machine, the monitor later. 16 characters at least; shorter is ignored, with a warn line at boot. `openssl rand -hex 32` makes one.

what a report says about a person: the ip, the login name if there was one, the user agent, and the page path, which for `/profile/billy` is the profile they were reading. kept 14 days, visible to every name in `ADMIN_NAMES` and to whoever holds `OPS_TOKEN`. that is the trade for knowing what broke for whom; keep the admin list short and do not point `/api/errors` at anything that keeps it longer.

## the debug database

a separate **database**, same postgres container. not a table in `nodentity`, not a schema in it.

- `DEBUG_DATABASE_URL=postgres://nodentity:${POSTGRES_PASSWORD}@database:5432/debug`. the api makes the database at boot when it is missing (`nodentity` is the superuser in this compose, its password is `POSTGRES_PASSWORD` in `.env`, which `deploy.sh` makes, and the api already runs its own schema the same way), then its one table.
- a lazy pool, 1 connection, 1s to get it. the api never waits for it and never fails because of it. missing, down, full: the report goes to the log and the request still gets its 204.
- peek: `docker compose exec database psql -U nodentity -d debug`. wipe: `docker compose exec database psql -U nodentity -c 'DROP DATABASE debug WITH (FORCE)'`, then `docker compose restart api` and it makes the database again on its way up. `FORCE` because the api's pool keeps a connection open (its healthcheck probes the debug database every 15s); a plain `DROP` says `being accessed by other users`. `pg_dump nodentity` never sees it.
- rows older than 14 days go, and the table is capped at the newest 20000 rows. housekeeping runs 60s after boot, then hourly.
- a second postgres container with its own volume is the upgrade if this table ever eats the disk. not needed first. a `docker-entrypoint-initdb.d` script was the other way to make the database; it only runs on an empty volume, so an existing droplet would never get it.

```sql
CREATE TABLE IF NOT EXISTS client_errors (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  env text NOT NULL, build text, kind text NOT NULL,
  page text NOT NULL, phase text, me text, ip text, ua text,
  message text NOT NULL, stack text, extra jsonb
);
CREATE INDEX IF NOT EXISTS client_errors_at_idx ON client_errors (at DESC);
ALTER TABLE client_errors ADD COLUMN IF NOT EXISTS machine text NOT NULL DEFAULT '';
```

## /admin

in the pages, for a name in `ADMIN_NAMES`. the droplet's own `/api/health` at the top (env, release, build, postgres, redis, debug db, s3, emotes, uptime, and "N dropped this window" when the rate limit is refusing reports), then the last errors, newest first, filter by kind and page, click a row for the stack and the extras. refreshes every 10s; after a 401, 404 or 503 it stops polling (nothing will change until someone edits `.env`), and when a refresh fails it keeps the last list with `as of <time>` on it. anyone else sees "log in as an admin".

## the monitor box

`monitor/docker-compose.yml` runs the api image as `api monitor` (`api/src/monitor.rs`), compose project `monitor`: one container, one volume, `restart: unless-stopped`, and a caddy in front under the profile `tls`. on the edge machine `./scripts/deploy.sh stats` runs it with `monitor/beside-app.yml`, which puts it on the app's `nodentity_stats` network as `stats`. on a box of its own (an e2-micro does: it pulls the image, nothing to compile):

```
git clone <repo> && cd slop-stream-architecture/monitor
cp .env.example .env
docker compose --profile tls pull && docker compose --profile tls up -d --no-build
```

with `STATS_TARGETS=prod=https://1.2.3.4,dev=https://5.6.7.8`, `STATS_TOKENS=prod=…,dev=…`, `STATS_ALERT_WEBHOOK=…`, `MONITOR_IMAGE` and `STATS_GITHUB_*` in that `.env`. the page is then `https://<its name>` through its caddy, or `ssh -L 3002:127.0.0.1:3002` and http://localhost:3002 without the `tls` profile. moving it off the edge machine, step by step: `docs/metrics.md`, "the monitor on a box of its own".

- **stop it**: `docker compose -p monitor stop` (on the edge machine, from the repo). `docker compose -p monitor down` removes the containers and keeps the history volume. never with `-v` unless the history should go.
- **logs**: `docker logs -f monitor`. a box going down is a `warn` line with the reason; the monitor itself carries on.

per box in `STATS_TARGETS`:

| every | asks | keeps |
|---|---|---|
| 15s (`CHECK_EVERY_SECS`) | `GET /api/health`, 5s to answer (`/health` when that is a 404 and the box is an agent alone). the self-signed cert is not checked: an ip has no name to check against | up or down and since when; the last answer (build, env, postgres, redis, debug db, uptime); the latency; an hourly tally for the 24h and 7d percentages |
| 60s (`ERRORS_EVERY_SECS`) | `GET /api/errors?limit=50`, for each box in `STATS_TARGETS` with an api, from the first that answers: the names in `STATS_API_SOURCE`, then the one that answered last, then every fleet node's api at `http://<node ip>:4000` with the node token from fleet's `/stats-targets`, then the box itself with its own token (`STATS_TOKENS=prod=…,dev=…`, or one `OPS_TOKEN` for all). an agent alone (port 4300, or health at `/health`) is only asked itself. every api writes to the hub's one `debug` database, so a hub whose `/api/*` caddy routes to a node still reads its reports; a fleet node's card shows the rows with its name | the newest 100 reports, with stack and extras. `errors_from` names the api that answered. with no source the page says why |
| 15s (`CHECK_EVERY_SECS`), a probe in `STATS_PROBES` | `GET <url>`, 5s, no redirect followed, no token. an http answer under 500 is up, a 5xx is a miss | the same as a box's health, plus a timing row (kind `probe`) and the misses in its error history |
| 15s (`METRICS_EVERY_SECS`) | `GET /api/metrics` with the same token: that box's agent (`docs/metrics.md`) | the newest sample, and an hour at 15 s, a day at 2 min and a week at 15 min of host and container numbers in `/data/metrics.json`; then the rings of the lines that had errors since, into `/data/errors.json` (500 a line, 20,000 a box, 7 days) |

- **down** is `DOWN_AFTER` (3) failed rounds in a row, dated from the first miss, so one lost packet is not a page. a miss while up shows as "1 missed check: <why>" on the page and nowhere else. **up** again comes with the downtime. an agent that misses as many pulls is an `agent-down` event, and `agent-up` when it is back. all of them go to the log, the page's event list, and `STATS_ALERT_WEBHOOK` when set (an agent going down with its box is left to the box's own alert), as json `{"content": …, "text": …}`: a discord webhook reads the first, slack and most others the second. that webhook is the one thing a monitor cannot keep in-house; leave it empty and the page and the log are the alert.
- **storage** is `s3` in the health answer. it never makes a box down, because `ok` ignores it: failing `/api/health` would take every api out of rotation over pictures. `DOWN_AFTER` answers in a row with `s3: false` are `<name> storage DOWN: pictures and uploads fail`, and as many `true` in a row after that `<name> storage UP after <time>`. the first box in `STATS_TARGETS` and the fleet's machines share one storage, so they make one alert between them, under that box's name. an answer that isn't a 200 says nothing about storage and starts the count over. both go to the log, the event list (`service-down`, `service-up`) and `STATS_ALERT_WEBHOOK`. a chat, events or voice check that keeps failing, and an api instance that stays stopped or runs without answering, are told the same way (`docs/metrics.md`).
- **the outside checks** are `outside_checks` in the health answer: what this api's own asks to the picture check (OpenAI) and the human check (Cloudflare Turnstile) came to, counted in its memory since `since` (`api/src/outside.rs`). for each `working` (`null`: nothing asked yet), `failed_in_a_row` and `last_failed_at`. visitors' asks count, and the api's own (next line); reading health asks neither. no answer, no key, a 401, 404, 429 or 5xx, an unreadable answer and a wrong Turnstile secret are failures. so is every Turnstile answer outside 2xx that names no fault of the visitor's token (`missing-input-response`, `invalid-input-response`, `timeout-or-duplicate`) and is no `bad-request`, like Cloudflare's own 403 or 429 with `"success":false` in it: the visitor hears 503 then. a refused picture or a visitor who fails the human check is an answer. a picture the check cannot read (400, 413, 415, 422), one that is too big, no free slot and Turnstile's `bad-request` count as neither. `ok` and the status code ignore all of it, like `s3`, so a fault at OpenAI holds no release back and takes no api out of rotation.
- **the api's own asks**: each live api copy asks both checks itself, 15 to 60 seconds after its start, again 2 to 3 minutes later, 5 to 10 minutes after that and then every 10 minutes, so a fault shows with no visitor at all. it leaves an ask out when a visitor's was counted in the last 10 minutes. the human check gets the real secret and a made-up token: `invalid-input-response` means it works, `invalid-input-secret` that it does not. the picture check gets the one word `hello`, so a fault that hits only pictures is not seen this way. the second early ask is there for releases that follow each other: with one, a single copy that cannot reach a check would never come to 3 between two releases, and the alert would go on and off. no visitor waits for an own ask, and a failed one is not tried again before the next round. only the api role of a release image asks (`BUILD_VERSION` set, no role given), and only a check that is on and has its key: never a preview slot or a local build. a local stack that runs release images with real keys does ask. a day of three copies is about 432 asks to each service, plus up to 9 per release; on 2026-12-30 Cloudflare's plans page called verification requests unlimited and OpenAI's gave its lowest tier 250 a minute and 5,000 a day. in Turnstile's own numbers they are failed validations.
- how the two kinds of ask go together: for the human check an own good answer ends the whole row, the visitors' failures too, because it went to the same address with the same secret as theirs. for the picture check it ends own failures only: the failures visitors met stay in the row until a visitor gets through or the api restarts, so pictures that fail while words pass are still told, and `working: false` can stay after an outage until then. an own failure adds to visitors' failures of the last hour. when those are older, the row still counts them, but it keeps their `last_failed_at` until 3 own failures in a row came after them: so one slow own answer does not make old failures new, and `last_failed_at` can be earlier than the last own failure. the next own good answer takes the own failures out again, their time too. an outage that starts with nobody there while the copies still hold such old failures (picture check only) is told after about 30 minutes, not 10. a release forgets the visitors' failures too: during a fault that hits only pictures, the new copies' own good answers can end the alert about 15 minutes after a release, until visitors are refused again. an own answer that comes in after a newer visitor's counts for nothing. the times of the own asks never depend on a visitor's, and health has no time of a good answer and does not say whose ask it was: both would show in public when somebody logged in.
- the alert: when the rows of failures of all apis behind an address come to 3 for `DOWN_AFTER` rounds, `<name> human check DOWN: log in and sign up fail` or `<name> picture check DOWN: picture uploads fail`. so three apis that answer in turn make one alert, one api that alone can't reach the check makes one too, and a single slow answer makes none. a row whose last failure is over an hour old starts no alert. `UP after <time>` needs an answer that came after the failures: from an api whose own row it ends, from one that started after the last failure, or from one that works now and whose own last failure is the last one. the third is for an api that got its good answer while stats could not hear it for 15 minutes or more, because its row can be gone by then. so an api that last failed before the outage's last failure, or never did, proves nothing unless it started later. an api not heard for 15 minutes is taken as replaced: its row goes once the check works again, so a release in the middle of an outage neither ends it nor tells it again. these go to the log and `STATS_ALERT_WEBHOOK` only, not to the event list. a post the webhook refuses is not sent again. with nobody on the site three copies that all fail reach 3 with their first asks after a start, else within about 10 minutes (20 when a visitor was just there). they say nothing when a site key and a secret don't belong together (Cloudflare calls each token bad), and nothing when Cloudflare's widget already fails in the browser, because no ask reaches the api then.
- the reason is the api's own words when it answered (`503: postgres down`), caddy's code when the api behind it is gone (`502: caddy answers, the api behind it does not`), or the connect error (`tcp connect error: Connection refused`, `no answer in 5s`).
- a process that started later than every one heard at that address is an event too, "api restarted (had been up 3h 12m)". the start is the time of the answer minus `up_secs` (`api/src/monitor_starts.rs`), give or take the rounding and how long the answer took, so three instances answering in turn are not restarts. one that started before stats first heard the address is only learned.
- with several instances the uptime in brackets is the one that looks replaced: an older build first, then the one silent the longest. when two restart and the later one answers first, only that one is a line.
- the starts are in `/data/monitor.json`, so a restart of stats keeps them, and they move along when this box's clock is set. a clock set forward while stats is off can log each instance once. a machine that was paused starts later by this sum too: that is not a line, unless the pause was longer than the api had been up.
- a new `build` on such a process is "api build d668007 → 5ba44d7"; a new `version` is "release v12 → v13". so a deploy of three instances reads as up to five lines, a crash loop as a column of restarts, with no docker access to the box.
- a box keeps 200 events, and the page shows 30, newest first. a promote writes about 13 routine ones, so each group has places of its own and only takes more while the others leave room: down, up, off and on keep 60; an agent down or up, a roll that went back or ran out of its lease, and any kind it doesn't know 30; an api, chat, events, voice or storage down or up 20; a restart outside a deploy 25; heat 15; builds, releases, ordinary roll steps and a deploy's own restarts 50. a new `api build` accounts for 3 api restarts within 5 minutes of it (one just before it only up to 60 s), without one each `restarting` step of the api for 1; any more, or a build seen before coming back, count as outside a deploy. of the 30 shown, 10, 4, 3, 3 and 1 are held for the newest of the first five groups, and the rest are the newest lines left, so an outage stays for days of deploys while routine lines between it and the newest drop out. a text is cut at 300 characters. the grouping is in `api/src/monitor_events.rs`; an older stats reads the file too, but drops its oldest lines first, so a rollback of stats loses the held outages with the next deploys, and it forgets which restarts stood alone.
- its memory is one file, `/data/monitor.json` in the volume, rewritten after every round as a temp file and a rename. a restart or a rebuild keeps everything; a name removed from `STATS_TARGETS` is forgotten, a renamed one starts over. `docker exec monitor cat /data/monitor.json` is the whole database.
- the page (`api/src/monitor.html`, built into the binary; no node, no vite) polls `GET /api/monitor` every 5s. the tabs are host, containers, endpoints and calls. the host tab has a row of machine cards on top (up/down/off, cpu, memory, load), a click picks one, and under it that box's graphs and its card, in a sidebar whose edge drags from 180 to 600 px: the pill, the 24-hour bar, the health grid (greyed while down, showing the last answer), the events, the error table, a row opening on click, then the host graphs over 1h, 24h or 7d. the rest is in `docs/metrics.md`. plain html and js, every string through `textContent`: the reports come from strangers' browsers.
- the monitor asks for its own sign-in, github only: an allowlisted GitHub id may sign in, and with any of the `STATS_GITHUB_*` id, secret or allowlist empty nobody does. no caddy in front holds a password. it listens on loopback, behind the app's caddy on the edge machine and its own caddy elsewhere; when that one is not up, `ssh -L` to that loopback port is the door, and the page still asks for the sign-in. `GET /health` on it answers `{ ok, up_secs, targets, build }` for whoever watches the watcher.
- what it is not: alerts on cpu use or memory (the graphs are there, the thresholds are not yet; a hot cpu and a nearly full disk do alert: `docs/metrics.md`).

## the stats site

https://stats.nodentity.xyz is the monitor beside the stack on the edge machine: compose project `monitor`, on the app's `stats` network (`nodentity_stats`) that only caddy shares, its port on loopback only. caddy's `https://stats.nodentity.xyz` block proxies all of it with `Cache-Control: private, no-store` on every answer, and the monitor asks for its own sign-in: a form at `/` until the browser holds a session, a 401 from every `/api/monitor*` data route without one. it watches `STATS_TARGETS` (empty: this box alone, as `https://frontend`) with `STATS_TOKENS` or this box's `OPS_TOKEN`, and posts down and up to `STATS_ALERT_WEBHOOK`. every box runs an `agent` for its numbers, reached at `/api/metrics` with that box's `OPS_TOKEN`.

- **the login**: github only, `STATS_GITHUB_CLIENT_ID`, `STATS_GITHUB_CLIENT_SECRET` and `STATS_GITHUB_ALLOWED_IDS` in `.env`, then `./scripts/deploy.sh stats`. `deploy.sh stats` refuses to start the monitor while the id or secret is empty or the allowlist is not a comma list of numbers, and names the key. a session lasts 30 days from its last use, kept on the monitor's data volume, so a restart or redeploy keeps everyone signed in; a new client secret signs everyone out (`docs/metrics.md`, "sign in").
- **another vm**: deploy the stack on it with an `OPS_TOKEN` in its `.env`; on the edge machine add it to `STATS_TARGETS` (`edge=https://frontend,vm2=https://<its ip>`) and its token to `STATS_TOKENS` (`vm2=<token>`); `./scripts/deploy.sh stats`.
- the stats site cannot report the edge machine itself down: it is on it. it does report the app on it down (caddy, api, database), since app deploys and outages leave it running. `monitor/` on a box of its own also sees the box die.
- the page goes through the app's caddy, so it is away for the seconds caddy is recreated, unless `STATS_HTTPS_PORT` and a cloudflare origin rule send it to the monitor's own caddy (`docs/metrics.md`, "the page while the app's caddy restarts").

the whole story, what each number means, who can reach what, and the cert: `docs/metrics.md`.

## dev vs prod

a dev *environment* is a second droplet with the same compose and `ENV_NAME=dev` in its `.env` (or nothing, and it is that droplet's hostname). a second stack on the same box does not work, 80/443/7883 collide. laptop dev is already covered: `BACKEND=https://<dev droplet> npm run dev`. the monitor watches both; `env` separates them in every table.

## rolling this out

on a droplet that already runs the stack, the first update is by hand, once: `./scripts/deploy.sh --pull` would run the *old* script, which knows nothing about `BUILD` (and does not hand over to the pulled one), so every image it rebuilt would say `dev`, and later pulls would relabel only what they rebuild. instead:

1. `git pull --ff-only`.
2. in `.env`: `ENV_NAME` (or leave it empty for the hostname), `ADMIN_NAMES`, `OPS_TOKEN` (16+ characters). `./scripts/deploy.sh` appends the missing keys with their defaults, but set them now so the first boot has them.
3. every name in `ADMIN_NAMES` needs an account on that box already: sign up at `/signup`, or `docker compose exec api api passwd <name>` after the api is up. a name without one is dropped at boot with an error line, and `/admin` says "admins only" for it.
4. `./scripts/deploy.sh`, the full one. this round every service restarts: the new images carry `BUILD`, so they are new images whatever the cache says.
5. `curl -k https://<ip>/api/health`: `version` is the release the deploy recorded (`v<n>`; `null` until a run ended well after the first tag), `build` is the image tag (the last commit that touched `image-paths`; HEAD when that was the last commit), `debug_db` true. then `/admin` as one of the admin names.

from then on `./scripts/deploy.sh --pull` is the normal update again, and it rebuilds only what the pull changed.

## later, not now

- **grafana + prometheus + loki**: when you want egress per box and every container's logs searchable in one place.
- **certificates the monitor can check**: the boxes have `nodentity.xyz` behind cloudflare now, and the monitor sits behind caddy with a login (the stats site), but each origin still has a self-signed cert, so the monitor checks none. a cloudflare origin ca cert per box, and the monitor pinning it, would close that.

## code

- `api/src/debug.rs` — the debug database (create, schema, lazy pool, retention), `POST` and `GET /api/errors`, the admin check.
- `api/src/main.rs` — the wider `/api/health`, `ENV_NAME`, `BUILD`, `started`.
- `api/src/timings.rs`, `voice/src/timings.rs` — each process's timings on `:9300`: routes, calls, sessions and their direction (`docs/metrics.md`).
- `frontend/src/infra/report.ts` — `report()`, the window hooks, the peer snapshot.
- `frontend/src/main.tsx`, `router.tsx`, `app/CrashPage.tsx`, `app/admin/AdminPage.tsx`, `infra/events.ts`, `infra/rt/client.ts`, `infra/api.ts`.
- `docker-compose.yml`, `deploy.sh`, the three dockerfiles (`api/`, `voice/`, `frontend/`), `.env.example` — `BUILD`, `ENV_NAME`, `ADMIN_NAMES`, `OPS_TOKEN`, `DEBUG_DATABASE_URL`.
- `api/src/monitor.rs` — `api monitor`: the rounds, the events, the file, the webhook, the metrics history, `GET /api/monitor`, `GET /api/monitor/metrics`, `/timings`, `/architecture`. `api/src/monitor.html` — its page. `api/src/architecture.rs` and `architecture.json` — the containers graph.
- `api/src/agent.rs` — `api agent`: the host and container numbers, `GET /api/metrics`. `docker-compose.yml` (`agent`, the `stats` network), the Caddyfile's stats block, `deploy.sh stats`. `api/Cargo.toml` gives reqwest a tls stack for it (rustls with ring, which the tree already had).
- `monitor/docker-compose.yml`, `monitor/Caddyfile`, `monitor/.env.example` — the monitor's own compose project and caddy, on the edge machine or a box of its own. `monitor/beside-app.yml` — the overlay that puts it on the app's `nodentity_stats` network on the edge machine.
- `test/errors.js` — a report lands, a bad body is 400, the route hides without an admin, health has the new fields, a thrown error in the page shows up in the api log, `/admin` renders. a step it cannot check off-box (no `OPS_TOKEN`) is `SKIP`, not `PASS`; locally it deletes the rows it inserted afterwards.
- `test/monitor.js` — local only: runs the monitor's compose file as a throwaway project on the stack's network, watching this stack and a dead address. up with the stack's own build, down with a reason after `DOWN_AFTER` rounds, error reports pulled when there is a token (`SKIP` otherwise), the local box's host and container numbers through its agent (`SKIP` without a token), the page shows both and draws a box's graphs, a restart keeps the events. removes everything it made.
