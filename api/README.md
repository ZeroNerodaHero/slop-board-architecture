# api

one rust binary, several modes. axum 0.8, sqlx, redis, argon2id.

```
api              # json api on PORT (4000). applies the migrations schema_migrations lacks at boot (migrations/0001-baseline.sql)
api chat         # text chat on PORT (4100)
api events       # /events gateway on PORT (4100)
api agent        # this computer's numbers, a sample every 15 s
api monitor      # watch other boxes; no postgres or redis
api fleet        # paired machines: signed registration, health, caddy upstreams, the /fleet page (docs/fleet.md)
api fleet-totp <name>  # print the fleet login's 2fa setup link for an ADMIN_NAMES account
api node-ctl     # on a node: signed start/stop/restart and shell for its containers
api slots-runner # the slots deploy runner on SLOTS_RUNNER_BIND (127.0.0.1:3099); the nodentity-slots-runner image
api passwd <name>
api release <version> [commit]
```

compose starts four containers from this image: `api`, `chat`, `events`, `agent`. `monitor/` starts `api monitor` on its own box. `fleet/hub.yml` starts `api fleet` on a hub with paired machines, `fleet/node.yml` starts `api node-ctl` on each node. `DATABASE_REPLICA_URL` (set by `scripts/node.sh` on a node running `database-replica`) sends a few public reads to that replica: `src/replica.rs`, docs/fleet.md section 4.

routes are registered in `src/main.rs` (`fn router`) and in each module's `routes()`. the contract is `docs/spec.md`. health: `GET /api/health`. errors: `POST|GET /api/errors` (get needs `ADMIN_NAMES` or `OPS_TOKEN`).

schema: `migrations/0001-baseline.sql`, the whole database in one file. at boot, and first in `api release` and `api passwd`, `src/schema.rs` applies each file in `MIGRATIONS` that `schema_migrations` lacks, in order, each in its own transaction under an advisory lock. to change the tables, add `migrations/NNNN-what.sql` and its line in `MIGRATIONS` (`migrations/README.md`).
