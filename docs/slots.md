# deployment slots

Four slots. Each one holds an image tag.

| slot | host | who can open it | database | deploys |
| --- | --- | --- | --- | --- |
| main | nodentity.xyz | everyone | `nodentity` | only Promote in stats |
| alpha | alpha.nodentity.xyz | the github allowlist | `nodentity` (no migrations) | every merge to main, when the variable and secrets below are set |
| beta | beta.nodentity.xyz | the github allowlist | `nodentity` (no migrations) | the deploy api, or the stats page |
| charlie | charlie.nodentity.xyz | the github allowlist | `nodentity` (no migrations) | the deploy api, or the stats page |

Alpha, beta and charlie are closed unless `ADMIN_GITHUB_CLIENT_ID` and `ADMIN_GITHUB_ALLOWED_IDS` are set. An empty allowlist is a 403, not a redirect. The check is `slot-gate` on the edge, the same api image as main, not the slot's image. It sends you to `https://admin.nodentity.xyz/api/github/slot-start?slot=<slot>`, which uses the admin site's existing github login. A one-time code (60 seconds, single use) comes back to `https://<slot>.nodentity.xyz/_slot/finish`, and that host sets `__Host-slot`. No `Domain`, so a slot cannot read another's cookie or main's.

Main's login cookie is already host-only. A page on a slot is still same-site with `nodentity.xyz`, so the edge also sets `connect-src 'self'` on the three preview hosts and strips a `Domain` attribute off `Set-Cookie`. Caddy sets `Host` to the preview name and drops a client `X-Forwarded-Host` before the gate sees the request. The handoff always returns to `https://admin.nodentity.xyz`. Voice stays the shared edge SFU. `/voice` on a preview host is proxied to it, after the gate.

## what a slot runs

On the data node, one compose project per slot (`fleet/slots.yml`, project `slot-alpha` and the same for beta and charlie):

- `slot-<slot>-frontend` is caddy, publishing the pages image at that tag. It listens on `10.66.7.2` only: alpha `14011`, beta `14012`, charlie `14013`. `slot-up.sh` looks for that address up to five times, a second apart. When the machine has a wireguard link or a `/etc/wireguard` config naming `10.66.7.2` and the address still is not there, it stops instead of binding `127.0.0.1`. With no wireguard at all it binds `127.0.0.1`. `SLOT_BIND` overrides both. `test/fleet/slot-bind-test.sh` checks this.
- `slot-<slot>-backend` is one `nodentity-api` process with the argument `slot`. It serves the api on 4000, chat on 4101 and events on 4102. It is not published on the host. Its `BUILD` is the one baked into its image, not main's, so `/api/health` on a slot shows the slot's own build.

Both keep 3 log files of 10 MB each, as every long-running compose service does. `test/fleet/log-cap-test.sh` fails when a compose service that is not `restart: "no"` has no such cap, or when a new compose file is not in its list. Docker sets the cap when it creates a container, so a changed cap takes effect at the next recreate, which starts an empty log.

When `fleet/slots.yml` or `slots/Caddyfile` changes the frontend's settings, the next deploy of each slot recreates its frontend too, and the slot refuses connections until the new backend is healthy. If that deploy is cut off or the backend never gets healthy, the frontend stays down; deploy the slot again.

The frontend sits only on its project's own network and proxies to `slot-<slot>-backend` by container name (`slots/Caddyfile`, `{$SLOT}`), never to the service name `backend`: every slot's backend joins the same node network, where `backend` would answer for all three. `test/fleet/slot-upstream-test.sh` fails if two slots can share an upstream name. The backend joins the node's docker network so `database`, `redis` and `s3` resolve. Redis uses a different db index (alpha 1, beta 2, charlie 3) and the key prefix `slot:<slot>:`. Every slot uses the live data: main's `DATABASE_URL` (`nodentity`), the same redis server, the same S3 bucket. A slot differs from main only in its api and frontend code. No slot runs migrations; each waits for main's schema. `slot-up.sh` stops if main's database is not `nodentity`, and the slot backend exits on any other database or `SLOT_MIGRATE=1`. `test/fleet/slot-db-test.sh` checks this.

A build with a destructive migration (a drop, a rewrite or a delete of data) must not go on a slot. It would reach production rows. Promote it to main instead, through the usual review.

S3 is the same bucket as production.

## who can deploy what

Stats keeps a flag per service: `ai can deploy` and `follows main promote`. The defaults are in the api. Admin-web, admin-api, blog and stats start with ai deploy on and promote off. Voice starts with both off, and a promote still leaves it out unless the dialog ticks it. The user-facing services follow promote and are not ai-deployable onto main.

The flags live on the stats page under the `settings` tab, in `deploy permissions`: one card per service with both toggles, filter tabs for all, ai can deploy, follows main and manual (both off), and `reset defaults`, which asks first and then saves all twelve in one `POST /api/monitor/slots/flags`. A toggle saves only its own service and sends both flags as they are on screen, so flipping the second toggle while the first is still saving keeps the first change; saves for one service go out one after another. `GET /api/monitor/slots` gives `default_ai` and `default_promote` on every service row next to `ai` and `promote`, read from the api's defaults, so the page never carries its own copy. The switches and `reset defaults` are disabled unless `/api/monitor/me` shows a github editor (`editing` is `on`), since the flags endpoint takes nothing else. A refused save puts that service back to its saved flags, recounts the filter tabs, and opens the note dialog: one refusal shows the service and the error, two name both services (`fleet and api refused`), and more show how many (`3 saves refused`). Refusals that land while the note is open join it; closing the note starts a fresh list.

The flags live in the monitor's data dir (`slot-state.json`). Unknown service names are dropped. The deploy api checks them again. A token cannot promote and cannot change flags. Promote and flag changes need the stats github allowlist (`STATS_GITHUB_ALLOWED_IDS`), not a password account that can edit.

