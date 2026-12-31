# nodentity

an anonymous boards forum. post without an account; log in for groups, dms and follows.

## pages

- `/` — the boards, the threads you were on last, the busiest groups and the news
- `/board/<board>` — the board's threads, and its archive. a thread is `/board/<board>/<thread>`
- `/groups` — groups, each a server with channels, roles and voice
- `/profile/<name>` — a person's page
- dms with dm calls, follows, notifications under the bell, presence next to a name
- **log in / sign up** — a name and a password. optional. see `accounts.md`

## what runs

the live site runs on two machines. **the edge machine** is rented, in a data center, and every visit reaches it through Cloudflare. **the home machine** is at home and keeps everything that has to be kept. a private tunnel joins them.

every program, what it does and what breaks without it: `architecture.md`, with pictures in `architecture-picture.md`. the same, to click through, is on the stats page under **containers**, **architecture**. in short:

```mermaid
flowchart LR
  browser[browser] --> cloudflare[Cloudflare]
  cloudflare --> frontend
  browser -->|sound and picture of a call| voice
  subgraph edge[the edge machine]
    frontend --> cache
    frontend --> voice
  end
  subgraph home[the home machine]
    api
    chat
    database
    redis
    s3
  end
  frontend --> api
  frontend --> chat
  cache --> frontend
  api --> database
  api --> redis
  api --> s3
  chat --> redis
  chat --> database
```

- **frontend**: the front door (Caddy). it hands out the page files and sends every other request to the right program
- **cache**: keeps public answers for a few seconds up to five minutes, for visitors who are not signed in
- **voice**: calls, with cameras and screens. off while `VOICE_SECRET` is empty. see `voice.md`
- **api**: boards, accounts, groups, dms, follows, notifications, profiles, uploads
- **chat**: the one live line every open tab holds (`/rt`), and group chat. see `rt.md` and `chat.md`
- **events**: the live line from before `/rt`. it still runs, the pages of today don't open it
- **database**: Postgres. accounts, posts, groups, dms
- **redis**: never written to disk. who is online, who is in a call, limits, the news for open pages, and group chat
- **s3**: every uploaded file (SeaweedFS). `S3_ENDPOINT` in `.env` can point at another bucket

there are four copies of the site: live, and the previews beta, alpha and charlie. a preview has programs of its own and uses live's accounts, posts and files. see `slots.md`.

## how a change goes out

versions go out by themselves. after a merge to `main`:

1. GitHub builds the images, the packed programs (`.github/workflows/images.yml`).
2. the stats page sees the new version and has the deploy runner put it on beta.
3. live takes a train: every two hours, on the even hours in Chicago, it gets the newest version that beta has run well for 20 minutes, one copy of a program at a time. a pull request with the `hotfix` label goes after one minute.
4. stats checks live. if it is not healthy, live goes back to the version before.

a version that changes the database in a way the old code can't live with waits for a person. calls (`voice`) are only updated by hand. the stats page updates itself from `main`. alpha and charlie change only from the **deploys** tab on the stats page. see `slots.md`.

## start your own copy

on a server of your own, everything on one machine:

```
git clone <repo> && cd slop-stream-architecture
./scripts/deploy.sh
```

it prints a url. open it. click through the warning.

nothing is compiled on the server. every push to `main` makes github build the images (`.github/workflows/images.yml`) and push them to `ghcr.io/<you>/nodentity-<x>:<commit>` and `:v<n>`; `./scripts/deploy.sh` pulls the images for the last commit that changed them and records the release, which `/api/health` says under `version` (`./scripts/deploy.sh --images v12` pins one by number). a deploy before the action finishes says so and does nothing.

## update your own copy

- `./scripts/deploy.sh --pull` — pull the repo, then the images for that commit. new settings land in `.env` with defaults
- `./scripts/deploy.sh api` — only the api
- `./scripts/deploy.sh frontend` — only the pages
- `./scripts/deploy.sh voice` — only voice (drops every call). skipped while `VOICE_SECRET` is empty
- `./scripts/deploy.sh` — everything again
- `./scripts/deploy.sh --prune-deploy` — the disk is full of old builds and images: drop them first, then deploy
- `./scripts/deploy.sh prune` — health check, then drop old app image tags and dangling images. volumes, postgres, redis and seaweedfs are never touched (`scripts-and-config.md`)
- `./scripts/deploy.sh passwd <name>` — prints a new password. there is no email, so no reset

## building yourself

`./scripts/deploy.sh --build` compiles the images on the machine it runs on instead of pulling them.

to try unpushed changes on the box without compiling there, `./scripts/ship.sh --to gcloud:<vm>` on the laptop builds for the box, sends the images over ssh and prints a tag; `./scripts/deploy.sh --images <that tag>` on the box starts them and pulls nothing. `--to you@1.2.3.4` for a box that is not on gcloud.

## test

- `./scripts/test.sh` — on your laptop: playwright's own chromium against the docker stack there. `--help` lists the suites
- `./scripts/test.sh https://1.2.3.4` — the same against the server

## look inside

- `./scripts/manage.sh --db` — the database in a terminal. read-only
- `./scripts/manage.sh --redis` — every key with its type and ttl
- `./scripts/manage.sh --to you@1.2.3.4 --db` — the same against the box, over ssh
- `./scripts/seed.sh 5` — five accounts that look like people. names and passwords land in `.seeded-users`

## working on the pages

`cd frontend && npm install && npm run dev`. open `http://localhost:42069`. edits show up live.

- `BACKEND=https://1.2.3.4 npm run dev` — the server. no docker needed
- plain `npm run dev` — the docker stack on this machine (`./scripts/deploy.sh --build` first)

put `BACKEND=...` in `frontend/.env` to make it stick.

## ports to open

- 80 and 443, tcp. the site.
- 7883, udp. voice.
