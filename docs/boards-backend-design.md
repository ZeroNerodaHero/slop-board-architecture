# Boards backend design

Design only. This is the API and schema the frontend prototype on `boards-frontend-proto` (PR #907) should sit on. Nothing in this document is implemented yet.

`origin/main` migrations stop at `0059`. `0060` stays free for account offboarding. This branch already has `0061-boards` for the first half. That file is not edited. The target schema below is what the database looks like after `0062` through `0067`. Those migrations only add or alter.

Public routes stay behind `BOARDS_ENABLED`. Unset means 404. Admin routes are on the admin service, which already has its own session, and they write the same tables.

The public site never shows an account name on a board post. The name is kept so bans, watches, and reveal can work. A missing author is a ghost, not a deleted row. This API never deletes a `streamers` row.

## What the prototype got wrong

The contracts in `frontend-proto/src/contracts/` are the shapes the mock speaks. A few of them cannot be the HTTP API.

| Prototype | Problem | What the API does | What the frontend changes |
| --- | --- | --- | --- |
| `GET /api/feed` returns `paused` and `queued` | Those are the viewer's pause button and hover, not server state | The feed is posts only. Pause and the "n new" count stay in the browser | Stop reading `paused` and `queued` from the response. Keep them in the store |
| `POST` reply body repeats `board` and `slug`, and sends a `PostImage` `{src, alt, w, h}` | The path already names the thread. `src` is a picture the browser already has, not an upload | Body is `text`, optional `trip`, optional `imageId`. The response is the new post | Upload first, then post the id. Render the returned post instead of `{ok: true}` |
| `Thread.continuedIn` is one slug | One dead thread can be continued more than once, including from another board | `continuesFrom` is one `{board, slug, subject}` or null. `continuedIn` is a list of those | Change `model.ts`. A string slug cannot name a thread on another board |
| `GET /api/boards/:board/threads` returns every archived thread beside the catalogue | The archive grows. The catalogue is capped by `slot_cap` | Catalogue is the live threads. Archive is its own page | Keep the two lists in the UI, but load the archive from `GET .../archive` |
| `GET /api/boards` is `slug`, `title`, `hue` only | Boards are database rows an admin edits, with rules and limits | The list includes the row the admin saved, plus hue for the home tiles | Read `title` and `hue` from the response. Drop the hardcoded `BOARDS` array |
| `SiteNews` fetches `/blog-api/api/posts` and falls back to fake internal links | Site news and the blog are different things. Billy writes site news in the admin site. The blog stays at blog.nodentity.xyz | `GET /api/news` is site news. `GET /api/blog` is the latest blog posts | Two lists, or one card that calls both. Do not invent site news by failing the blog fetch |
| Post `id` is a client counter, and `you` is on the wire for everyone | A broadcast cannot say `you` for every viewer | `id` is a site-wide post number. `you` is only on responses to the poster who just wrote, and on `GET` thread for the current poster | Other clients treat a live event as `you: false`. The tab that posted uses the POST response |
| New thread is not a contract, and replies can open a thread with no picture | Every board is an image board. A new thread needs one image. A reply's image is optional | `POST /api/boards/:slug/threads` requires `imageId` and a Turnstile token | The new-thread form uploads one image and sends the Turnstile token. It does not call `uploadChatImage`, which requires a login |
| No watcher, filters, tripcode, diary, anon request, or ghost | The mock never stored them | Endpoints below | Add the calls when those screens leave the mock |

## Poster identity

A post may have no account. It always has a poster key.

- Logged in: the key is the account id.
- Logged out: the first board write sets an httpOnly cookie `board_poster` (random 32 bytes, one year, `SameSite=Lax`, `Secure`). That cookie is the key. It is not an account and it is not a name.

The anon id shown in a thread is the first 8 hex characters of `HMAC-SHA256(BOARD_ANON_KEY, thread_id || poster_key)`. It is stored on the post when the post is written, so a later key rotation does not rename old posts. The same poster in the same thread always gets the same anon. A different thread gets a different anon. The raw cookie and the account id are not stored on the post. The post stores `poster_hash = HMAC-SHA256(BOARD_ANON_KEY, poster_key)`, which is what bans, "you", and message-this-anon match on.

`you` is true when the request's poster hash equals the post's poster hash. That works logged out.

A tripcode is optional on each post. The client sends the secret once. The server stores only `HMAC-SHA256(BOARD_TRIP_KEY, secret)` trimmed to 10 characters from the url-safe alphabet, and returns that as `trip`. The secret is not stored and not logged. Empty or omitted means `trip: null`. The thread page already draws it as `!!` plus `trip`.

## Images

A new thread requires one image. A reply may have one image or none. There is no multi-image post.

`POST /api/chat-images` stays login-only. Logged-out board posts need a sibling:

`POST /api/board-images`

Same bytes, same webp fit, same `moderate::check` path as a chat image (known-bad hash, `sexual/minors` refused, sexual and graphic refused, `/soc/` also refuses an unchecked image when moderation is on). The row is a `chat_images` row with `created_by` null and `posted_kind` null until a post claims it. The response is `{ "id", "w", "h" }`. The upload is tied to the poster hash and the IP for 30 minutes. A later post from a different poster or a different IP gets `not your image`. After the post is saved the image is marked posted as a public stream image (`posted_kind = stream`, room `board/<slug>`), which is how the existing image route becomes world-readable.

The feed and the thread return

```json
{ "id": "uuid", "src": "/api/chat-images/uuid", "alt": "", "w": 320, "h": 180 }
```

`alt` stays empty unless we add a caption later. The prototype's `alt` strings are mock copy.

## Ghosts and the diary

Offboarding owns account deletion and the 30 day name hold. This API does not delete `streamers` rows.

`0061` made `author_id` `NOT NULL` and `ON DELETE CASCADE`. `0062` drops that and uses `ON DELETE SET NULL`. If a row ever disappears, the posts stay and the author becomes null. Until then, a ghost is an author the public profile cannot show: `author_id` is null, or the streamer row has no public name. Board posts still show the stored anon id. They never showed the account name.

The diary is the only public place a name is the author. `GET /api/profile/:name` returns the about page plus diary entries. If the name is held or the account is gone, the response is a tombstone and the diary is empty:

```json
{ "name": "oldname", "ghost": true, "about": null, "diary": [] }
```

A live profile is `{ "name", "ghost": false, "about": { ...existing about-blocks payload... }, "diary": [ { "id", "text", "at" } ] }`. Diary lines are the account's own words, not board posts. They are not anon.

## Target schema

Types are Postgres. Times are `timestamptz`, default `now()`.

### boards

Already created in `0061`, then altered.

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| slug | text unique not null | `[a-z0-9]{1,32}`, the url |
| name | text not null | short label, proto `title` |
| description | text not null default `''` | |
| belong | text not null default `''` | |
| dont | text not null default `''` | |
| note | text not null default `''` | |
| hue | smallint not null | 0 to 359, check constraint. seeded from the prototype: meta 217, random 28, tech 142, games 270, auto 45, anime 330, music 200, soc 152 |
| slot_cap | integer not null | check `> 0` |
| bump_limit | integer not null | check `> 0` |
| post_max | integer not null | check `> 0` and `<= 8000` |
| strict_sfw | boolean not null default false | `/soc/` is true |
| auto_archive | boolean not null default true | `/meta/` is false |
| site_mods_only | boolean not null default false | `/meta/` is true. only site admins moderate every board anyway; this column records Billy's board |
| position | integer not null default 0 | home order |
| archived_at | timestamptz null | set when an admin archives the board. not a delete |
| created_at | timestamptz not null | |

`owner_id` from `0061` stays null. User-made boards are not in this design. `images` from `0061` stays true. The product rule is stronger than the column: a new thread always has an image.

Index: `boards_live_idx` on `(position, slug)` where `archived_at` is null.

### board_threads

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| board_id | uuid not null | fk `boards(id)` on delete cascade |
| slug | text not null | unique with `board_id`. subject slug plus 8 hex |
| subject | text not null | 1 to 80 chars |
| author_id | uuid null | fk `streamers(id)` on delete set null. null when logged out or ghost |
| poster_hash | bytea not null | |
| bumped_at | timestamptz not null | |
| reply_count | integer not null default 0 | replies, not counting the opening post |
| bump_count | integer not null default 0 | replies that raised `bumped_at` |
| sticky | boolean not null default false | |
| locked_at | timestamptz null | admin lock. replies refused |
| created_at | timestamptz not null | |

Unique `(board_id, slug)`.

Index `board_threads_catalogue_idx` on `(board_id, sticky desc, bumped_at desc)`.

A thread is sunk when its board has `auto_archive = false` and `bump_count >= bump_limit`. Sunk is not a column. The catalogue sorts sunk threads under the ones that still rise. `/meta/` is the board that sinks instead of archiving.

### board_posts

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | internal |
| public_id | bigint generated always as identity unique | the prototype's `Post.id` and the `>>` number |
| thread_id | uuid not null | fk threads on delete cascade |
| author_id | uuid null | fk streamers on delete set null |
| poster_hash | bytea not null | |
| anon | text not null | 8 hex, stored at insert |
| no | integer not null | position in the thread, starting at 1. unique with `thread_id` |
| body | text not null | length limited by the board's `post_max` |
| trip | text null | public tripcode, never the secret |
| image_id | uuid null | fk `chat_images(id)` on delete set null. the opening post of a new thread is refused without one |
| created_at | timestamptz not null | |

Index `board_posts_public_idx` unique on `public_id`. Index `board_posts_recent_idx` on `(created_at desc)`. Index `board_posts_thread_idx` on `(thread_id, no)`.

There is no user delete. A removed post is an admin delete: the row goes into `board_post_removals` and the public row is deleted by an admin only. The `public_id` is not reused. Quotes of a removed post resolve to null.

### board_post_removals

| column | type | notes |
| --- | --- | --- |
| public_id | bigint pk | |
| thread_id | uuid not null | |
| removed_by | uuid null | admin account |
| removed_at | timestamptz not null | |

### board_anons

`0061` keyed anons by `user_id`. `0062` replaces that with poster hash so logged-out posts fit. The table becomes:

| column | type | notes |
| --- | --- | --- |
| thread_id | uuid not null | fk threads |
| poster_hash | bytea not null | |
| anon | text not null | |
| primary key | `(thread_id, poster_hash)` | |
| unique | `(thread_id, anon)` | |

### board_archive

Unchanged from `0061`. A row means the thread has left the catalogue and replies are refused. `reason` is `cap` or `end` or `admin`.

Index stays `(board_id, archived_at desc)`.

### board_continuations

Unchanged from `0061`. `from_id` is the older thread. `to_id` is the new one. Many `to_id` rows may point at one `from_id`. Check `from_id <> to_id`.

### board_watches

| column | type | notes |
| --- | --- | --- |
| user_id | uuid not null | fk streamers on delete cascade. login required |
| thread_id | uuid not null | fk threads on delete cascade |
| seen_public_id | bigint not null default 0 | last post the watcher has opened |
| created_at | timestamptz not null | |
| primary key | `(user_id, thread_id)` | |

Index `(user_id, created_at desc)`.

Unread is `count(*)` of posts in the thread with `public_id > seen_public_id`.

### board_filter_words

| column | type | notes |
| --- | --- | --- |
| user_id | uuid not null | fk streamers |
| word | text not null | 1 to 32 chars, stored lowercase |
| primary key | `(user_id, word)` | |

### board_filter_hides

| column | type | notes |
| --- | --- | --- |
| user_id | uuid not null | fk streamers |
| thread_id | uuid not null | fk threads |
| primary key | `(user_id, thread_id)` | |

The shared live feed is not filtered in the database. One fan-out serves every viewer. The client applies words and hides to the catalogue and to events. The tables exist so a second device gets the same rules after login.

### board_bans

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| user_id | uuid null | fk streamers |
| poster_hash | bytea null | |
| net_hash | text null | same shape as `group_ip_bans.net_hash`. raw ip is not stored |
| reason | text not null default `''` | |
| expires_at | timestamptz null | null means until lifted |
| lifted_at | timestamptz null | |
| created_by | uuid null | admin |
| created_at | timestamptz not null | |

Check: at least one of `user_id`, `poster_hash`, `net_hash` is set. Index on each of those where `lifted_at` is null.

A hit refuses new threads and replies with 403 `banned`. Old posts stay up until an admin deletes them.

### board_anon_requests

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| thread_id | uuid not null | |
| to_post_id | uuid not null | the post that was asked |
| from_hash | bytea not null | |
| to_hash | bytea not null | |
| from_user | uuid null | |
| to_user | uuid null | |
| status | text not null | check `pending`, `accepted`, `declined` |
| created_at | timestamptz not null | |

Check `from_hash <> to_hash`. Unique `(to_post_id, from_hash)` where status is `pending`, so one open ask per post per asker.

### board_anon_chats

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| request_id | uuid not null unique | fk requests |
| created_at | timestamptz not null | |

### board_anon_members

| column | type | notes |
| --- | --- | --- |
| chat_id | uuid not null | |
| poster_hash | bytea not null | |
| user_id | uuid null | set when that side has an account |
| reveal_at | timestamptz null | |
| primary key | `(chat_id, poster_hash)` | |

Names are returned only when both members have `user_id` and both have `reveal_at` set.

### board_anon_messages

| column | type | notes |
| --- | --- | --- |
| id | bigint generated always as identity pk | |
| chat_id | uuid not null | |
| poster_hash | bytea not null | |
| body | text not null | 1 to 2000 chars |
| created_at | timestamptz not null | |

Index `(chat_id, id)`.

### site_news

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| slug | text unique not null | |
| title | text not null | |
| body | text not null default `''` | |
| href | text null | optional link. empty means no link |
| published_at | timestamptz null | null is a draft |
| created_by | uuid null | |
| created_at | timestamptz not null | |

Index `(published_at desc)` where `published_at` is not null.

### diary_entries

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| user_id | uuid not null | fk streamers on delete set null is wrong here: the diary belongs to the account. fk on delete cascade would remove it if the row went away. we do not delete the row. fk `streamers(id)` |
| body | text not null | 1 to 2000 chars |
| created_at | timestamptz not null | |

Index `(user_id, created_at desc)`.

A ghost profile does not list these, even if the row is still there, once offboarding marks the account gone. Until that mark exists, a profile with a live `streamers` row shows its diary.

## Migrations

| file | change |
| --- | --- |
| `0061-boards` | already on this branch. do not edit |
| `0062-boards-posting` | hue, `archived_at` on boards, nullable authors, poster hash, trip, `public_id`, sticky, `locked_at`, rewrite `board_anons` around poster hash, `board_post_removals` |
| `0063-board-watches-filters` | watches, filter words, hides |
| `0064-board-anon-chats` | requests, chats, members, messages |
| `0065-site-news` | `site_news` |
| `0066-diary` | `diary_entries` |
| `0067-board-bans` | `board_bans` |

`0060` is not used.

## Public endpoints

Auth words: `none` means a cookie is optional. `poster` means the poster cookie is set if missing, and a login is used when present. `account` means a login is required. Errors are `{ "error": "..." }`, lowercase, short. 429 also sends `retry_after` seconds, same as the rest of the API.

Reads use the existing read tier, 600 per minute per account or IP, unless a row below says otherwise.

### GET /api/boards

Auth none. Rate read.

```json
{
  "boards": [
    {
      "slug": "tech",
      "title": "tech",
      "hue": 142,
      "description": "computers, linux, programming, gadgets, self-hosting.",
      "belong": "setups, help threads, distro and language generals, hardware buying advice",
      "dont": "consumer tech support for phones you could google, crypto shilling, game tech goes to /games/",
      "note": "",
      "slots": 150,
      "bumpLimit": 400,
      "postMax": 2000,
      "strictSfw": false,
      "threads": 28,
      "archivedThreads": 2
    }
  ]
}
```

Archived boards are left out. Order is `position`, then slug.

### GET /api/boards/:slug/threads

Auth none. The catalogue. Live threads only, sticky first, then rising threads by `bumpedAt` desc, then sunk threads.

```json
{
  "board": { "slug": "tech", "title": "tech", "hue": 142, "postMax": 2000 },
  "threads": [
    {
      "slug": "fan-curve-2401",
      "board": "tech",
      "subject": "linux fan curve",
      "bumpedAt": 1710000000000,
      "replies": 3,
      "images": 1,
      "archived": false,
      "closed": false,
      "sunk": false,
      "sticky": false,
      "excerpt": "the fan sits at zero until 70c",
      "thumb": "/api/chat-images/uuid"
    }
  ]
}
```

`closed` is true when the thread is locked or archived. Archived threads are not in this list. 404 `no such board` when the slug is missing or the board is archived.

### GET /api/boards/:slug/archive

Auth none. Query `before` is an `archivedAt` millis cursor. Page size 50.

```json
{
  "threads": [ { "same card as the catalogue": true, "archived": true, "closed": true } ],
  "next": 1710000000000
}
```

`next` is null on the last page.

### GET /api/boards/:slug/threads/:threadSlug

Auth none. The poster cookie is read so `you` can be set. It is not created by a read.

```json
{
  "thread": {
    "id": "uuid",
    "board": "tech",
    "slug": "fan-curve-2401",
    "subject": "linux fan curve",
    "bumpedAt": 1710000000000,
    "createdAt": 1700000000000,
    "archived": false,
    "closed": false,
    "sunk": false,
    "sticky": false,
    "continuesFrom": { "board": "soc", "slug": "who-wants-to-hang-3104", "subject": "who wants to hang" },
    "continuedIn": [
      { "board": "soc", "slug": "hang-again-3105", "subject": "hang again" }
    ],
    "posts": [
      {
        "id": 24011,
        "board": "tech",
        "slug": "fan-curve-2401",
        "anon": "a4e91c20",
        "trip": "m4n7q2px",
        "text": "the fan sits at zero until 70c",
        "image": { "id": "uuid", "src": "/api/chat-images/uuid", "alt": "", "w": 320, "h": 180 },
        "at": 1700000000000,
        "you": false
      }
    ]
  }
}
```

404 `no such thread`. A removed post is omitted. `>>` of a removed id has no target.

### POST /api/board-images

Auth poster. Body is the raw image, same limits as chat images. Rate 10 per 10 minutes per IP, and 10 per 10 minutes per account when logged in.

```json
{ "id": "uuid", "w": 320, "h": 180 }
```

400 `empty picture`, `not a picture`. 413 `picture too big`. 422 `image was refused`, `image was not checked`. 503 `image checks are down` when moderation is on and the checker is down.

### POST /api/boards/:slug/threads

Auth poster. Turnstile required when Turnstile is configured, same as signup: missing keys means the check is skipped. Rate 2 per 10 minutes per account, 4 per 10 minutes per IP. A logged-in poster counts against both.

```json
{
  "subject": "linux fan curve",
  "text": "the fan sits at zero until 70c",
  "imageId": "uuid",
  "trip": "optional secret",
  "continues": "/board/soc/who-wants-to-hang-3104",
  "turnstile": "token"
}
```

`continues` accepts a path `/board/:slug/:thread`, a `slug/thread` pair, or a thread uuid. It may point at a dead thread. One parent only.

201:

```json
{
  "slug": "linux-fan-curve-a1b2c3d4",
  "post": { "id": 24011, "anon": "a4e91c20", "trip": null, "you": true, "image": {}, "at": 1710000000000, "text": "...", "board": "tech" }
}
```

400 `subject is empty`, `subject is too long`, `post is empty`, `post is too long`, `image required`, `no such thread`, `bad image`. 403 `banned`, `turnstile failed`. 404 `no such board`. 422 image errors as above. After insert, if the live count is over `slot_cap` and the board auto-archives, the least-bumped thread is archived with reason `cap`.

There is no account-age check.

### POST /api/boards/:slug/threads/:threadSlug/posts

Auth poster. No Turnstile. Rate 6 per minute per account, 10 per minute per IP.

```json
{ "text": ">>24011 same laptop", "imageId": null, "trip": null }
```

201 is the new `Post`. 400 `post is empty`, `post is too long`, `comments closed`. 403 `banned`. 404 `no such thread`.

A reply bumps `bumped_at` and `bump_count` while `bump_count < bump_limit` and the thread is not sunk. The reply that reaches the limit is the last bump. On a board with `auto_archive`, that reply also archives the thread with reason `end` and later replies get `comments closed`. On `/meta/`, the thread stays in the catalogue, `sunk` becomes true, and further replies do not bump.

### GET /api/feed

Auth none. Rate 60 per minute per IP. The latest 40 posts across boards that are not archived as boards. Newest last in the array so the client can append, matching a top-of-feed render that reverses, or the client reverses. The field order is oldest-first so a websocket append matches.

```json
{
  "posts": [
    {
      "postId": 24014,
      "board": "tech",
      "slug": "fan-curve-2401",
      "subject": "linux fan curve",
      "kind": "reply",
      "text": ">>24012 that graph is the one i copied",
      "quote": "this is the curve i settled on",
      "image": null,
      "at": 1710000000000
    }
  ]
}
```

`kind` is `thread` for the opening post and `reply` otherwise. `quote` is the quoted post's text with `>>` numbers stripped, trimmed, cut at 80 characters. Null when there is no `>>` or the target is gone. This is the thread context the feed card needs: board, slug, subject, and the quote snippet, plus the image.

### Websocket

The events stream already fans `*` to the home page. A new post publishes:

```json
{
  "type": "board",
  "postId": 24014,
  "board": "tech",
  "slug": "fan-curve-2401",
  "subject": "linux fan curve",
  "kind": "reply",
  "text": "...",
  "quote": "snippet or null",
  "image": null,
  "at": 1710000000000,
  "closed": false,
  "sunk": false
}
```

No `you`, no pause, no queue. The client that is paused or scrolled down holds the event locally. That is the prototype's `queued` counter.

### GET /api/news

Auth none. Published site news, newest first, 20 max.

```json
{ "posts": [ { "slug": "boards-open", "title": "boards are open", "href": null, "at": 1710000000000 } ] }
```

### GET /api/blog

Auth none. Rate 30 per minute per IP. The server fetches `BLOG_PUBLIC_URL` (default `https://blog.nodentity.xyz`) `/api/posts`, keeps slug, title, description, `published_at`, and builds `https://blog.nodentity.xyz/<slug>`. Cache 60 seconds. A failed fetch is `200` with `{ "posts": [] }`, not a fake internal link.

### GET /api/profile/:name

Auth none. About blocks as they are today, plus diary, plus `ghost`. See the ghost section. 404 `no such profile` when the name was never used. A held name during the 30 days still resolves; offboarding decides whether that response is a ghost. This API treats "no public streamer row" as a ghost when a held name points at a gone account, and as 404 when nothing points at it.

### POST /api/profile/diary

Auth account. Rate 20 per hour per account.

```json
{ "text": "a note for the profile" }
```

201 `{ "id", "text", "at" }`. 400 `post is empty`, `post is too long`.

### GET /api/me/watches

Auth account.

```json
{
  "watches": [
    { "board": "tech", "slug": "fan-curve-2401", "subject": "linux fan curve", "unread": 2 }
  ]
}
```

### PUT /api/me/watches/:slug

Auth account. Body `{ "board": "tech" }`. 204. Idempotent.

### DELETE /api/me/watches/:slug

Auth account. Query `board`. 204.

### POST /api/me/watches/:slug/seen

Auth account. Body `{ "board": "tech", "postId": 24014 }`. Moves `seen_public_id` forward only. 204.

### GET /api/me/board-filters

Auth account.

```json
{ "words": ["raid"], "hides": [ { "board": "random", "slug": "rain-on-glass-1201" } ] }
```

### PUT /api/me/board-filters

Auth account. Replaces the whole set. Words are trimmed, lowercased, 1 to 32 chars, 50 words max. Hides max 200.

```json
{ "words": ["raid"], "hides": [ { "board": "random", "slug": "rain-on-glass-1201" } ] }
```

204. 400 `too many words`. Logged-out filters stay in the browser and are not posted.

### POST /api/boards/:slug/threads/:threadSlug/posts/:postId/ask

Auth poster. Rate 10 per hour per poster hash. Asks the author of that post to open an anon chat. 201 `{ "id", "status": "pending" }`. 400 `cannot ask yourself`. 403 `banned`. 404 `no such post`. 409 `already asked`.

The target reads them only if their poster hash matches. A logged-out target sees asks on `GET /api/anon-requests` with the same cookie. A logged-in target sees asks for their account and for their cookie.

### GET /api/anon-requests

Auth poster.

```json
{ "requests": [ { "id": "uuid", "board": "tech", "slug": "fan-curve-2401", "postId": 24011, "status": "pending", "incoming": true } ] }
```

### POST /api/anon-requests/:id/accept

Auth the target poster. 201 `{ "chatId": "uuid" }`. 403 `not yours`. 409 `not pending`.

### POST /api/anon-requests/:id/decline

Auth the target poster. 204.

### GET /api/anon-chats/:id

Auth a member.

```json
{
  "id": "uuid",
  "revealed": false,
  "names": null,
  "messages": [ { "id": 1, "anon": "a4e91c20", "you": true, "text": "hey", "at": 1710000000000 } ]
}
```

When both sides have accepted reveal and both have accounts, `revealed` is true and `names` is `{ "you": "alice", "them": "bob" }`. Otherwise `names` is null. A logged-out side cannot reveal.

### POST /api/anon-chats/:id/messages

Auth a member. Body `{ "text": "hey" }`. Rate 20 per minute per member. 201 the message. 400 `post is empty`.

### POST /api/anon-chats/:id/reveal

Auth a member who has an account. Sets that side's `reveal_at`. 200 `{ "revealed": false }` until both have done it. 409 `no account to reveal` when this poster has no account.

## Admin endpoints

These are on the admin service (`admin/api`), session cookie `admin_session`, level edit. The public API does not expose them. They write the tables above. Rate: the admin moderate tier, 120 per 10 minutes per admin.

| method | path | body | result |
| --- | --- | --- | --- |
| GET | `/api/boards` | | every board, including archived |
| POST | `/api/boards` | slug, title, description, belong, dont, note, hue, slots, bumpLimit, postMax, strictSfw, autoArchive, position | the board |
| PATCH | `/api/boards/:slug` | any of those fields | the board |
| POST | `/api/boards/:slug/archive` | | sets `archived_at`. 204. does not delete threads |
| POST | `/api/boards/:slug/restore` | | clears `archived_at`. 204 |
| DELETE | `/api/boards/:slug/threads/:thread` | | removes the thread from public read by archiving it with reason `admin` and locking it. the rows stay. 204. this is not a user delete and not a `DROP` |
| POST | `/api/boards/:slug/threads/:thread/sticky` | `{ "on": true }` | 204 |
| POST | `/api/boards/:slug/threads/:thread/lock` | `{ "on": true }` | 204. locked threads return `comments closed` |
| DELETE | `/api/boards/:slug/threads/:thread/posts/:postId` | | moves the post to `board_post_removals` and deletes the public row. 204 |
| GET | `/api/board-bans` | | live bans |
| POST | `/api/board-bans` | one of `user`, `posterHash`, `net`, plus `reason`, optional `expiresAt` | the ban |
| DELETE | `/api/board-bans/:id` | | sets `lifted_at`. 204 |
| GET | `/api/news` | | drafts and published |
| POST | `/api/news` | slug, title, body, href, `publish` boolean | the row |
| PATCH | `/api/news/:id` | those fields | the row |
| DELETE | `/api/news/:id` | | deletes the news row. news is not a user |

There is no endpoint for a poster to delete their own post or thread.

Board delete is archive. Thread delete is an admin archive plus lock, and the posts remain for the admin record. Post delete is the one hard remove, and it keeps `public_id` in `board_post_removals` so quotes do not come back under a new post.

## Churn rules

- Opening post does not count as a bump.
- A reply bumps until `bump_count` reaches `bump_limit`.
- Auto-archive boards then go to `board_archive` with reason `end`. Comments closed.
- `/meta/` does not auto-archive. It sinks. Replies still work. They do not raise the thread.
- Over `slot_cap`, the least recently bumped live thread is archived with reason `cap`. Sticky threads are skipped until they are the only ones left, then the oldest sticky is archived too.
- Continuations are not created by the server. The new-thread `continues` field is the only way.

## Open risks

Spam. Logged-out posting plus a required image is still cheap to automate. Mitigation: Turnstile on every new thread, separate IP and account buckets, a poster cookie so one browser cannot rotate anons inside a thread to dodge the per-poster reply cap, and board bans on account, poster hash, and net hash. The image requirement slows text floods and does not stop image floods; the upload bucket is 10 per 10 minutes per IP. This will not stop a patient botnet. A later captcha on replies is the next lever if the thread bucket is not enough.

CSAM and sexual images. Board images are public. Mitigation: the existing moderation check, refusal of `sexual/minors` and of any known-bad hash, refusal of sexual and graphic flags on every board, and a stricter unchecked-image refusal on `/soc/`. When the checker is down, the upload is refused rather than stored. Admin post delete is the path for something that still gets through. Hashes of refused uploads stay in `uploads`, which is the table the known-bad check already reads.

Feed scaling. A global newest-40 query and a websocket event per post will be fine at the size of eight small boards and will not be fine if every reply wakes every connected home page with a fat payload. Mitigation: the event is one short json object, quote text is cut at 80 characters, and the feed read is indexed by `created_at`. The fan-out is the existing `*` watch, which already sends live presence to every home page. If that socket falls behind, the events gateway already drops a slow client. Do not add a second bus. Do not filter the feed per user on the server; that would turn one publish into one query per connection. Filters run in the browser.

Websocket fan-out. Every board post is published to everyone watching `*`, including people who are not looking at boards. Mitigation: the payload stays small and has no account id, no poster hash, and no trip secret. Clients that are not on the home or a thread ignore `type: board`. If the home page is the only `*` watcher, the cost matches today's live-stream events. A flood of replies can still fill the per-socket queue; the existing drop-when-behind behavior is the backpressure. Pause on the client does not pause the server, so a paused tab keeps receiving and only delays rendering.
