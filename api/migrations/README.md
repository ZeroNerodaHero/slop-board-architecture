# migrations

`0001-baseline.sql` is the whole database. a change to the tables is a new file here, and a line in
`MIGRATIONS` in `api/src/schema.rs`:

- name it `NNNN-what.sql`, the next number, and never edit or rename one that has shipped.
- at boot the api applies each listed migration that `schema_migrations` does not have yet, in
  order, each in its own transaction with its row, under one advisory lock.
- the baseline has no `IF NOT EXISTS`: never apply it by hand to a database the api will start on.
- no step in `deploy.sh`: the api does it when it starts.
