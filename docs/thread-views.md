# thread views

built. `POST /api/boards/:slug/threads/:thread/views` (204) counts a thread view; the thread list shows it as `views`, read from `board_threads.view_count`.

## who is a viewer

the same hash as before: the poster hash (account, else the poster cookie), else the ip digest (`poster_digest(BOARD_POSTER_KEY, "ip", ip)`). its hex is the element added to the thread's HyperLogLog. a refresh or a repeat visit adds the same element, which never changes the HLL, so it never adds a view.

## how a count is kept

two Redis keys per thread, both expiring 30 days after the thread's last view:

- `board:views:{<thread id>}`: the HLL of viewer hashes.
- `board:views:{<thread id>}:base`: the shown count when this HLL started.

one Lua script (`VIEW_COUNT` in `api/src/boards.rs`) does the view in one step: if either key is missing, it drops the HLL and seeds the base from the thread's current `view_count`; if `base + PFCOUNT` has fallen behind `view_count` (raised some other way), it raises the base to catch up; then it runs `PFADD` and returns whether the HLL changed and `base + PFCOUNT`.

only when `PFADD` reports a change does the api write Postgres: `UPDATE board_threads SET view_count = total WHERE id = $1 AND view_count < total`. a repeat viewer costs one Redis call and no write. the thread list never calls `PFCOUNT`; it reads `view_count` as before.

## why a shown count never goes down

`view_count` in Postgres is the floor. the only write is guarded by `view_count < total`, so it can only rise. counts from the old way stay: a thread's first new-style view seeds the base from them.

Redis here keeps nothing across a restart (`--save "" --appendonly no`), and a key can expire. either way the next view finds a key missing, reseeds the base from `view_count`, and counting goes on from there. the cost is that viewers seen before the loss can count once more, which is what the old 6 hour window did anyway.

`PFCOUNT` is an estimate (about 0.81% off). a dip in the estimate cannot lower `view_count`; it only delays the next rise.

## old and new code at once

beta, then live, move to this code while the other still runs the old one, on the same Postgres and Redis.

- the old code sets `board:view:<thread id>:<viewer hex>` (`SET NX`, 6 hours) and adds 1 to `view_count`. the new keys are `board:views:...`, which the old code never reads or writes, and the old keys are not read by the new code. they expire on their own within 6 hours; nothing deletes them.
- an old `+ 1` raises the floor; the next new view raises the base to match, so new views go on counting from there. the new write only replaces a lower value and the base only rises, so the two never fight, and nothing goes down. a viewer seen by both in those minutes can count twice, once each way.
- no migration: no column or table is added, changed or dropped.

## memory

an HLL is a few hundred bytes while a thread has few viewers (sparse encoding) and at most 12 KB (dense). the 30 day expiry keeps only threads someone looked at in that time, so memory follows active threads, not every thread ever made: 10,000 busy threads would be at most about 120 MB, and in practice far less. when an idle thread's keys expire, its next view reseeds from `view_count`.