`POST /api/monitor/slots/deploy` with `{"slot":"beta","version":"v12"}` puts that tag on a preview slot. The same path with `"slot":"main"` and a `services` list only deploys services whose ai flag is on. `POST /api/monitor/slots/promote` with `{"version":"v12","voice":false}` rolls main. Both want `Authorization: Bearer`. The bearer is `SLOTS_DEPLOY_TOKEN` (16 characters or more) or, for promote and flags, the stats github cookie. A wrong token and a missing cookie are the same 401. A deploy, promote or flag change is 60 tries per ten minutes per address, and 240 across every address, so a new `X-Forwarded-For` does not reset the cap. Reading the page is separate, so the five-second refresh is not that cap. Every deploy, promote or flag try, including the refused ones, is a line in `slot-audit.jsonl` on the monitor. A read of the slots without a sign-in is refused with 401 and not written there, so anonymous reads cannot push deploy lines out of its 500.

A deploy to a preview slot whose recorded version is already that version is refused with a 409 and `{"error":"alpha is already on v12"}`, and the refusal is a line in the audit file. A slot with no record is never refused. To put a preview slot back on the version it runs on purpose, for example one first started with `slot-up.sh`, send `"redeploy": true`: `{"slot":"alpha","version":"v12","redeploy":true}`. That runs, writes the record and the audit line as any deploy does. A promote is refused only when it is an exact duplicate of one that finished while it waited its turn: the same version and the same services. The monitor remembers every promote of the current version that finished, with its services, so with three queued (with voice, without, with voice again) the third is refused because the first finished after it arrived. That list is cleared when a run fails, times out or puts another version on the slot, so a promote that adds or drops voice is not a duplicate (`{"error":"main is already on v12"}`). The monitor tells this from a counter it keeps in memory, not from the clock, so a clock step cannot let two run or refuse a later one; after a restart nothing counts as a duplicate. A promote back to the recorded version otherwise runs, since main also moves through `deploy.sh` and the token's main deploys, which do not write the record. Promote has no flag, and the stats page never sends `redeploy`.

Just before the runner is called, the slot's record is replaced by one with no version, `"pending": true` and the version asked for in `"asked"`, and the audit file gets a `started` line. A token deploy to main gets the `started` line too, though its record is not kept. The answer overwrites it as above; a busy answer puts the previous record back exactly, since nothing ran. While the run is going `/api/monitor/slots` says `"running": true` for that slot and the page shows it as deploying, in blue. If stats is restarted, crashes or is killed mid-run, the script usually goes on in the runner but no answer is written, so stats has lost track of it: the new monitor finds the pending record and says `"lost_track": true`, and the page shows the version as unknown with an amber "lost track" pill and "stats restarted during v12" under it, offers every version, and refuses nothing because of it. A timed-out record keeps `"asked"` too.

