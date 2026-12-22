# test

browser tests, playwright. do not run the js files by hand unless you know the env.

```
# from the repo root
./scripts/test.sh
./scripts/test.sh https://1.2.3.4
HEADED=1 ./scripts/test.sh
```

needs node and google chrome. a fake camera is used.

the default suite is listed in `scripts/test.sh`: auth, groups, follows, dms, notifications, errors, presence, socials, rt, voice (`VOICE=1` for its voice server part). a local docker stack also runs monitor.

`voice-video.js` and `voice-spike.js` are not in the default suite; `./scripts/test.sh voice-video` runs the first. `voice-spike.js` needs `voice` running with VOICE_DEV_OPEN=1 (VOICE_URL, default ws://127.0.0.1:7881/ws) and checks two browsers hear each other.

`chat-jitter.js` is not in the default suite and needs no server stack: it loads a group page (`/groups/jitter`, with the group api mocked) from a vite dev server of `frontend/` (`BASE_URL`, default http://localhost:5173), fills the chat with fake lines in every chat view on desktop and phone sizes, and checks frame by frame that typing one line never moves the chat, that new lines stay stuck to the bottom with no bounce, and that a scrolled-up chat does not move when lines arrive.

`chat-older.js` is not in the default suite and needs no server stack: it loads a group page (`/groups/older`, with the group and chat api mocked) from a vite dev server of `frontend/` (`BASE_URL`, default http://localhost:5173) and scrolls the chat up on desktop and phone sizes. it checks that every older page loads until the first line, that the line being read stays in place while a page loads above it, that lines cut from the top by new ones do not move the text, that a jump to an old line lands on it and can be read up from, that a jump pauses the chat only when it ends away from the bottom (a quote off and on screen, a short channel, over 500 loaded lines, a line or a picture that comes in on the way, a chat still gliding down), that a switch to a shorter channel or a deleted line right as an older page lands does not take the page down (the list still holds its old rows for a frame or two there), that search results close back to the same place, that a page that fails is not asked for in a loop, and that a channel too short to scroll asks once. `WEBKIT=1` runs the desktop cases in webkit, `ONLY=<text>` runs the cases with that text in the name. restart vite after an edit, or the page holds two copies of the chat code.

`words-fit.js` is not in the default suite and needs no server stack: it loads a vite dev server of `frontend/` (`BASE_URL`, default http://localhost:5173) with a mocked api, opens the recovery words modal and the unlock sheet's word grid on desktop and at 390px at text sizes 100% and 125%, puts every 8-letter bip39 word into the view, quick check and input grids, and checks that no word is clipped or ellipsized (`scrollWidth <= clientWidth`), that the grid stays inside the modal, and that the view has 3 columns on desktop and 2 at 390px.

`draft-upload.js` is not in the default suite and needs no server stack: it loads a board and a thread from a vite dev server of `frontend/` (`BASE_URL`, default http://localhost:5173) with a mocked api whose picture uploads take 1.5s and stop at 10, sends a new thread and a reply while the draft autosave is still uploading, and checks that every picture is uploaded once and the post goes out, also after the draft is closed and opened again and after an upload fails.

`kept-files.js` is not in the default suite and needs no server stack: it loads a board and a thread from `frontend/` (`BASE_URL`, default http://localhost:5173, best a production build) with a mocked api, attaches pictures to replies and new threads, removes, posts or deletes them, forces garbage collection and counts the `File` objects left in the tab: only those a saved draft lists may stay, and a draft opened again still sends its pictures.

`monitor-mock.js` is not in the default suite and needs no server stack: it starts `monitor-fake.js`, a small server on a random 127.0.0.1 port that serves `api/src/monitor.html` from the checkout (`PAGE=<path>` serves another copy) and answers every route the stats page asks with fixed data, on a still clock (every answer the same) or a live one (the check clocks move), with switches for new samples, errors, status flips and delays. it runs the page tests from `monitor-page.js` against it, then checks that polls never swap the page's parts, keep open reports, focus, selection and scroll, that the sidebar notices and counters never move what is under them, that the header holds still, that a deploy confirm posts once, and that the builds-on-disk table and its per-row deploy choice open only the existing confirms (switches `disk: 'mixed'`, `rescan`, `setDeploys` and `setSlots`). chrome is told to resolve no other host, every request elsewhere is aborted and fails the run, and so does any write the test did not name. `ONLY=<test,…>` runs some.

`fleet/pair-test.sh` needs no server stack: it builds a small alpine image, starts a hub and two nodes as containers with `NET_ADMIN`, invites them with `scripts/pair.sh --invite --ssh` and joins them with `--join`, and checks that nodes can't reach each other, that bad keys and reserved names are refused, that parallel joins get different addresses, that a node has no login on the hub (forced command only, no port forwarding, pinned host key, tokens work once), that postgres stays closed to untrusted nodes, that the primary lock follows the WireGuard key, that `slop-fleet-hub priority` saves and refuses the right values, that a node can't run or publish hub-only services, and that unpair and revoke cut a node off at once and keep it out. `ENGINE="sudo podman"` or `ENGINE=docker` (the default).

`fleet/replica-test.sh` starts a hub postgres and a node replica as containers, sets the replica up with the real `slop-fleet-hub secrets <node> database-replica` and the `database-replica` command from `fleet/node.yml`, and checks the replication role, slot, TLS, streaming, read-only, the api's health and read-your-writes queries, that only trusted nodes allowed a replica get one, and that `replica remove` cleans everything up. same `ENGINE` switch.

`fleet/fleet-test.sh` runs `api fleet` against a real Caddy container, a fake node and a fake hub api, and checks signing, the health hysteresis, and that a healthy node takes the traffic before the hub, which takes over when the node fails or dies.

`fleet/ctl-test.sh` runs `api node-ctl` against the real `ctl-docker` and `agent-docker` proxies: signatures, replays, skew, lifecycle, exec, that a shell only opens in app services and never in a container holding the docker socket, and every docker call the proxies must refuse. `DOCKER_SOCK` is the engine socket (a podman `system service` socket works).

`fleet/admin-test.sh` runs `api fleet` with a postgres and node-ctl and drives the fleet login: password plus 2fa, `ADMIN_NAMES`, cookie flags, host and origin checks, CSRF, one-time shell tickets, the shell itself, `/stats-targets` and the monitor reading it, lockout, that a shell into a socket proxy is refused, and that `fleet_audit` rows can't be changed. both need `cargo build -p api`.

`fleet/dbpass-test.sh` runs `deploy.sh`'s database password step: a new password on first boot and an existing one kept.

`fleet/stats-settings-test.sh` runs `deploy.sh stats` and `stats-follow.sh swap` against a fake docker with a missing or bad `STATS_GITHUB_*` setting: both stop before any docker change, name the key and print no value; good settings go ahead and a rollback is never held. No docker needed.

`fleet/release-record-test.sh` runs `deploy.sh`'s release record against a fake docker: an edge `frontend api` deploy checks only `frontend`, `fleet` and `agent`, the row goes through `fleet` on the edge and `api` on a hub with the tag's commit, a duplicate adds nothing, a failed or hung record is loud and leaves the deploy good, and `deploy.sh release v<n>` records alone. No docker needed.

`fleet/workflow-timeouts-test.sh` reads every file in `.github/workflows` and fails on a job without its own `timeout-minutes` under GitHub's 6-hour default, so a hung job cannot hold its queue all day. It needs ruby and nothing else.

`fleet/old-rerun-test.sh` takes the release job's steps out of `.github/workflows/images.yml` and runs them against a throwaway git remote and a fake registry: normal merges, two quick merges and the merge after a cancelled run release as before, a re-run of an old run publishes nothing and says why, and the release job waits when an image job failed or timed out. It needs git, ruby and bash 4 or newer (`STEP_BASH=<path>` names one on a mac).

`profile-grid.js` is not in the default suite and needs no server stack: it loads `/profile/billy` from a vite dev server of `frontend/` (`BASE_URL`, default http://localhost:5173) with a mocked api and a page of a heading, a picture, two text blocks and a links block. on desktop and at 390px it checks that a visitor sees the grid read only (the links block with its link) and no edit controls, that 390px stacks the blocks in one full-width column top to bottom while desktop keeps the grid, that the owner's `edit about` opens the editor with every block, offers text and image, and saves a draft after adding one, and that the owner edits links in settings, profile, links (the list asks before leaving, a save puts the document, a cancelled edit keeps the list). `SHOTS=<dir>` saves a screenshot of each view and edit.

`about-import/` checks `scripts/about_import.py`. `python3 -I test/about-import/test_about_import.py` runs the unit tests with nothing else. `bash test/about-import/e2e.sh` needs docker: it starts postgres with the live baseline schema and two seaweedfs buckets, builds a small old-schema dump and s3 tar, then runs a dry run, an apply, a second apply and a raced write, and checks that nothing outside empty pages and missing objects changes and that no scratch database, container or volume is left. `DOCKER="sudo docker"` if needed.
