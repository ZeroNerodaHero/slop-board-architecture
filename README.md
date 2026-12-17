# nodentity

an anonymous boards forum, plus groups, dms and voice. live at https://nodentity.xyz.

a rust api, a rust voice box, postgres, redis, a local s3, and a react front end behind caddy. accounts are optional; posting on a board needs none. the long docs live in [`docs/`](docs/README.md). start with [`docs/overview.md`](docs/overview.md).

```
git clone https://github.com/ZeroNerodaHero/slop-stream-architecture.git
cd slop-stream-architecture
./scripts/deploy.sh          # on a server: pull images the github action built
# or, on a laptop with docker:
./scripts/deploy.sh --build
```

it prints a url. open it. click through the certificate warning.

## what you get

- `/` — the boards, the totals and the news
- `/board/<board>` — a board's threads, its archive, and `/board/<board>/<thread>`
- `/groups` — open servers, channels, roles, voice
- `/profile/<name>` — a person's page
- follows, dms, notifications, presence

## more machines

to add a home pc (or any linux box) to a server, make a one-time token on your own computer (the one that can reach the server):

```
./scripts/pair.sh --invite pc1                  # pick the gcloud project and VM from a menu
./scripts/pair.sh --invite pc1 --ssh user@host  # or any box you can ssh to
./scripts/pair.sh --list                        # who is paired
./scripts/pair.sh --revoke pc1                  # cut a machine off
```

then clone the repo on the pc and run:

```
./scripts/pair.sh --join <token>   # join
./scripts/pair.sh --unpair         # leave
```

it joins the pc to the server over wireguard, and the pc never gets a login on the server. the first invite on a gcloud VM asks before creating one firewall rule (udp 51820). see [`docs/fleet.md`](docs/fleet.md).

## work on the pages

```
cd frontend && npm install && npm run dev
```

open http://localhost:42069. by default this talks to the docker stack on this machine. to talk to a box instead, put `BACKEND=https://<ip>` in `frontend/.env` (see `frontend/.env.example`).

## tests

```
./scripts/test.sh                  # this machine
./scripts/test.sh https://1.2.3.4  # a server
./scripts/test.sh --all            # also the redeploy test
```

needs node and google chrome.

## update and stop

```
./scripts/deploy.sh --pull         # git pull, then the images for that commit
./scripts/deploy.sh api            # only the api
./scripts/deploy.sh frontend       # only the pages
./scripts/deploy.sh voice          # ends every call; it warns first
docker compose down                # stop. add -v to also drop the database
```

there is no email password reset: `./scripts/deploy.sh passwd <name>` prints a new one.

a full restart runbook (single services, a hard dev wipe, health, logs, a remote box) is not in this file on purpose; see `docs/overview.md`, `docs/debugging.md`, and `docs/scripts-and-config.md` (what `scripts/deploy.sh` does and its flags).

## ports

- 80 and 443, tcp — the site
- 7883, udp — voice and calls
- 51820, udp — wireguard, only after `./scripts/pair.sh`

## layout

- `api/` — http api, boards, chat, events, and monitor (one binary)
- `voice/` — webrtc for group voice and dm calls
- `frontend/` — the pages
- `scripts/` — deploy, ship, test, seed, pair
- `monitor/` — the monitor's own compose project, which watches every box; app deploys never restart it
- `docs/` — the human docs
- `.github/workflows/images.yml` — builds the images on every push to `main` that touches them

## env

copy `.env.example` to `.env` only if you start compose by hand. `./scripts/deploy.sh` writes it. names only: `PUBLIC_IP`, `ADMIN_NAMES`, `OPS_TOKEN`, `BOARD_ANON_KEY`, `BOARD_POSTER_KEY`, `S3_ENDPOINT`, and the rest in that file. do not commit `.env`.