Main has one more source: a promote writes its release row in the deploy log part-way through, at the end of the edge step (`deploy.sh --images <tag> …` records it through `fleet`, with the tag's commit), before the cache step and the node roll. The node roll writes none, so a promote is one row. On the edge that step checks only the containers the edge runs (`fleet`, `agent`, `frontend`); before, it waited for `api`, `chat` and `events`, which run on the node, failed there and never wrote the row. A record that fails is a loud warning and the promote goes on; `./scripts/deploy.sh release v12` on the edge writes it afterwards. That row does not override a record that is running, timed out or lost track when its release is the version that run asked for, so main shows "deploying" with "v12 in progress" for the whole run in every tab, then the timed-out ("v12 may still finish") or lost-track state, with every version offered, until a later run or a row for a different release says otherwise. A row for another release, such as a later deploy by hand, still wins.

On the page the four states read apart: deploying is blue ("deploy in progress"), timed out is amber ("may still finish"), lost track is amber ("stats restarted mid-run"), and failed is red ("last deploy failed"). The next run through the api writes a real record.

Runs go one at a time on the monitor, and that is the only queue: the runner never waits for its own lock. If a script is still running there, it answers at once with a 423 and `{"error":"runner is busy with an earlier run"}`; the monitor answers the caller the same way, writes `busy` in the audit file, and leaves the slot's record as it was, because nothing ran. The page shows those words in its note. A caller who gives up while still waiting its turn never runs. A run that has started finishes and writes its record and audit line even if the caller hangs up. The monitor waits up to 15 minutes for the runner. When that wait runs out the run may still be going, so it is not called failed: the caller gets a 504 and `{"error":"timed out, may still finish"}`, the audit line says `timed out`, and the slot's record is marked `"timed_out": true` with no version. The page says "deploy to beta timed out, may still finish" (or "promote to main …"), and the box shows the version as unknown with "may still finish". A retry while that script is still running gets the busy answer, so nothing queues behind it. This is only for a wait after the runner took the request: a connection that is refused or never completes means no script started, so it is `runner is unreachable` and a failure.

Every ssh call a run can reach sends a keep-alive every 15 s and gives up after four missed answers, so a dead connection ends the step with an error instead of keeping the runner busy: the two in `scripts/slot-apply.sh` (`slot-up.sh` on the node, `slop-node --roll`) and the one in `scripts/deploy.sh` (`node_pages`, which `deploy.sh --images … frontend` reaches during a promote). The runner's ssh config below sets the same two options for the node, so a call to it added later is covered too. There is no overall deadline on a run: stopping a deploy part-way is worse than a slow one.

A run that fails clears the slot's record in the same save as the audit line (`"failed": true` in `/api/monitor/slots`), because nothing is then known about what the slot runs: the page shows the version as unknown, and any version, the old one included, can be sent again.

Versions are `v` plus a release number (`v12`, not `v01`, not `latest`) or 7 to 40 lower-case hex digits. Slot names are the four above. Nothing else reaches a shell.

The stats page can also start a deploy from a row of the `builds on disk` table. Its `deploy` button opens a short choice. The first line names the row, then come alpha, beta and charlie, then main set apart below a rule; opened above the button the order is reversed, so main is always the line farthest from it. Every entry sends a release name, never the build hash: the version the build carries itself when the agent reports one, else the one release name the slot's picker offers whose commit starts with the row's build. A build hash is the commit that built the image and a tag sits on the merged commit, so for a merge commit no name matches. Each preview entry shows what the slot runs now and what it would get, as the slot box names it (`v698 → v699`, `unknown → v700`); main does the same (`v853 → v846`). No such name reads `no version for this build`, and more than one reads `several versions for this build`. The build hash itself is never sent. An entry reads `current` and cannot be pressed when the slot already runs that version or that build. It reads `deploying` and cannot be pressed while the slot is running. Lost track, timed out and failed say so and stay pressable, as on the boxes. The whole button is disabled with a hint for a build that is not a commit hash (`no image for this build`), for anyone but a github editor (`edit with github to deploy`), and before the slot states have loaded (`slot states not loaded`). An entry ignores presses for 500 ms after the choice opens or changes, and ignores double clicks; a row button ignores presses for 500 ms after the table is redrawn, and while a slot picker is open it only closes the picker. A press only calls the same step a picker row calls, so it opens the same deploy confirm with the same checks, and that confirm is still the only thing that sends. It never sends `redeploy`.

Main is the last line and the strictest. It takes the same version as the preview slots and opens the promote confirm the main box's own picker opens for it, with voice unticked; that confirm, its arming, its re-read and its send are unchanged. Its states, first match wins: `deploying` while main is running a promote, whether the server reports it or this page sent it; no version or several versions, as for the slots; `current` when the build is current on every machine that reports pages or main already runs that version, whatever main's record says, so a failed record never offers to re-roll what is live (retrying that is a job for the main box); lost track, timed out and failed, which say so and stay pressable; then the direction. The direction compares the row's version number with the release name the line shows main running, reading the leading number of hand-deploy names such as `v853+a1f05a2`: lower reads `roll back`, higher reads `promote`, and when main's number cannot be read (a commit hash, `unknown`, the live-pages fallback) or is the same it reads `replace` in the warning tint, never `promote`. `deploying`, the version words and `current` cannot be pressed. It is never focused when the choice opens, and Home, End and an arrow from a slot entry stop at the last slot; one more separate press of that arrow within 1.5 seconds, past the rule, reaches it. A held arrow never does, and the first press's arm is dropped by any other key, by focus leaving that entry, by a poll that changes the choice and by a refused press. `roll back` compares the row's version with the release main is shown running, so a main on a commit hash that names `v850` reads `roll back` for `v699`. Enter, Space and a click on it follow the same 500 ms arm and double-click rule as the slots, and a held Enter does not press it. A press on any entry first redraws the choice from live data; if anything drawn (the word, the versions, whether it can be pressed) has changed, the press only redraws and re-arms, so the confirm never opens for a line the owner did not see. At every width the choice is placed so that main never lies on the promote confirm, whether that is the bottom sheet of a phone or the centred box of a wider window: the page measures where the confirm will sit (a hidden copy of it, with 8 px to spare) and tries below the button, then above, first with the whole choice clear of it and then with main clear; then it shifts the choice further from the button; and if none of that works it scrolls the row up, by whole pixels with one to spare, and places it again. If even that cannot work (a short window with the row near the top), the choice may cover its own button, with main at the top and clear of the confirm. A fully visible row button always opens the choice.

## alpha on merge

`.github/workflows/images.yml` has a `deploy alpha` step at the end of the `release` job, after the images are pushed and the tag exists. It runs only when the repository variable `ALPHA_AUTO_DEPLOY` is `true`, and posts with the repository secrets `SLOTS_DEPLOY_URL` and `SLOTS_DEPLOY_TOKEN`. The url has to be exactly `https://stats.nodentity.xyz/api/monitor/slots/deploy`. With the variable unset the step is skipped. Beta and charlie are not in that workflow.

## beta follows main

Stats deploys beta to every new `v<n>` tag by itself. Only beta: the slot is hard-coded, and alpha, charlie and main are never touched by it. It is on when `SLOTS_RUNNER_URL` and `SLOTS_RUNNER_TOKEN` are set and `STATS_VERSIONS_REPO` is not `off`; `STATS_BETA_FOLLOWS_MAIN=off` turns it off.

Every 10 seconds, with the tag list the pickers use, stats takes the newest tag. The list loads every 10 minutes, and sooner when `nodentity-api:v<n+1>`, `nodentity-pages:v<n+1>`, `nodentity-voice:v<n+1>` and `nodentity-slots-runner:v<n+1>` are all in the registry after the newest tag `v<n>` and the git tag `v<n+1>` is on github (asked with `git ls-refs` on `github.com/<repo>.git`, which costs no API quota): the images workflow pushes the tag last, so stats loads the list again at that check, 4 times at most per tag, and a new tag goes to beta within about 10 seconds of its push. `POST /hooks/new-build` (no sign-in, nothing in the request is read) runs that check at once; it answers 202, or 429 within 10 seconds of the last one. It names no tag: every rule below still applies. The registry check is anonymous and costs no github calls; a tag compare for its migrations is asked once per live and tag pair (again after 10 minutes when it held or failed). When it is newer than beta's recorded version, stats checks anonymously that `ghcr.io/<owner>/nodentity-api:<tag>` and `nodentity-pages:<tag>` both exist (the two images `fleet/slots.yml` runs). A missing image, or a registry that does not answer, means wait for the next poll. Then it posts the same plan as `POST /api/monitor/slots/deploy` to the runner, as `auto`, so the run shows in the slot audit and the deploys table like any other.

- One run at a time. A deploy already running, in stats or in the runner (its 423), means try at the next poll. Nothing is queued.
- A failed or timed-out run leaves beta as the runner left it. Stats does not roll back and does not try that tag again for 6 hours; a newer tag goes at once. A run cut off by a stats restart counts as tried.
- A tag that already went to beta is not sent again, so moving beta back by hand holds until the next new tag.

Bots read it at `https://stats.nodentity.xyz/health`, under `beta_follows_main`. Without sign-in it has `on`, `status`, `version`, `at` (when it last checked) and `last` (`action`, `at`, `version` of the last auto run, the `deploy` below); signed in, or with the slots deploy token as a bearer, it has everything below. `status`, `version` and `at` are the last check, written on every check, nothing to do included: `current v848`, `waiting for images v849 (…)`, `registry did not answer for v849 (…)`, `runner busy, v849 waits`, `deployed v849`, `failed v849 (…)`, `timed out v849, …`, `error v849, retry after 05:00 utc`, `held at v840 by hand`, `refused v849 (…)` or `no version tags (…)`. `deploy` is the last auto run: `version`, `status` (`started`, `ok`, `error` or `timed out`), `error`, `at`. `failed` is true while that run failed, `on` says whether it is switched on, and `waiting_for_images` names a tag whose images are not all in the registry yet. The same object is `follow` in `/api/monitor/slots`. The first check runs at startup, loading the tag list itself when the background load has not finished, then one every 10 seconds. The stats log has one `beta follows main: <status>` line per check; a failed run is an `ERROR` line. On the deploys tab the beta box says `follows main`, `<tag> waiting for images`, or `auto <tag> failed` in red.

## live follows beta

Stats promotes main to the newest build that beta has stayed healthy for 1 minute since it landed (`WINDOW_SECS` in `api/src/live_follow.rs`), even when beta has since moved to a newer build, so main merging every few minutes cannot keep live stuck. It is on when `SLOTS_RUNNER_URL` and `SLOTS_RUNNER_TOKEN` are set; `STATS_LIVE_FOLLOWS_BETA=off` turns it off.

Every 10 seconds, and at once when beta follows main finishes a deploy, stats reads beta's `/api/health` at `STATS_BETA_URL`. Beta is healthy when that answers 200 with `ok`, stats has a settled beta deploy on record, and no `slot-beta-*` container the agents report is stopped, unhealthy, or has restarted since the window began. Error reports do not say which slot sent them, so a restart or an unhealthy container stands in for an error spike. One bad check, a beta version that is not newer than the last, or more than 3 minutes without a check starts the minute again. A newer beta version does not: each build keeps its own clock from when it landed, and while beta stays healthy the newest build past 1 minute is the one promoted, so a build every 90 seconds still goes live one after another. Beta's version is the one stats last deployed to beta (its slot record), never beta's health, so a stale `build_version` cannot hide a newer beta. A slot's `/api/health` `build_version` is its own tag: `slot-up.sh` writes `BUILD_VERSION=<tag>` instead of copying live's. Live's version is the one main's pages carry, else live's `/api/health`.

When that build is newer than live's:

- Stats asks github to compare the two tags (`/compare/<live>...<beta>` on `STATS_VERSIONS_REPO`). A `.sql` file under a `migrations/` folder that is new and has only `CREATE TABLE`, `CREATE INDEX` and `ALTER TABLE … ADD COLUMN` with a `DEFAULT` or without `NOT NULL` is additive. Anything else in it, an edited, renamed or removed migration, a compare that is not `ahead`, or one with 300 files or more, holds that version: nothing is promoted until main reaches it some other way, a person's promote included. The hold is written to the slot audit as `hold` by `auto`, with the file and the statement. A compare that does not answer is tried again at the next check.
- The promote is the promote button's run: `slot-apply.sh promote main <tag> <services>` through the runner, as `auto`, with every service whose `follows main promote` flag is on. Voice never goes. Admin-web and admin-api go only when `admin/` changed between the two tags, and blog only when `blog/` did, whatever their flags say. A merge that only touches `admin/` or `blog/` still gets its own tag (the images workflow retags the unchanged images), so it reaches live this way. The runner hands the script the live version as `SLOT_FROM` and sets `SLOP_DEPLOYER=auto`, so the deploy log row says `auto`.
- Admin and blog run on the node over the same ssh as the roll: `./scripts/deploy.sh admin keep <live>` tags each running admin image `nodentity-admin-*:rollback-<live>`, then `./scripts/deploy.sh admin deploy` builds from the node's checkout at the tag's commit. Blog does the same.
- Then stats checks live: `/api/health` must say `ok` with the new version (24 tries, 5 seconds apart), then `/`, `/news`, `/api/news`, `/api/boards`, the first board's page and its `/api/boards/<slug>/threads` must each answer 200, signed out.
- A failed check rolls back: the same promote run for the live version before, with `SLOT_ROLLBACK=1`, so admin and blog go back to their `rollback-<live>` images (`./scripts/deploy.sh admin rollback <live>`) instead of being built. The rollback is in the slot audit as `rollback` by `auto` with why. A rolled back, failed or timed-out version is not tried again; a newer beta version is.
- One run at a time: a beta deploy or a promote in stats, the runner's 423, or the deploy lock (`.deploy.lock`, which `deploy.sh` and `slot-apply.sh` take with `flock`; a held lock makes `slot-apply.sh` exit 75, which the runner answers as 423) all mean try at the next check.

Bots read it at `https://stats.nodentity.xyz/health`, under `live_follows_beta`. Without sign-in it has `on`, `status`, `version`, `at` (when it last checked) and `last` with `action`, `at`, `version` and `from`; signed in, or with the slots deploy token, it has: `on`; `status`, `version`, `from` (live's version) and `at` are the last check (`promotes v902 at 06:03Z, healthy 1m of 2m`, `current v902, beta v902 is not newer`, `beta unhealthy (…), its 2m start again`, `held v902 (…) until someone promotes it`, `runner busy, v902 waits`, `promoted v902 from v901 with admin`, `rolled back v902 to v901 (…)`, `failed v902 (…)`, `v902 rolled back, waits for a newer beta or a promote`); `error` is why the last auto run failed or was rolled back, empty otherwise, and `failed` says the same; `held_version` and `held_reason` name a held version; `last` is the last auto run (`action`: `started`, `promoted`, `held`, `failed`, `timed out`, `rolled back` or `rollback failed`, with `version`, `from`, `at`, `error`, `services`). The same object is `live` in `/api/monitor/slots`. The stats log has one `live follows beta: <status>` line per check; a failed run or a rollback is an `ERROR` line. On the deploys tab the main box says `follows beta`, `held v902: <file> not additive`, or `auto v902 rolled back` (or `failed`) in red, with why on hover.

## stats follows main

Stats replaces its own container (the `monitor` compose project) with a newer `v<n>` tag when that tag changes the monitor. It is on when `SLOTS_RUNNER_URL` and `SLOTS_RUNNER_TOKEN` are set and `STATS_VERSIONS_REPO` is not `off`; `STATS_FOLLOWS_MAIN=off` turns it off. The monitor never swaps itself: it asks the runner, and the runner does what the stats redeploy skill does by hand.

Every 30 seconds stats takes the newest tag. When it is newer than the version stats runs (`BUILD_VERSION`, the `v<n>` tag every image carries, else `BUILD` when that is a `v<n>` tag; `BUILD` is the commit and is only shown), stats asks github to compare the two (`/compare/<running>...<newest>`, once per pair, again after 10 minutes when it failed). The monitor changed when the compare touches `api/src/monitor*` (the html pages too), `live_follow.rs`, `slot_ctl.rs`, `slots.rs`, `stats_follow.rs`, `github_gate.rs`, `stats_sessions.rs`, any other module the monitor calls (`MONITOR_FILES` in `api/src/stats_follow.rs`, which a test keeps in step with the code), `api/Cargo.toml`, `api/Dockerfile`, `Cargo.toml` or `Cargo.lock`. Anything else, `frontend/` or `api/src/chat.rs` say, leaves stats where it is.

- A change to `monitor/docker-compose.yml` or `monitor/beside-app.yml`, a compare that is not `ahead`, or one with 300 files or more holds the tag: it needs a hand deploy.
- A change to `api/src/agent.rs` adds `agents need a hand deploy` to the status. The agents are never touched.
- Stats asks only when beta follows main and live follows beta are idle: no run in flight, beta not being replaced, beta already on the newest tag, and live not counting down to a promote. Otherwise it waits for the next check.
- One try per tag. A failed, rolled back or cut off tag is not tried again; a newer tag is.

The runner answers `POST /stats` (`{"version": "<new>", "from": "<running>", "sign_ins": [...]}`, with `SLOTS_RUNNER_TOKEN`) with a 423 at once when it is running anything or when the shared deploy lock (`.deploy.lock`, the one `deploy.sh` and `slot-apply.sh` take) is held. Otherwise it takes that lock, answers 202 and, while holding it, checks out `<new>` in `SLOTS_ROOT` (see the checkout follows the tag) and runs `scripts/stats-follow.sh swap <new> <running>` from there. A rollback checks out `<running>` first. The swap changes nothing and the run ends `held`, naming the key and never its value, when `STATS_GITHUB_CLIENT_ID` or `STATS_GITHUB_CLIENT_SECRET` is empty or `STATS_GITHUB_ALLOWED_IDS` is not a comma list of numbers (exit 4, 5 or 6). Otherwise:

1. backs up the `monitor_monitor-data` volume to `backups/monitor-data-<time>.tgz` next to the checkout (mode 600),
2. tags the running monitor image `nodentity-api:rollback-<running>`,
3. pulls `nodentity-api:<new>` from `IMAGES` in `.env` (else `ghcr.io/<owner>/` from the git remote),
4. runs `docker compose -p monitor --env-file .env -f monitor/docker-compose.yml -f monitor/beside-app.yml up --dry-run -d --no-deps --no-build monitor` with `TAG` and `BUILD` set for that one command, and stops with nothing changed unless the only container it names is `monitor` and it says `Recreate`,
5. runs the same without `--dry-run`.

`.env` and its `TAG` are never written, caddy and the agents are never touched, and `deploy.sh stats` is never run. Then the runner reads the new monitor's `/health` (`STATS_HEALTH_URL`, default `http://127.0.0.1:3002/health`) every 2 seconds. It must answer `ok` with `version` (or `build`) the new tag, and when the sign-in file (`stats-github.json`) was on disk when stats asked, it must read `loaded` under `sign_ins`; a `damaged`, `unreadable`, `old` or `too big` file fails too. Not within 60 seconds, or a failed switch, runs `stats-follow.sh rollback <running>`, which brings `rollback-<running>` back up the same way, and the run ends `rolled back` (or `rollback failed`). `GET /stats` on the runner has the last run: `version`, `from`, `at`, `status` (`started`, `ok`, `failed`, `rolled back`, `rollback failed`) and `error`. The monitor that comes up next reads it and keeps it.

Bots read it at `https://stats.nodentity.xyz/health`, under `stats_follows_main`: `on`, `status` and `version` of the last check (`current v900`, `current v900, v901 has no stats change`, `v901 waits for beta follows main`, `held v901 (monitor compose changed), needs a hand deploy`, `held v901 (STATS_GITHUB_ALLOWED_IDS is not a comma list of numbers), needs a hand deploy`, `runner busy, v901 waits`, `swapping to v901 from v900`, `rolled back v901 (…)`), and `last` with `action`, `version`, `from` and `at` of the last swap, and `at`, when it last checked. Signed in it also has `failed` and the last swap's `error`. `/health` also says how the sign-in file read at startup under `sign_ins.github` (`loaded`, `none`, `damaged`, `unreadable`, `old`, `too big`, `not read`, `off`). The stats log has one `stats follows main: <status>` line per check.

The runner's `/stats` is new: until `slots-runner` is started again from an image with it (see updating the runner), stats says `refused v901 (the runner is older than stats follows main), tries again`, and the checkout at `SLOTS_ROOT` needs `scripts/stats-follow.sh`.

## when a follower fails

With `STATS_ALERT_WEBHOOK` set, stats posts to it once when a follower's run ends badly: `live deploy ROLLED BACK at 23:36Z: v902 to v901 (/news answered 502)`, and the same with `FAILED`, `TIMED OUT`, `ROLLBACK FAILED` for `beta`, `live`, `stats` and `runner`, or `CUT OFF` for a `beta` or `live` run that stats restarted in the middle of and a `stats` swap the runner has no record of. A promote by hand that leaves a node on the old build posts too, as `live`. A held version is not a failure and posts nothing. When beta, live or stats has not saved a check for 20 minutes (it stopped, or the disk is full), runs in flight not counted, it posts `beta deploys STOPPED: no check for 20m, last at 14:02Z`.

- One post per follower, version and outcome. What was posted is in `follow-alerts.json` in the monitor's data folder, so a stats restart, swap or rollback does not post it again. The same tag failing again after the 6 hour retry posts nothing new.
- A post that did not connect, or got anything but a 2xx, is tried again 7 more times over about an hour, also after a restart. One that was sent but got no answer counts as posted.
- A failure or a waiting post more than a day old is not posted, so setting the webhook does not bring up old runs.
- The posts are sent apart from the followers: a slow or broken webhook never holds a deploy.
- If `follow-alerts.json` cannot be written the alert still goes out, and the file is written at the next check that can. Only a restart before that can post it a second time.
- `ok` in `/health` stays `true` through all of this. The runner's swap check and docker's health check read it, so watch `last.action` and `at` instead.

When stats itself is down nothing is posted.

## the runner

The monitor container has no docker socket. It posts the plan to `SLOTS_RUNNER_URL` with `SLOTS_RUNNER_TOKEN` (32 characters or more). The runner is its own image, `nodentity-slots-runner` (the `runner` stage of `api/Dockerfile`): the same binary, run as root, with `ssh`, `git`, the docker CLI and `docker compose`. Its health check probes `SLOTS_RUNNER_BIND`, where any status line passes (`GET /` is a 405). The gate in `fleet/edge.yml` probes 8090 the same way, where no cookie gives a 401 or 403.

ssh refuses a config or key that root does not own, so the runner gets its own folder with only what it needs: the one key the node accepts, the node's line from `known_hosts`, and a short config. Once, on the edge (`<host>` is the host part of `SLOTS_NODE_SSH`, `<key>` the key that reaches it):

```
sudo install -d -o root -g root -m 700 /etc/slots-runner/ssh
sudo install -o root -g root -m 600 ~/.ssh/<key> /etc/slots-runner/ssh/id_node
ssh-keygen -F <hostname or ip of the node> -f ~/.ssh/known_hosts | grep -v '^#' | sudo tee /etc/slots-runner/ssh/known_hosts >/dev/null
printf 'Host <host>\n  HostName <hostname or ip of the node>\n  User <user>\n  IdentityFile ~/.ssh/id_node\n  IdentitiesOnly yes\n  StrictHostKeyChecking yes\n  ServerAliveInterval 15\n  ServerAliveCountMax 4\n' | sudo tee /etc/slots-runner/ssh/config >/dev/null
sudo chmod 600 /etc/slots-runner/ssh/*
sudo ssh -F /etc/slots-runner/ssh/config -o UserKnownHostsFile=/etc/slots-runner/ssh/known_hosts -i /etc/slots-runner/ssh/id_node -o BatchMode=yes <host> true
```

That key can still run any command the node user can. A key of its own with a forced command (`command="..."` in the node's `authorized_keys`, limited to `slot-up.sh` and `slop-node --roll`) is the next step.

The runner's settings live in one env file, `/etc/slots-runner/env`, owned by root with mode 600, with `SLOTS_RUNNER_TOKEN`, `SLOTS_RUNNER_BIND` (`10.66.7.1:3099`) and `SLOTS_ROOT` (the absolute path of this checkout), and `SLOTS_RUNNER_FOLLOWS_MAIN=off` when the runner should not follow main. The docker CLI reads `--env-file` itself, as the user who runs it, so every command below runs under `sudo`; without it the file cannot be read and `docker run` fails. Pull the image and check the file first, so a failure never leaves the box with no runner. From this checkout:

```
sudo docker pull "$IMAGES"nodentity-slots-runner:"$TAG"
sudo grep -cE '^(SLOTS_RUNNER_TOKEN|SLOTS_RUNNER_BIND|SLOTS_ROOT)=' /etc/slots-runner/env
```

The `grep` prints `3` (a count, never the values). Only then, and only when a runner is already there, `sudo docker rm -f slots-runner`, then:

```
sudo docker run -d --name slots-runner --restart unless-stopped --network host \
  --log-opt max-size=10m --log-opt max-file=3 \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v /etc/slots-runner/ssh:/root/.ssh:ro \
  -v "$PWD:$PWD" -w "$PWD" \
  --env-file /etc/slots-runner/env -e SLOTS_RUNNER_ENV_FILE=/etc/slots-runner/env \
  "$IMAGES"nodentity-slots-runner:"$TAG"
```

`SLOTS_ROOT` in the file must be the same path as `$PWD`. This is the exact shape the runner recreates itself with (see runner follows main); a runner started any other way is never recreated by it. The runner image has no `USER`, so the runner and its helper run as root and read the root 600 file themselves.

A failed `slot-apply.sh` is still `runner refused` to stats. `docker logs slots-runner` has the plan, the exit status and the last 4000 characters of its stderr, with passwords, tokens, bearer values and the user and password in a url replaced by `***`. The script does not get `SLOTS_RUNNER_TOKEN` or `SLOTS_DEPLOY_TOKEN` in its environment. git trusts only `SLOTS_ROOT`, not every directory.

`127.0.0.1` inside the monitor container is not the host. Point `SLOTS_RUNNER_URL` at `http://10.66.7.1:3099`. The monitor's docker networks reach that address through the host's `INPUT` chain, so ufw's default deny drops them. Only `monitor_default`, the monitor's own network, is let through. `nodentity_stats` is the network caddy shares with the monitor and stays out. When ufw is active and `SLOTS_RUNNER_URL` is `http://<ipv4>:<port>`, `./scripts/deploy.sh stats` deletes every rule with the comment `stats-to-slots-runner`, then adds `ufw allow proto tcp from <monitor_default subnet> to 10.66.7.1 port 3099 comment stats-to-slots-runner`. By hand: `docker network inspect -f '{{range .IPAM.Config}}{{.Subnet}}{{end}}' monitor_default`, then that rule. Check it with `docker exec monitor bash -c 'exec 3<>/dev/tcp/10.66.7.1/3099 && echo open'`.

The deploy api says `runner is not configured` when `SLOTS_RUNNER_URL` is empty or `SLOTS_RUNNER_TOKEN` is under 32 characters, `runner is unreachable` when the post does not connect within 10 seconds or fails on the way, and the runner's own error when it answers with one (`runner refused` for a failed script, or why the checkout did not move). The runner checks the plan again and runs `scripts/slot-apply.sh` with the words as arguments, not a shell string. One plan at a time.

`slot-apply.sh` for a preview slot runs `scripts/slot-up.sh` on this machine, or over `SLOTS_NODE_SSH` when that is set (otherwise `NODE_PAGES_SSH`, the same host the pages publish uses). For main it first has the node pull the api and pages images at the tag (`ssh` to `sudo git fetch -q --tags origin`, a refusal when the node's checkout has local changes, `sudo git checkout -q --detach <tag commit> && sudo ./scripts/slop-node --pull <tag>`, when something will roll or the pages are published there), and stops with nothing changed when that fails. Then it calls `./scripts/deploy.sh --images <tag> <services>` with the services named, never a full deploy, which pulls every image its targets need before it writes `TAG` to `.env`, publishes pages or purges Cloudflare, then `ssh` to `sudo ./scripts/slop-node --tag <tag> --roll api,chat,events` for the ones in that list. `slot-up.sh` pulls the slot's pages and api images before it writes the slot's env file, and recreates only the slot containers whose image, env or Caddyfile changed. A slot deploy also pulls the same pages and api images on the edge in the background, so the promote after beta's window finds them there. Voice is named only when the promote dialog ticked it. `deploy.sh admin deploy` and `deploy.sh blog deploy` run on the node over the same ssh (here when no node is set) after the roll, so a failed admin or blog build never holds back api, chat and events. Each step is its own `sudo ./scripts/deploy.sh ...` call, never `sudo bash -c`, since the node user may only sudo `./scripts/*`. They build from the node's checkout at the tag's commit. When one fails the script still exits 1 and names it.

## the checkout follows the tag

Every run takes `.deploy.lock` in the runner (busy, 423, when it is held), then, before any script, brings `SLOTS_ROOT` to the exact commit of the version it deploys: `git fetch --tags --force origin`, then `git checkout --detach <tag commit>`. So `slot-apply.sh`, `slot-up.sh`, `deploy.sh`, `stats-follow.sh`, `docker-compose.yml` and `fleet/hub.yml` always match the images. A rollback to an older tag checks out that tag's scripts. The script doing it (`api/src/checkout-release.sh`) is built into the runner binary, so it never runs from a stale checkout. Untracked files (`.env`, `.deploy.lock`) do not count. The runner runs git as root, so after every fetch, checkout and script it gives every root-owned file in `.git`, and every tracked path, back to the owner of `SLOTS_ROOT`, so a later `git pull` as that user works. The node gets the same script over ssh (`bash -s`, never `sudo`): the ssh user owns the node checkout and runs every git call there itself, so nothing in `.git` or the tracked files becomes root's. A checkout cut off halfway leaves files that differ from `HEAD`; when every such file matches the target commit or one of the 30 newest tags, the next run puts them back to `HEAD` and goes on, and any other change still stops it. Nothing runs, and stats shows why, when:

- the checkout has local changes: `the edge checkout has local changes, nothing ran`. `git status` in `SLOTS_ROOT`, then `git stash` or `git checkout -- .`.
- the tag is not in origin: `<tag> is not in origin, nothing ran`.
- origin does not answer within 120 seconds: `the edge could not fetch <tag>, nothing ran`.

`SLOTS_ROOT` stays on a detached HEAD after a run, so `deploy.sh --pull` by hand there says it has no upstream: `git checkout main` first. The node's checkout follows the same commit, so a hand `git pull` there also needs `git checkout main` first. A `SLOTS_ROOT` that is not a git checkout is left as it is.

## runner follows main

The runner replaces itself with a newer `v<n>` tag when that tag changes the runner. It is on unless `SLOTS_RUNNER_FOLLOWS_MAIN=off` is in its env file, and it needs `SLOTS_RUNNER_ENV_FILE` (the command above sets it).

After a beta deploy or a promote that ends ok (never a rollback, another slot, or a failed run), still holding the run and `.deploy.lock`, the runner compares its own tag (`BUILD_VERSION`, else `BUILD` when that is a `v<n>` tag) with the one it just deployed, in `SLOTS_ROOT` with `git diff --name-only`. The runner changed when that touches `api/src/main.rs`, `slot_ctl.rs`, `slots.rs`, `stats_follow.rs`, `runner_follow.rs`, `checkout-release.sh`, any other module the runner calls (`RUNNER_FILES` in `api/src/runner_follow.rs`, which a test keeps in step with the code), `api/Cargo.toml`, `api/Dockerfile`, `Cargo.toml` or `Cargo.lock`. Anything else leaves it where it is. A tag that failed or was rolled back is not tried again; a newer one is.

When it changed, the runner answers the run with `"runner_follows": "<tag>"`, then:

1. checks with `docker inspect slots-runner` that it was started the way above: network `host`, restart `unless-stopped`, and exactly the three binds (the docker socket, `/etc/slots-runner/ssh`, `SLOTS_ROOT`). Anything else stops here, nothing changed.
2. pulls `nodentity-slots-runner:<tag>` from the registry its own image came from.
3. starts a helper, `slots-runner-follow`, from that image (`--rm`, host network, the docker socket, `SLOTS_ROOT` and the env file read-only).

The helper checks that the env file has `SLOTS_RUNNER_TOKEN`, `SLOTS_RUNNER_BIND` and `SLOTS_ROOT` (keys only, never values), runs `docker rm -f slots-runner`, takes `.deploy.lock` as the old runner lets it go, and starts `slots-runner` from the new tag with the command above. It must answer `GET /` with `ok` and the new tag within 60 seconds; otherwise the helper removes it and starts `slots-runner` again from the old image, and the run ends `rolled back` (or `rollback failed`). Then it lets go of the lock and exits. The result is in `.runner-follow.json` in `SLOTS_ROOT`, which every runner reads.

The monitor does not send another run, ask for a stats swap, or count the runner idle until the runner says how the swap ended (2 minutes 30 at most), so nothing queues behind it.

Bots read it at `https://stats.nodentity.xyz/health`, under `runner_follows_main`: `on`, `status` (`current v927, v928 has no runner change`, `replacing v927 with v928`, `v928 rolled back, waits for a newer tag`, `off`), `version` (the runner's own tag) and `last` with `action` (`started`, `ok`, `failed`, `rolled back`, `rollback failed`), `version`, `from` and `at`. `at` is when the runner last answered stats. Signed in, `last` also has `error`. The runner has the same at `GET /follow` with `SLOTS_RUNNER_TOKEN`, and without `error` under `follows_main` in `GET /`. The runner log has one `runner follows main: <status>` line per check.

## updating the runner

A runner started with the command above follows main by itself (see runner follows main). One from before that, or started another way, is never recreated by this repo: it was started once by hand from a fixed image tag, so a stats deploy does not update it. The runner's binary comes from its image, and the scripts it runs come from the checkout on the edge at `SLOTS_ROOT`. A runner built with the checkout step moves that checkout to each tag itself; an older one never pulls it. After a change to the runner (this one, which makes the runner answer busy instead of queueing and adds the ssh keep-alives, among them), do all of this between runs, when no deploy is going, since a removed runner kills the script it is running:

1. Pull the checkout: `git pull --ff-only` in `SLOTS_ROOT`. Check it: `grep -c ServerAlive scripts/slot-apply.sh scripts/deploy.sh` gives `2` and `1`.
2. A box set up before the keep-alives also adds `ServerAliveInterval 15` and `ServerAliveCountMax 4` under the node's `Host` in `/etc/slots-runner/ssh/config`.
3. With the new `$TAG`, pull the image and check the env file as above, then `sudo docker rm -f slots-runner` and the `sudo docker run` above. Never remove the runner before the pull and the check have passed.

`GET /` on the runner says which build it is: `curl -s http://10.66.7.1:3099/` answers `{"ok":true,"build":"<commit>","version":"<tag>","when_busy":"answers 423","follows_main":{…}}`. A runner from before this change answers that with a 405 and queues plans behind a running one.

Mixed versions:

- a new monitor with an old runner works as before this change: the old runner never answers busy, so a plan sent while a script runs waits inside it, and may run after the monitor has given up on it.
- an old monitor with a new runner: the old monitor does not know the busy answer, so it reports `runner refused` and marks the slot failed although nothing ran. The next run puts it right. Update the runner and stats together.
- a new runner with old scripts (the image updated, the checkout not pulled): the runner answers busy and never queues, but the ssh calls have no keep-alive, so a dropped link to the node keeps it busy until the connection gives up on its own. Pull the checkout (step 1).

## dns

One record in Cloudflare, proxied (orange cloud), and nothing else:

| type | name | target |
| --- | --- | --- |
| CNAME | `*` | `nodentity.xyz` |

`https://*.nodentity.xyz` on the edge answers 404, so a random name does not serve main. The exact hosts (alpha, beta, charlie, stats, blog, admin) win over the wildcard. The origin certificate has to cover `*.nodentity.xyz` as well as the names it already has. This repo does not change Cloudflare.

## bring it up

On the edge, from this checkout, after the images exist:

1. Put `SLOTS_DEPLOY_TOKEN`, `SLOTS_RUNNER_URL` and `SLOTS_RUNNER_TOKEN` in `.env`. Put the same deploy token and `https://stats.nodentity.xyz/api/monitor/slots/deploy` in the github secrets `SLOTS_DEPLOY_TOKEN` and `SLOTS_DEPLOY_URL`, and set the repository variable `ALPHA_AUTO_DEPLOY` to `true`, when alpha should follow main.
2. Set `SLOTS_NODE_SSH` if `NODE_PAGES_SSH` is not already the data node.
3. Write `/etc/slots-runner/env` and start the runner with the command above. Leave it running.
4. `./scripts/deploy.sh stats` so the monitor picks up the `.env` and ufw lets it reach the runner.
5. `./scripts/deploy.sh --images <tag> api` so caddy comes from this checkout, then `docker compose up -d --no-deps slot-gate`. `ADMIN_GITHUB_CLIENT_ID` and `ADMIN_GITHUB_ALLOWED_IDS` have to be in the edge `.env` for the gate.
6. Add the CNAME above. Do not turn it on before the wildcard 404 is on the edge.
7. Deploy a preview slot from stats, or `curl -fsS -X POST https://stats.nodentity.xyz/api/monitor/slots/deploy -H "authorization: Bearer $SLOTS_DEPLOY_TOKEN" -H 'content-type: application/json' -d '{"slot":"beta","version":"v12"}'`.

Main does not move until Promote, or until live follows beta.

## what this does not isolate

- Alpha, beta and charlie use the production database. A bad build there can change production rows. It cannot run migrations against them, and a build with a destructive migration must not go on a slot.
- The slot container sits on the node's docker network. Redis has no separate user. A bad build can open db 0 itself.
- S3 is the production bucket.
- Admin and blog deploys build from the node's checkout at the tag's commit, not from the images. A node checkout with local changes stops the promote before anything changes.
- `slot-gate` is as trusted as the edge. The preview image never serves the gate.
