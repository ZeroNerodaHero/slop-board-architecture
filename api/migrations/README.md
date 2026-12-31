# migrations

`0001-baseline.sql` is the whole database. a change to the tables is a new file here, and a line in
`MIGRATIONS` in `api/src/schema.rs`:

- name it `NNNN-what.sql`, the next number, and never edit or rename one that has shipped.
- the api binary applies each listed migration that `schema_migrations` does not have yet, in
  order, each in its own transaction with its row, under one advisory lock (`schema::ensure`). that runs
  when an api starts, and also first thing in `api release` and `api passwd`. chat and events only wait
  for it. agent, fleet, monitor, node-ctl and the slots runner never touch it.
- on the edge, `deploy.sh` ends with `api release` inside the new `fleet` container, before the node's
  apis roll. so a promote applies a migration there, while every api still runs the old version, and the
  old code must work with the new tables until live runs the new one (last two points): add columns
  nullable or with a default, widen before use, and drop or rename only in a later release.
- `deploy.sh` prints `migrations applied by the release step: <names>`, or `none`.
- when that step misses, for example on a `lock_timeout`, the migration rolls back, `deploy.sh` prints
  `RELEASE v<n> WAS NOT RECORDED` with the reason, and the deploy goes on. the first new api tries the
  migration again when it starts. if it misses there too, that api goes back to its old image and the roll
  stops. after a roll that went well, `./scripts/deploy.sh release v<n>` on the edge writes the missing row.
- a migration that locks a busy table gives up after 1.2 seconds instead of holding visitors up: list its
  name in `GIVES_UP_ON_A_BUSY_TABLE` in `api/src/schema.rs`, and the runner sets `lock_timeout` for it. it
  is longer than `deadlock_timeout` (1 second, the default) on purpose: only after that does postgres tell
  an automatic vacuum of the table to give way, so with 1 second no try ever gets past a long one. a vacuum
  started by hand, or one against transaction id wraparound, does not give way. a
  `SET LOCAL lock_timeout` in the file does the same, but is not additive, so beta and live hold that
  version until someone promotes it.
- `api migrate-additive` tries such a migration again while its table is busy: a new try 3 seconds after the
  last one gave up, for 40 seconds, so 10 tries at most, with one log line each. between tries it holds no
  lock, no transaction and not the advisory lock, so an api that starts meanwhile does not wait for it. any
  other error ends it at once, and so does a try that took 2.5 seconds or more: it built something before it
  met the busy table, and doing that again would hold writers up each time. so lock one busy table per file,
  and build an index on a large table in a file of its own. an api that starts, `api release` and `api passwd` try once: docker calls an
  api that does not answer unhealthy after about 45 seconds, and a roll then puts the old image back.
- the baseline has no `IF NOT EXISTS`: never apply it by hand to a database the api will start on.
- slots never migrate at boot. before a slot comes up, `slot-up.sh` runs `api migrate-additive` from the
  new image against the live database: it applies the pending ones through the same runner and table,
  only when every one is additive (new tables and indexes, new columns that are nullable or have a
  default, and `UPDATE`s that fill a column added earlier in the same file). otherwise nothing is
  applied and the slot stays on its build; beta follows main holds the version before it gets there.
- beta and live share this database and run different versions for 2 hours or more: beta gets a build minutes
  after its merge, live gets it on the next release train (docs/slots.md, "building for release trains").
  so every migration must work with the version still on live: it goes on reading and writing without
  knowing the new column, and it must be able to read whatever beta writes.
- drop or rename only once live has moved on past the version that stopped using the old name, and has moved
  once more after that: a train that fails its check puts the version before back.
