# migrations

`0001-baseline.sql` is the whole database. a change to the tables is a new file here, and a line in
`MIGRATIONS` in `api/src/schema.rs`:

- name it `NNNN-what.sql`, the next number, and never edit or rename one that has shipped.
- at boot the api applies each listed migration that `schema_migrations` does not have yet, in
  order, each in its own transaction with its row, under one advisory lock.
- the baseline has no `IF NOT EXISTS`: never apply it by hand to a database the api will start on.
- no step in `deploy.sh`: the api does it when it starts.
- slots never migrate at boot. before a slot comes up, `slot-up.sh` runs `api migrate-additive` from the
  new image against the live database: it applies the pending ones through the same runner and table,
  only when every one is additive (new tables and indexes, new columns that are nullable or have a
  default, and `UPDATE`s that fill a column added earlier in the same file). otherwise nothing is
  applied and the slot stays on its build; beta follows main holds the version before it gets there.
