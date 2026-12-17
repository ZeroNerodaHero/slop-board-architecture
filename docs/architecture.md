# calls

background from before the build. the real layout is in `overview.md` and `spec.md`. the boxes below are the big-picture idea, not the repo.

upload once. a server copies it out to the room.

| | call |
|---|---|
| like | discord cam |
| sends | everyone |
| watches | the room |
| delay | ~0.2s |
| server | copies packets |

---

## call

each person uploads once. the server copies packets. it does not decode.

```mermaid
flowchart LR
  a[you] --> sfu[sfu]
  b[friend] --> sfu
  sfu --> c[friend]
  sfu --> d[friend]
  sfu --> e[friend]
```

a room stays on one machine.

bad wifi goes through a relay:

```mermaid
flowchart LR
  phone[phone on bad wifi] --> turn[turn relay]
  turn --> sfu[sfu]
```

boxes:

```mermaid
flowchart TB
  api[api]
  signal[signal]
  sfu[sfu]
  turn[turn]

  api -->|token| signal
  signal -->|who joined| sfu
  turn -->|backup path| sfu
```

- **api** — login, room, token
- **signal** — join, leave, mute
- **sfu** — copy the packets
- **turn** — backup for bad networks

---

## one repo

same code. `.env` picks which program boots.

```mermaid
flowchart TB
  env[".env"] --> api
  env --> signal
  env --> sfu
  env --> turn
```

```text
cmd/api
cmd/signal
cmd/sfu
```

`.env` holds addresses, ports, keys, limits.

shared: users, rooms, tokens, the app.
split: anything holding call packets.
