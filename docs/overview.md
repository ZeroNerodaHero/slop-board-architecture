# nodentity

an anonymous boards forum. post without an account; log in for groups, dms and follows.

## pages

- `/` — the boards, the totals and the news
- `/board/<board>` — the board's threads, and its archive. a thread is `/board/<board>/<thread>`
- `/groups` — groups, each a server with channels, roles and voice
- `/profile/<name>` — a person's page
- dms with dm calls, follows, notifications under the bell, presence next to a name
- **log in / sign up** — a name and a password. optional. see `accounts.md`

## what runs

`./scripts/deploy.sh` starts these. same names in the compose file.

```mermaid
flowchart LR
  certs -.->|https cert| frontend
  pages -.->|built pages| frontend
  browser[browser] --> frontend
  frontend --> api
  frontend --> chat
  frontend --> events
  frontend -->|voice setup| voice
  api --> database
  api --> redis
  api --> s3
  browser -->|voice packets| voice
```

- **frontend** — caddy. the pages, and the way through to the api, chat, events and voice
- **api** — boards, accounts, groups, dms, follows, notifications, profiles. also the html of shared links, so they get previews
- **chat** — group channels. see `chat.md`
- **events** — the data socket, one per browser on every page: presence and the pushes. see `status.md`
- **voice** — rust. group voice channels and dm calls, with cameras and screens. off while `VOICE_SECRET` is empty. see `voice.md`
- **database** — postgres
- **redis** — who is here right now, chat lines, and the stream of facts the pushes come from
- **s3** — a bucket on this computer (seaweedfs). pictures and uploads. `S3_ENDPOINT=off` in `.env` uses it. set that to a url, plus a key and a secret, to use a real bucket instead
- **certs** — makes the https cert for your ip, then quits
- **pages** — builds the react pages, hands them to frontend, then quits

## deploy

on the server:

```
git clone <repo> && cd slop-stream-architecture
./scripts/deploy.sh
```

it prints a url. open it. click through the warning.

nothing is compiled on the server. every push to `main` makes github build the images (`.github/workflows/images.yml`) and push them to `ghcr.io/<you>/nodentity-<x>:<commit>` and `:v<n>`; `./scripts/deploy.sh` pulls the images for the last commit that changed them and records the release, which `/api/health` says under `version` (`./scripts/deploy.sh --images v12` pins one by number). a deploy before the action finishes says so and does nothing.

## update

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

to try unpushed changes on the box without compiling there, `./scripts/ship.sh --to gcloud:test-machine` on the laptop builds for the box, sends the images over ssh and prints a tag; `./scripts/deploy.sh --images <that tag>` on the box starts them and pulls nothing. `--to billy@1.2.3.4` for a box that is not on gcloud.

## test

- `./scripts/test.sh` — real chrome against the stack on this machine. `--help` lists the suites
- `./scripts/test.sh https://1.2.3.4` — the same against the server
- `./scripts/test.sh --all` — also the redeploy test

## look inside

- `./scripts/manage.sh --db` — the database in a terminal. read-only
- `./scripts/manage.sh --redis` — every key with its type and ttl
- `./scripts/manage.sh --to billy@1.2.3.4 --db` — the same against the box, over ssh
- `./scripts/seed.sh 5` — five accounts that look like people. names and passwords land in `.seeded-users`

## working on the pages

`cd frontend && npm install && npm run dev`. open `http://localhost:42069`. edits show up live.

- `BACKEND=https://1.2.3.4 npm run dev` — the server. no docker needed
- plain `npm run dev` — the docker stack on this machine (`./scripts/deploy.sh --build` first)

put `BACKEND=...` in `frontend/.env` to make it stick.

## ports to open

- 80 and 443, tcp. the site.
- 7883, udp. voice.
