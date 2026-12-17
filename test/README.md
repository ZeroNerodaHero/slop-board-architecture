# test

browser tests, playwright. do not run the js files by hand unless you know the env.

```
# from the repo root
./scripts/test.sh
./scripts/test.sh https://1.2.3.4
./scripts/test.sh --all
HEADED=1 ./scripts/test.sh
```

needs node and google chrome. a fake camera is used. stream names are fixed, so one person at a time per server.

the default suite is listed in `scripts/test.sh`: e2e, dup, chat, auth, groups, follows, dms, notifications, errors, presence, about, socials, rt, rt-page, voice (`VOICE=1` for its voice server part). a local docker stack also runs regress and monitor. `--all` adds redeploy.

`voice-video.js` and `voice-spike.js` are not in the default suite; `./scripts/test.sh voice-video` runs the first. `voice-spike.js` needs `video voice` running with VOICE_DEV_OPEN=1 (VOICE_URL, default ws://127.0.0.1:7881/ws) and checks two browsers hear each other.

`about-drag.js` is not in the default suite and needs no server stack: it loads the watch page from a vite dev server of `frontend/` (`BASE_URL`, default http://localhost:5173) with an empty about, opens the editor and drags a block from the add list straight onto the empty page, then drags another onto the first, at a wide and a narrow size.

`chat-jitter.js` is not in the default suite and needs no server stack: it loads the watch page from a vite dev server of `frontend/` (`BASE_URL`, default http://localhost:5173), fills the chat with fake lines in every chat view on desktop and phone sizes, and checks frame by frame that typing one line never moves the chat, that new lines stay stuck to the bottom with no bounce, and that a scrolled-up chat does not move when lines arrive.

`about-inline.js` is not in the default suite and needs no server stack: it loads the watch page from a vite dev server of `frontend/` (`BASE_URL`, default http://localhost:5173) with a mocked about, types the heading in place, leaves with esc, bolds through the format bar, makes a list with `- `, adds a link row, and on a phone checks tap to select, tap to type with the dock and `done`.

`words-fit.js` is not in the default suite and needs no server stack: it loads a vite dev server of `frontend/` (`BASE_URL`, default http://localhost:5173) with a mocked api, opens the recovery words modal and the unlock sheet's word grid on desktop and at 390px at text sizes 100% and 125%, puts every 8-letter bip39 word into the view, quick check and input grids, and checks that no word is clipped or ellipsized (`scrollWidth <= clientWidth`), that the grid stays inside the modal, and that the view has 3 columns on desktop and 2 at 390px.

`soak.js` needs no server either: it starts `video` (`VIDEO_BIN`) and `video dummy` with `STREAMS` (4) single-layer vp8 dummies, keeps `STEADY` (3) watchers on, and churns more every `CHURN_MS` (2000, at most `MAX_CHURNERS`): previews, quick aborts, hidden/full/small toggles, and a `BLOCKED` share (0.3) whose offer has no ice candidates, so ICE never completes and video ends them as `peer gone`. it samples video's rss every `SAMPLE_MS` for `MINUTES` (20) and prints the slope after warm-up; `OUT` keeps the json, `LOG` video's output.

`fleet/pair-test.sh` needs no server stack: it builds a small alpine image, starts a hub and two nodes as containers with `NET_ADMIN`, invites them with `scripts/pair.sh --invite --ssh` and joins them with `--join`, and checks that nodes can't reach each other, that bad keys and reserved names are refused, that parallel joins get different addresses, that a node has no login on the hub (forced command only, no port forwarding, pinned host key, tokens work once), that postgres stays closed to untrusted nodes, that the primary lock follows the WireGuard key, that `slop-fleet-hub priority` saves and refuses the right values, that a node can't run or publish hub-only services, and that unpair and revoke cut a node off at once and keep it out. `ENGINE="sudo podman"` or `ENGINE=docker` (the default).

`fleet/replica-test.sh` starts a hub postgres and a node replica as containers, sets the replica up with the real `slop-fleet-hub secrets <node> database-replica` and the `database-replica` command from `fleet/node.yml`, and checks the replication role, slot, TLS, streaming, read-only, the api's health and read-your-writes queries, that only trusted nodes allowed a replica get one, that the old `stream`/`stream` login is gone, and that `replica remove` cleans everything up. same `ENGINE` switch.

`fleet/fleet-test.sh` runs `api fleet` against a real Caddy container, a fake node and a fake hub api, and checks signing, the health hysteresis, and that a healthy node takes the traffic before the hub, which takes over when the node fails or dies.

`fleet/ctl-test.sh` runs `api node-ctl` against the real `ctl-docker` and `agent-docker` proxies: signatures, replays, skew, the `stream` label rule, lifecycle, exec, that a shell only opens in app services and never in a container holding the docker socket, and every docker call the proxies must refuse. `DOCKER_SOCK` is the engine socket (a podman `system service` socket works).

`fleet/admin-test.sh` runs `api fleet` with a postgres and node-ctl and drives the fleet login: password plus 2fa, `ADMIN_NAMES`, cookie flags, host and origin checks, CSRF, one-time shell tickets, the shell itself, `/stats-targets` and the monitor reading it, lockout, that a shell into a socket proxy is refused, and that `fleet_audit` rows can't be changed. both need `cargo build -p api`.

`fleet/dbpass-test.sh` runs `deploy.sh`'s database password step against a postgres container: a new password on first boot, an old `stream` install moved over, and a failed move leaving `.env` alone.
