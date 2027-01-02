# Boards backend design

The schema is in `api/migrations/0001-baseline.sql`, the one migration. A change to it is a new migration on top.

Public routes stay behind `BOARDS_ENABLED`. Unset means 404. Admin routes are on the main API at `/api/admin/...`, checked with the same site-admin gate as the rest of the API (`ADMIN_NAMES` or `OPS_TOKEN`). The actor stored on a ban, a removal, or a news row is that account's name, or `ops`. Each admin write logs `audit board action=...`.

An anonymous post shows only its anon id. A post sent with `asAccount` also shows the account's name, picture, and group badge. `author_id` is still stored for a logged-in anon post and is not returned on a public read. A missing public author is a logged-out poster or an anon post, not a deleted row. This API never deletes a `users` row. Every foreign key to `users` is `ON DELETE RESTRICT`.

JSON for these routes is camelCase. Times are epoch milliseconds. Errors are `{ "error", "code" }`.

## Review outcomes

Schema. Accept means the fix is in the baseline.

1. Accept. Author, watch, filter, ban, diary, and removal foreign keys are `ON DELETE RESTRICT`. Logged-out posts have a null author. `board_anons` has no `user_id`.
2. Accept. Image claims are `claim_poster_hash`, `claim_net_hash`, and `claim_expires_at`. Posts store `net_hash` from `net_hash::net_hash`. Board inserts leave `uploader_ip` null.
3. Accept. A post holds up to 10 images, the same cap as a chat message, in `board_post_images`. The opening post still needs at least one. One voice note is optional, stored in `chat_audio` and claimed the same way as an image. The claim runs in the post transaction. A removed post deletes and purges every image and the voice note. The public image object is `{ id, src, alt, aspect }`. Pixel width and height stay in `chat_images` and are not on the UI contract. `aspect` is width divided by height, rounded to three decimals, and only present when both are positive.
4. Accept. `archived_at`, `archive_reason`, `sunk`, `sticky`, and `locked_at` live on the thread. Catalogue and archive indexes match the review; prune walks the catalogue index. There is no `board_archive` table.
5. Accept. The reply locks the board row, then the thread (every write that needs both takes them in this order, and board order locks all boards by `id` first), and updates the counters in one statement from the old `bump_count`. `boards.thread_count` is a trigger (`board_threads_thread_count`, function `board_thread_count`). Prune is one `UPDATE ... OFFSET slot_cap` in catalogue order: sticky kept first, then live threads before sunk ones, newest bump first.
6. Accept. `public_id` is the site-wide post number. Per-thread `no` is gone. `is_op` marks the opening post. A delete writes `board_post_removals` first.
7. Adapt. The anon is 16 hex from `BOARD_ANON_KEY`, with a re-probe counter `0..7` on a unique clash. `poster_hash` is `HMAC(BOARD_POSTER_KEY, "acct:" || id)` or `"anon:" || cookie`, and that key is not the anon key. The database starts empty, so `poster_hash` is `NOT NULL` from the first row.
8. Accept. `image_count` is on the thread. A reply increments it. An admin delete decrements `reply_count` and `image_count`. `bump_count` stays.
9. Accept. Unread uses `(thread_id, public_id)`. `GET /api/me/watches` is one query.
10. Accept. Anon-chat foreign keys are `RESTRICT`. The ask stores `to_public_id`, not a foreign key to a post that an admin can delete. A thread has one parent (`UNIQUE (to_id)`).
11. Accept. `board_filter_boards` stores hidden boards beside words and hidden threads.
12. Accept. Posts are indexed by `poster_hash`. Threads are indexed by `author_id`.
13. Reject. The schema is one baseline, not stacked fixes.
14. Accept. Deleting a board or a thread row is `RESTRICT`. Archiving sets `archived_at`.

Endpoints.

1. Accept. Public thread reads have no `you`. `GET .../mine` is `private, no-store` and returns `postIds`. Public reads set `Cache-Control` (`s-maxage` 30, 5, 60, 2, 60, 60). The edge matcher also skips `board_poster`.
2. Accept. `POST /api/board-images` requires Turnstile and the VPN check when logged out, uses the upload rate tier plus 10 per 10 minutes, runs `UploadKind::BoardImage` (public policy, refused before S3), and returns `{ id, aspect }`. `POST /api/board-audio` reuses the chat voice encode path, stores a `chat_audio` row with `intended_kind = board`, and returns `{ id, durationMs, peaks }`. Logged-out voice uses the same Turnstile and VPN gate. Unposted board images and voice notes are swept after 30 minutes. The preview is the browser's object URL.
3. Accept. The claim is one `UPDATE` inside the post transaction. A miss is `image_missing`, `image_not_yours`, or `image_used`.
4. Adapt. Every logged-out write (new thread, reply, image, ask) requires Turnstile and the VPN check, including a browser that already has `board_poster`. Reply limits are 6/min per poster, 10/min per IP, and 4/min per thread and IP.
5. Accept. Logout, logout-all, login, and signup clear `board_poster`. A logged-in request ignores the cookie. The hash is domain-separated.
6. Accept. Posts store `net_hash`. Admin inspect is `GET /api/boards/:slug/threads/:thread/posts/:postId`. Bans take a post id and a scope, or an account name. Deleting the opening post is `409 cannot_delete_op`. A removed image is deleted from storage and purged.
7. Accept. `board:feed` gets the slim event, and `board_counts` (one board's threads, posts, images and archived, with the `at` they were counted) after every post, delete, archive, restore and prune. `GET /api/boards` sends the same `at`, so the home treemap keeps whichever is newer. `board:<slug>:<threadSlug>` gets the full post, the removal, and the thread state. Nothing board-shaped is published to `*`. Catch-up is `GET` the thread with `?after=`.
8. Adapt. Paths and camelCase match the list below. `retry_after` stays on the shared 429 helper. JSON writes accept `turnstileToken` in the body; binary uploads accept `x-turnstile-token` in the header. The three-day gate and the login requirement are gone.
9. Adapt. Admin writes stay on the main API, not `admin/api`, because that service signs in with a GitHub grant and has no `users` id. The actor is text. The audit line is the process log. The 120/10min limit is on these routes. Sticky, lock, sink, archive, and restore are included.
10. Accept. The ban check runs on image upload, new threads, replies, asks, accept, chat messages, and diary. A net-only ban skips `ip_allow`.
11. Adapt. `GET /api/profile/:name` adds diary and a rename redirect. It does not replace `GET /api/users/:name`. A ghost waits for offboarding: this migration does not add `gone_at`. Diary delete is allowed. Board posts still cannot be deleted by their author.
12. Accept. The feed is newest-first. A reply carries `replyTo`, the target post's `public_id` in the same thread. The body is not scanned for quote marks. The server stores and cuts the body as typed and reads no formatting marks; the 140, 120 and 280 character cuts can land inside a mark, and the frontend formatter handles that. The read adds `reply`: `{ id, anon, text, images, audio, author? }`. `text` is the target body cut at 120 characters. `images` is a count. `author` is present only when that post is an account post. A missing target is `replyTo: null` and `reply: null`. Deleting the target sets `reply_to` null.
13. Adapt. Catalogue and archive cursors are base64url of the sort key plus the id. The thread page takes `after`, `before`, and `limit`. Anon chat and diary are paged. The profile's first ten diary lines are inline.
14. Accept. `image_count`, `op_excerpt`, and `thumb_image_id` are on the thread. Continuations are one query.
15. Accept. Watch paths include the board and the slug. The cap is 100. A new watch marks seen at the latest post unless the body says otherwise.
16. Accept. Filters are `hiddenBoards`, `words`, and `hiddenThreads`, with a full replace and per-item routes.
17. Accept. The catalogue and the archive return the full board. Reserved slugs are rejected.
18. Adapt. There is a chat list, a close, and `youRevealed`. Asks are also limited per IP, and a logged-out ask with a new cookie still solves Turnstile. Live ask notifications are not on the websocket yet.
19. Accept. `/api/feed` is 60/min per IP, `/api/board-threads` is 60/min per IP in its own tier, `/api/blog` is 30/min per IP, and board images are the upload tier. Validation runs before the post rate limit. The blog cache is single-flight, keeps the last good payload for an hour, and uses the plain excerpt when description is empty.
20. Accept. `Idempotency-Key` is optional and scoped to the poster and the kind of write. The key is claimed in redis before the write, renewed every 20 seconds while the write runs, freed if the write fails or 60 seconds after its process dies, and answers with the first result for 24 hours. A write with a key finishes even if the sender hangs up. With a UUID key, a poster who has no cookie yet gets the same cookie on a retry. The frontend sends one key per press of send and reuses it until that send succeeds or its content changes. A new thread returns the thread and the post. A reply may omit text when it has an image. Both empty is `text_empty`.
21. Dropped. The removed post-signature feature has no column, no startup key, and no request field. A post has `as_account boolean not null default false`. `asAccount: true` is accepted only for a logged-in user. Signed out, that write is `401 login_required`. Signed-out writes stay anonymous. A public post includes `author` only when `as_account` is true. That object uses the chat author fields: `name`, `avatar`, `verified`, `oauth_verified`, `groups`, and `badge`. An anon post has no `author` key, on the thread, the feed, the websocket, and `/mine`. Admin inspect still returns the account either way. Startup requires `BOARD_ANON_KEY` and `BOARD_POSTER_KEY` when boards are on. The anon re-probe covers a 16-hex clash.
22. Accept. News returns `body` and a checked `href`. Publishing does not reset `published_at`. A thread can have at most 10 continuations, and an admin can unlink one. Prune is set-based and runs when the slot cap drops.

## Routes

- `GET /api/boards`
- `GET /api/boards/:slug/threads` and `POST /api/boards/:slug/threads`
- `GET /api/board-threads`
- `GET /api/boards/:slug/archive`
- `GET /api/boards/:slug/threads/:threadSlug` (`after`, `before`, `limit`)
- `GET /api/boards/:slug/threads/:threadSlug/mine`
- `POST /api/boards/:slug/threads/:threadSlug/posts`
- `POST /api/board-images` and `POST /api/board-audio`
- `GET /api/feed`, `GET /api/news`, `GET /api/blog`
- `GET /api/me/watches`, `PUT` and `DELETE /api/me/watches/:board/:slug`, `POST .../seen`
- `GET` and `PUT /api/me/board-filters`, plus `/boards/:slug`, `/words`, and `/threads/:board/:slug`
- `GET /api/profile/:name`, `GET /api/profile/:name/diary`, `POST /api/profile/diary`, `DELETE /api/profile/diary/:id`
- `POST .../posts/:postId/ask`, `GET /api/anon-requests`, `POST /api/anon-requests/:id/accept` and `/decline`
- `GET /api/anon-chats`, `GET /api/anon-chats/:id`, `POST .../messages`, `POST .../close`, `POST .../reveal`
- Admin: board create and patch, archive and restore, thread archive and restore, sticky, lock, sink, post inspect and delete, bans, news, and unlink a continuation

Where an older section below still says eight hex, a login requirement, or `you` on a public `GET`, this section wins.

## What the prototype got wrong

The contracts in `frontend-proto/src/contracts/` are the shapes the mock speaks. A few of them cannot be the HTTP API.

| Prototype | Problem | What the API does | What the frontend changes |
| --- | --- | --- | --- |
| `GET /api/feed` returns `paused` and `queued` | Those are the viewer's pause button and hover, not server state | The feed is posts only. Pause and the "n new" count stay in the browser | Stop reading `paused` and `queued` from the response. Keep them in the store |
| `POST` reply body repeats `board` and `slug`, and sends a `PostImage` `{src, alt, w, h}` | The path already names the thread. `src` is a picture the browser already has, not an upload | Body is `text`, optional `asAccount`, optional `imageIds` (or one `imageId`), optional `audioId`, optional `replyTo`. The response is the new post | Upload first, then post the ids. Render the returned post instead of `{ok: true}` |
| `Thread.continuedIn` is one slug | One dead thread can be continued more than once, including from another board | `continuesFrom` is one `{board, slug, subject}` or null. `continuedIn` is a list of those | Change `model.ts`. A string slug cannot name a thread on another board |
| `GET /api/boards/:board/threads` returns every archived thread beside the catalogue | The archive grows. The catalogue is capped by `slot_cap` | Catalogue is the live threads. Archive is its own page | Keep the two lists in the UI, but load the archive from `GET .../archive` |
| `GET /api/boards` is `slug`, `title`, `hue` only | Boards are database rows an admin edits, with rules and limits | The list includes the row the admin saved, plus hue for the home tiles | Read `title` and `hue` from the response. Drop the hardcoded `BOARDS` array |
| `SiteNews` fetches `/blog-api/api/posts` and falls back to fake internal links | Site news and the blog are different things. Billy writes site news in the admin site. The blog stays at blog.nodentity.xyz | `GET /api/news` is site news. `GET /api/blog` is the latest blog posts | Two lists, or one card that calls both. Do not invent site news by failing the blog fetch |
| Post `id` is a client counter, and `you` is on the wire for everyone | A broadcast cannot say `you` for every viewer | `id` is a site-wide post number. `you` is only on responses to the poster who just wrote, and on `GET` thread for the current poster | Other clients treat a live event as `you: false`. The tab that posted uses the POST response |
| New thread is not a contract, and replies can open a thread with no picture | Every board is an image board. A new thread needs at least one image. A reply's images and voice note are optional | `POST /api/boards/:slug/threads` requires `imageIds` or `imageId`, at most 10, and a Turnstile token | The new-thread form uploads images and sends the Turnstile token. It does not call `uploadChatImage`, which requires a login |
| No watcher, filters, account posts, diary, anon request, or ghost | The mock never stored them | Endpoints below | Add the calls when those screens leave the mock |

## Poster identity

A post may have no account. It always has a poster key.

- Logged in: the key is the account id.
- Logged out: the first board write sets an httpOnly cookie `board_poster` (random 32 bytes, one year, `SameSite=Lax`, `Secure`). That cookie is the key. It is not an account and it is not a name.

The anon id shown in a thread is 16 hex characters from `HMAC-SHA256(BOARD_ANON_KEY, thread_id || poster_hash || counter)`. It is stored on the post when the post is written. The same poster in the same thread always gets the same anon. A different thread gets a different anon. The raw cookie and the account id are not stored on the post. `poster_hash` is `HMAC-SHA256(BOARD_POSTER_KEY, "acct:" || account_id)` or `HMAC-SHA256(BOARD_POSTER_KEY, "anon:" || cookie)`. That key is not `BOARD_ANON_KEY`.

`you` is not on a public read. `GET .../mine` returns the post ids for the current poster and nothing else. A write response is private and is the only place a client learns which new post is theirs, besides its own `POST`.

`asAccount` is optional on a new thread and on a reply. Omitted or false stores `as_account = false`. The post still keeps `author_id` when the writer is logged in, and the public JSON stays `{ anon }` with no `author` key. `asAccount: true` while signed out is `401` `{ "error": "log in", "code": "login_required" }`. A logged-in `asAccount: true` stores `as_account = true` and the public post adds `author`. `asName` is optional and counts only with `asAccount: true`: it is the account name the page showed. When it is present and is not the session's name, the write is `409` `{ "error": "who you post as changed", "code": "post_as_changed" }` and nothing is posted. When it is absent the write behaves as before, so older pages keep working. The page always sends it with `asAccount: true`. No column stores it. An anonymous post names nobody in its body. The page remembers who was logged in when post was pressed and stops with the same words before an upload, before the post and before a second try when that changed (`sameViewerLater` in `auth-atoms.ts`); a new name of the same account goes on. The api answers the same `409` when the header `x-page-account` names an account the login is not (`accounts.md`). The words and files stay in the form.

`author` is the same object for every viewer. It is built from the live `users` row the way a chat line reads a face, plus the primary group badge from `groups::badges_by_name`:

```json
{
  "name": "bob",
  "avatar": 1700000000,
  "verified": true,
  "oauth_verified": false,
  "groups": [{ "name": "vip", "badge": "VIP", "color": "#ff00aa" }],
  "badge": { "name": "vip", "badge": "VIP", "color": "#ff00aa" }
}
```

`avatar` is the epoch of `avatar_at`, or null. `verified` is `password_hash IS NOT NULL`. `oauth_verified` uses the same linked-account check as a chat line, and only when `verified` is true. `groups` and `badge` are the chat `Badge` serializer. There is no account id, no poster hash, and no field that changes per viewer, so the public `GET` stays `Cache-Control: public`.

A tombstoned account stays a `users` row. The foreign key stays `ON DELETE RESTRICT`. The post shows that row's current name, picture, and badge, the same read chat and profile already use. A row that is gone anyway, which this foreign key is there to prevent, is `{ "name": "deleted", "avatar": null, "verified": false, "oauth_verified": false, "groups": [], "badge": null }`.

## Images and voice

A new thread requires at least one image and accepts up to 10, the chat message cap (`chat::MAX_IMAGES`). A reply may have zero to 10 images. A post may also have one voice note. The opening post still needs an image even when it has a voice note.

`POST /api/chat-images` and `POST /api/chat-audio` stay login-only. Logged-out board posts use:

`POST /api/board-images`

`POST /api/board-audio`

Image bytes follow the chat webp fit and the same `moderate::check` path (known-bad hash, `sexual/minors` refused on every board, sexual and graphic refused unless the named board has `nsfw` on, an unchecked image refused). The row is a `chat_images` row with `created_by` null when logged out and `posted_kind` null until a post claims it. The response is `{ "id", "aspect" }`. Voice reuses `chat_audio::encode` (webm, ogg, or m4a, 2 MB, 2 minutes) and inserts `chat_audio` with `intended_kind = board`. The response is `{ "id", "durationMs", "peaks" }`. Both uploads are tied to the poster hash for 30 minutes. A later post from a different poster gets `not your image` or `not your voice`. After the post is saved each file is marked posted as a public file (`posted_kind = public`, `posted_channel` the board slug), which is how the existing media routes become world-readable. Unposted board images and voice notes are swept after 30 minutes.

A flagged picture on a board with `nsfw` on carries `"cover"`, a small data address to draw until it is pressed. A video carries it on `file`, and a card, a newest reply, a search hit and a row of my threads carry `"thumbCover"` for `thumb`. The field is left out for a clean picture, and for a flagged one on a board that is off, whose address answers the `oops nsfw` placeholder.

The feed and the thread return images as an array. `aspect` is present only so the layout can reserve the ratio. Pixel size is not returned.

```json
{ "id": "uuid", "src": "/api/chat-images/uuid", "alt": "", "aspect": 1.778 }
```

A post keeps its pictures and its one file (a video, pdf, zip or text) in the order they were sent. `order` in the body lists every picked id once, pictures and file together, and any of them can stand anywhere, a video at place 0 too. The pictures are in `board_post_images.position`, and `board_post_files.position` counts how many pictures stand before the file. The read sends that as `fileAt`. A file with no stored place (an old post) goes after the pictures. A voice note is always last. `primary` is read only when no `order` came: it moves that one to the front.

A picture that was taken down (`media_removed`) keeps its place. Its entry carries `"removed": true`, a video whose file, clip or poster is in that table carries it on `file` with an empty `name`, and a card, a card's newest reply, a search hit and a row of my threads carry `"thumbRemoved": true` for `thumb`. The field is left out when nothing was removed. The address still answers 410 in every size. `board_picture_removed` with `board`, `slug`, `postId` and `srcs` goes to `board:feed` and the thread's topic, so open pages change without a reload. The page keeps the addresses in `frontend/src/infra/removed-pictures.ts`, learned from answers, kept copies and that event, and draws `RemovedTile` in their place. Under a taken down video a phone thread leaves the file name's line empty, at the same height. A load that merely fails is never taken for a removed picture.

The lead of a post, the primary in the box, is its first picture or video. A pdf, zip or text file never leads, and a video leads by its poster. `lead_of` in `boards.rs` picks it when a thread is written and keeps it in `thumb_image_id`, `last_replies` picks the same one for the newest replies on a card, and `postLead` in `frontend/src/app/board/lead.ts` for a post already on the page. A card carries `video: true` when its picture is a video's poster, and the page draws the play mark on it.

A voice note on the post:

```json
{ "id": "uuid", "src": "/api/chat-audio/uuid", "durationMs": 1800, "peaks": [0.2, 0.6, 0.4] }
```

`alt` stays empty unless we add a caption later. The prototype's `alt` strings are mock copy.

A reply body may include `replyTo`, the `public_id` of another post in the same thread. The server does not read quote marks out of the text. The stored column is `reply_to`. Reads add `reply` with the target's anon, a 120-character text cut, an image count, and whether it has audio. An account target also adds `author`. Deleting the target sets `reply_to` to null.

## Ghosts and the diary

Offboarding owns account deletion and the 30 day name hold. This API does not delete `users` rows.

`author_id` is null for a logged-out post and `ON DELETE RESTRICT` when it is set. `as_account` decides whether that account is public. A ghost profile waits for offboarding to mark an account gone. This migration does not add that column. A held name that still points at a live account is a rename redirect, not a ghost. An anon board post shows the stored anon id. An account post shows the live users row.

`GET /api/profile/:name` returns the about page plus diary entries. If the name is held or the account is gone, the response is a tombstone and the diary is empty:

```json
{ "name": "oldname", "ghost": true, "about": null, "diary": [] }
```

A live profile is `{ "name", "ghost": false, "about": { ...existing about-blocks payload... }, "diary": [ { "id", "text", "at" } ] }`. Diary lines are the account's own words, not board posts. They are not anon.

## Target schema

The columns below are what `0001-baseline.sql` creates. Times are `timestamptz`. `boards.thread_count`, and `image_count`, `last_public_id`, `op_excerpt`, `thumb_image_id`, `sunk`, and `bump_limit` on the thread, are in the SQL.

### boards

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
| strict_sfw | boolean not null default false | decides nothing, kept for the old version |
| nsfw | boolean not null default false | sexual and graphic pictures and videos are accepted and covered. off refuses them. see `docs/image-moderation.md` |
| auto_archive | boolean not null default true | `/meta/` is false |
| site_mods_only | boolean not null default false | `/meta/` is true. only site admins moderate every board anyway; this column records Billy's board |
| category | text not null default `''` | the home map group, at most 32 chars, lowercase. empty shows under `other`. set in admin. filled by `0004-board-category` for the seeded boards |
| position | integer not null default 0 | home order |
| thread_count | integer not null default 0 | threads not archived. kept by the trigger `board_threads_thread_count` |
| archived_at | timestamptz null | set when an admin archives the board. not a delete |
| created_at | timestamptz not null | |

`owner_id` stays null. User-made boards are not in this design. `images` stays true. The product rule is stronger than the column: a new thread always has an image.

Index: `boards_live_idx` on `(position, slug)` where `archived_at` is null.

### board_threads

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| board_id | uuid not null | fk `boards(id)` on delete restrict |
| slug | text not null | unique with `board_id`. slugified subject, at most 40 characters, plus `-` and 6 random base36 characters. the same subject can be posted again |
| subject | text not null | 1 to 80 chars |
| author_id | uuid null | fk `users(id)` on delete restrict. null when logged out |
| poster_hash | bytea not null | |
| bumped_at | timestamptz not null | |
| reply_count | integer not null default 0 | replies, not counting the opening post |
| bump_count | integer not null default 0 | replies that raised `bumped_at` |
| view_count | integer not null default 0 | `POST .../views`, unique viewers from a Redis HyperLogLog, only ever raised (`thread-views.md`) |
| sticky | boolean not null default false | |
| locked_at | timestamptz null | admin lock. replies refused |
| created_at | timestamptz not null | |

Unique `(board_id, slug)`.

Index `board_threads_catalogue_idx` on `(board_id, sticky desc, sunk, bumped_at desc, id desc) where archived_at is null`.

A thread sinks when its board has `auto_archive = false` and a reply brings `bump_count` to `bump_limit`: that reply sets the thread's `sunk` boolean column (default false) to true, and later replies do not bump. An admin can also set or clear `sunk` by hand (`sunk_at` records that), and a changed `bump_limit` recomputes it for threads not sunk by hand. Clearing `sunk` on a thread already at or past `bump_limit` lasts only until its next reply, which sinks it again, unless `bump_limit` is raised above its `bump_count`. The catalogue sorts sunk threads under the ones that still rise. `/meta/` is the board that sinks instead of archiving.

### board_posts

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | internal |
| public_id | bigint generated always as identity unique | stable post id. replies point at it with `reply_to`. it is not shown as a quote control |
| thread_id | uuid not null | fk threads on delete restrict |
| author_id | uuid null | fk users on delete restrict. set for a logged-in poster, shown only when `as_account` |
| poster_hash | bytea not null | |
| anon | text not null | 8 hex, stored at insert |
| no | integer not null | position in the thread, starting at 1. unique with `thread_id` |
| body | text not null | length limited by the board's `post_max` |
| as_account | boolean not null default false | public author object only when true |
| image_id | uuid null | the lead: the first image, or the poster of a video put before it, fk `chat_images(id)` on delete restrict. the opening post is refused without one. every image also has a `board_post_images` row |
| audio_id | uuid null | optional voice note, fk `chat_audio(id)` on delete restrict. one per post |
| reply_to | bigint null | fk `board_posts(public_id)` on delete set null. same thread only. opening posts leave it null |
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

Anons are keyed by poster hash so logged-out posts fit:

| column | type | notes |
| --- | --- | --- |
| thread_id | uuid not null | fk threads |
| poster_hash | bytea not null | |
| anon | text not null | |
| primary key | `(thread_id, poster_hash)` | |
| unique | `(thread_id, anon)` | |

### board_archive

A row means the thread has left the catalogue and replies are refused. `reason` is `cap` or `end` or `admin`.

Index stays `(board_id, archived_at desc)`.

### board_continuations

`from_id` is the older thread. `to_id` is the new one. Many `to_id` rows may point at one `from_id`. Check `from_id <> to_id`.

### board_watches

| column | type | notes |
| --- | --- | --- |
| user_id | uuid not null | fk users on delete restrict. login required |
| thread_id | uuid not null | fk threads on delete restrict |
| seen_public_id | bigint not null default 0 | last post the watcher has opened |
| created_at | timestamptz not null | |
| primary key | `(user_id, thread_id)` | |

Index `(user_id, created_at desc)`.

Unread is `count(*)` of posts in the thread with `public_id > seen_public_id`.

### board_filter_words

| column | type | notes |
| --- | --- | --- |
| user_id | uuid not null | fk users |
| word | text not null | 1 to 32 chars, stored lowercase |
| primary key | `(user_id, word)` | |

### board_filter_hides

| column | type | notes |
| --- | --- | --- |
| user_id | uuid not null | fk users |
| thread_id | uuid not null | fk threads |
| primary key | `(user_id, thread_id)` | |

The shared live feed is not filtered in the database. One fan-out serves every viewer. The client applies words and hides to the catalogue and to events. The tables exist so a second device gets the same rules after login.

### board_bans

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| user_id | uuid null | fk users |
| poster_hash | bytea null | |
| net_hash | text null | same shape as `group_ip_bans.net_hash`. raw ip is not stored |
| reason | text not null default `''` | |
| expires_at | timestamptz null | null means until lifted |
| lifted_at | timestamptz null | |
| created_by | uuid null | admin |
| created_at | timestamptz not null | |

Check: at least one of `user_id`, `poster_hash`, `net_hash` is set. Index on each of those where `lifted_at` is null.

A hit refuses new threads and replies with 403 `banned` (code `board_banned`). An account or poster ban with a reason says `banned: <reason>`. A network ban never shows its reason, since it reaches everyone on that network. Old posts stay up until an admin deletes them.

`reason` is trimmed and at most 200 characters; a longer one is 400 `reason is too long`.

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

### board_anon_request_posts

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | the ask id its asker was given |
| request_id | uuid not null | fk requests, deleted with it |
| thread_id | uuid not null | |
| to_public_id | bigint not null | the post that was asked |
| created_at | timestamptz not null | |

Unique `(request_id, to_public_id)`. Empty until one person asks the same person twice: then every post they asked has a row here, the first one included, and the request itself stays one row.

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
| href | text null | no longer shown or written by the site or admin. links go in `body` |
| published_at | timestamptz null | null is a draft |
| created_by | uuid null | |
| created_at | timestamptz not null | |

Index `(published_at desc)` where `published_at` is not null.

### site_news_images

One row for each picture uploaded for the news. The picture itself is a row of `chat_images` with its file and small copies, like a picture of a board post.

| column | type | notes |
| --- | --- | --- |
| image_id | uuid pk | fk `chat_images(id)` on delete cascade. a picture is in one news at most |
| news_id | uuid null | fk `site_news(id)` on delete set null. null is a picture no saved news has |
| position | smallint not null default 0 | the order in the news, 0 to 9 |

Index `(news_id, position)`.

How such a picture is kept and let go:

- Its `chat_images` row has no `created_by`, `intended_kind` or `posted_kind`, ever. An api that does not know this table answers 401 or 403 for it, so it stays closed there, and `let_go` and the uploads page pass it over.
- `posted_at` is set while a saved news has it, draft or published, and null otherwise. Every version's sweep takes only rows without `posted_at`, a day after the upload, so a picture that was never saved goes and one of a news stays.
- It is public only while its news has a `published_at` (`ON_PUBLISHED_NEWS` in `api/src/media.rs`). Taking a news back, deleting it or taking the picture out closes the address at once and clears it from the edge cache. Out of the news or with a deleted news, the row and the file go too.
- An older version that deletes a news leaves its pictures with a null `news_id` and a `posted_at`. They are closed at once, and the sweep (`news_pictures::sweep`) hands them to the clean-up.

### diary_entries

| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| user_id | uuid not null | fk `users(id)` on delete restrict. the diary belongs to the account. user rows are not deleted |
| body | text not null | 1 to 2000 chars |
| created_at | timestamptz not null | |

Index `(user_id, created_at desc)`.

A ghost profile does not list these, even if the row is still there, once offboarding marks the account gone. Until that mark exists, a profile with a live `users` row shows its diary.

## Migrations

| file | change |
| --- | --- |
| `0001-baseline` | the whole database, boards included. watches, filters, anon chat, news, diary, and bans are in this file |
| `0026-site-news-images` | the table `site_news_images` |

## Public endpoints

Auth words: `none` means a cookie is optional. `poster` means the poster cookie is set if missing, and a login is used when present. `account` means a login is required. Errors are `{ "error": "..." }`, lowercase, short. 429 also sends `retry_after` seconds, same as the rest of the API. A board, thread, account or word in the address that holds a zero byte (`%00`) answers like one nobody has, without a database error.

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
      "nsfw": false,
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
      "opNum": 2401,
      "createdAt": 1709990000000,
      "bumpedAt": 1710000000000,
      "replies": 3,
      "images": 1,
      "views": 40,
      "archived": false,
      "closed": false,
      "sunk": false,
      "sticky": false,
      "excerpt": "the fan sits at zero until 70c",
      "thumb": "/api/chat-images/uuid",
      "thumbAspect": 1.333
    }
  ]
}
```

`thumbAspect` is the width of the picture divided by its height, as `aspect` in a post. It is left out when the size is not known.

`opNum` is the opening post's `public_id`. `views` counts `POST /api/boards/:slug/threads/:thread/views` (204), once per viewer (poster hash, else ip digest), counted with a Redis HyperLogLog and never lowered (`thread-views.md`). `closed` is true when the thread is locked or archived. Archived threads are not in this list. 404 `no such board` when the slug is missing or the board is archived.

### GET /api/board-threads

Auth none. Every listed board's live threads in one answer, for the board index and the home bulletin. Boards come in the order of `GET /api/boards`, and every listed board has an entry. There is no `board` object, because the browser already has `GET /api/boards`. `?seen=<post>` changes nothing in the answer: it is a new address for the caches (`rt.md`).

```json
{
  "boards": [
    { "slug": "tech", "threads": [{ "slug": "fan-curve-2401", "board": "tech" }], "next": null },
    { "slug": "meta", "threads": [], "next": null }
  ]
}
```

Each board's `threads` is the same cards, in the same order, as its catalogue pages joined, up to 300 a board. `next` is null when the board has no more. When it is set, it is a cursor for `GET /api/boards/:slug/threads?cursor=`, so a board over 300 continues on its own route. A board with 50 or fewer live threads has the same `threads` and `next` as its own first page. 300 is the largest seeded slot cap, and a board archives everything past its slot cap, so at the seeded caps the answer holds every live thread. An admin can raise a slot cap past 300; that board then pages for the rest.

The answer is cached at the edge with `s-maxage=5`, like the catalogue. The route has its own rate tier, `board-lists`, 60/min per IP, because it is the one read that returns every board's cards and a cookie or a query string skips the edge cache.

The index and home use this route only for a first fill: when two or more boards with no list yet ask in the same tick, they share one new request, started after they asked. Each then asks its own route only if its `next` is set. A board that already has a list, or a lone board, always asks its own route, so a single-board refetch, retry or reconnect refetch never asks this route. A board page never asks it either.

If this request fails for any reason (a 404 from an older API, a 5xx, a 429, a dropped connection, or an answer without `boards`), or the answer lacks a board, that board pages through its own route from the start, as before, and that route decides whether the board fails. A board gets one try at this route per load: its retries go to its own route until the page is loaded again or the person presses try again on the index or home. An answer is used only for a board that still has no list when it lands, so it never replaces a list that a live update or a newer fetch has filled.

The lists are asked for again after the websocket reopens and after a new thread. Those refetches go to each board's own route, as before this route existed.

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
        "anon": "a4e91c20b7d3e1f0",
        "text": "the fan sits at zero until 70c",
        "images": [{ "id": "uuid", "src": "/api/chat-images/uuid", "alt": "", "aspect": 1.778 }],
        "audio": null,
        "replyTo": null,
        "reply": null,
        "at": 1700000000000
      }
    ]
  }
}
```

404 `no such thread`. A removed post is omitted. A reply whose target was deleted has `replyTo` null.

### POST /api/board-images

Auth poster. Body is the raw image, same limits as chat images. `?board=<slug>` names the board it is for; without it the strict rule holds. `POST /api/board-files` takes the same `board`. Rate 10 per 10 minutes per poster hash, and 10 per 10 minutes per IP.

```json
{ "id": "uuid", "aspect": 1.778 }
```

A flagged picture that was accepted also has `cover`.

400 `empty picture`, `not a picture`. 413 `picture too big`. 422 `no nsfw on this board`, `image was refused`, `image was not checked`. 503 `image checks are down` when moderation is on and the checker is down.

### POST /api/board-audio

Auth poster. Body is the raw voice note, same encode path as chat audio. Optional `peaks` query, the same list chat accepts. Rate 10 per 10 minutes per poster hash, and 10 per 10 minutes per IP. Logged out, Turnstile and the VPN check run first.

```json
{ "id": "uuid", "durationMs": 1800, "peaks": [0.2, 0.6, 0.4] }
```

400 `bad waveform`, `empty voice message`, `not a webm, ogg or m4a voice message`. 413 `voice message too big. 2 mb at most`.

### POST /api/boards/:slug/threads

Auth poster. Turnstile required when Turnstile is configured, same as signup: missing keys means the check is skipped. Rate 2 per 10 minutes per account, 4 per 10 minutes per IP. A logged-in poster counts against both.

```json
{
  "subject": "linux fan curve",
  "text": "the fan sits at zero until 70c",
  "imageIds": ["uuid", "uuid"],
  "fileId": "uuid",
  "order": ["file uuid", "image uuid", "image uuid"],
  "audioId": "uuid",
  "asAccount": true,
  "continues": "/board/soc/who-wants-to-hang-3104",
  "turnstileToken": "token"
}
```

`continues` accepts a path `/board/:slug/:thread`, a `slug/thread` pair, or a thread uuid. It may point at a dead thread. One parent only.

The thread slug is `{slugify(subject)}-{6 base36}`. `linux fan curve` becomes `linux-fan-curve-k3x9q2`. The stem stops at 40 characters. A clash on `(board_id, slug)` retries with a new suffix. The same subject can open another thread.

201:

```json
{
  "slug": "linux-fan-curve-k3x9q2",
  "post": { "id": 24011, "anon": "a4e91c20b7d3e1f0", "text": "...", "images": [], "audio": null, "replyTo": null, "reply": null, "at": 1710000000000, "op": true, "author": { "name": "bob", "avatar": null, "verified": true, "oauth_verified": false, "groups": [], "badge": null } }
}
```

400 `subject is empty`, `subject is too long`, `post is empty`, `post is too long`, `image required`, `too many images`, `bad image`, `bad voice`, `no such thread`. 401 `log in` when `asAccount` is true and the writer is signed out. 403 `banned`, `turnstile failed`, `not your image`, `not your voice`. 404 `no such board`. 409 `image already used`, `voice already used`. 422 image errors as above. A single `imageId` is accepted when `imageIds` is omitted. After insert, if the live count is over `slot_cap`, sunk threads and then the least-bumped ones are archived with reason `cap`. An omitted `asAccount` is an anon post, including for a logged-in writer.

There is no account-age check.

### POST /api/boards/:slug/threads/:threadSlug/posts

Auth poster. No Turnstile. Rate 6 per minute per account, 10 per minute per IP.

```json
{ "text": "same laptop", "imageIds": [], "audioId": null, "replyTo": 24011, "asAccount": false }
```

201 is the new `Post`. An account post adds `author`. An anon post does not. 400 `post is empty`, `post is too long`, `comments closed`. 401 `log in` when `asAccount` is true and the writer is signed out. 403 `banned`. 404 `no such thread`. 409 `who you post as changed` (`post_as_changed`) when `asName` is not the session's account.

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
      "text": "that graph is the one i copied",
      "images": [],
      "audio": null,
      "replyTo": 24012,
      "reply": { "id": 24012, "anon": "a4e91c20b7d3e1f0", "text": "this is the curve i settled on", "images": 1, "audio": false },
      "at": 1710000000000
    }
  ]
}
```

`?with=pictures` gives the newest posts with an image or a video instead, newest first, 18 of them or `limit` (50 at most). Images and videos that are nsfw, graphic or in `media_removed` are left out. `next` is the `before` of the next page, null on the last one.

`kind` is `thread` for the opening post and `reply` otherwise. `reply` is the target post, cut at 120 characters, or null. This is the thread context the feed card needs: board, slug, subject, the images, and the reply target. An account post adds the same public `author` object as a thread post. An anon post has no `author` key.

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
  "images": [],
  "audio": null,
  "replyTo": null,
  "reply": null,
  "at": 1710000000000,
  "closed": false,
  "sunk": false
}
```

No `you`, no pause, no queue. The client that is paused or scrolled down holds the event locally. That is the prototype's `queued` counter.

### GET /api/news

Auth none. Published site news, newest first, by time and then id. Cache 60 seconds.

- `?limit=8` gives a page, 200 at most, and `next`: the cursor of the older ones, or `null` at the end. `?before=<next>` goes on from there. The cursor is the time and id of the last news sent, so a news added meanwhile neither doubles nor hides one. Nonsense is a 400.
- `&at=<slug or id>` makes the page reach down to that news and `limit - 1` after it, and adds `at`: its id, or `null` when there is no such news.
- `?titles=true` gives `{ "titles": [ { "id", "slug", "title", "publishedAt" } ] }` of all news, 1000 at most.
- Without any of these it is the older answer, the newest 200 with `posts` alone. Tabs from before the pages and the live checks read it.

```json
{ "posts": [ { "id": "…", "slug": "boards-are-open", "title": "boards are open", "body": "small *markdown*", "href": null, "publishedAt": 1710000000000, "images": [ { "id": "…", "src": "/api/chat-images/…", "width": 1600, "height": 900 } ] } ] }
```

`images` is the pictures in their order, an empty list without any. `width` and `height` are of the stored picture, so a page knows each box before the picture loads. `?thumb=160`, `320` and `816` give small copies, as for every picture.

`slug` is cleaned at read time: ascii letters and digits lowercased, every other run of characters one `-`, no `-` at either end, 80 at most. A stored slug with spaces (`testing news`) is sent as `testing-news`; the row is not rewritten. A slug that cleans to nothing is sent as the id.

### GET /api/news/:slug

Auth none. One published post, as `{ "post": { … } }` with the fields above. `:slug` matches the id, the stored slug, or the cleaned slug of a stored one, newest first. 404 `no such news` for a draft or no match. Cache 60 seconds.

The site draws a post's body as markdown with the about page's parser and its limits (`siteMarkdownToHtml` in `frontend/src/infra/markdown.ts`, drawn by `HtmlView.tsx`), never as html: headings, bold, italic, lists, quotes, links and line breaks as in `about.md`, and on news also `` `code` `` and links to a path on this site (`[boards](/board/tech)`). A numbered list starts at its first typed number (`<ol start>`) and counts on from there, on news and on about pages, so items with an empty line between them keep their numbers. Any other address (`javascript:`, `//host`) leaves the words without a link. The news window shows every post whole, and home one row a post with the words and no marks (`newsLine`). `href` is still stored and sent, but nothing shows or writes it any more: links go in the text.

### GET /api/blog

Auth none. Rate 30 per minute per IP. The server fetches `BLOG_PUBLIC_URL` (default `https://blog.nodentity.xyz`) `/api/posts`, keeps slug, title, description, `published_at`, and builds `https://blog.nodentity.xyz/<slug>`. Cache 60 seconds. A failed fetch is `200` with `{ "posts": [] }`, not a fake internal link.

### GET /api/profile/:name

Auth none. About blocks as they are today, plus diary, plus `ghost`. See the ghost section. 404 `no such profile` when the name was never used. A held name during the 30 days still resolves; offboarding decides whether that response is a ghost. This API treats "no public users row" as a ghost when a held name points at a gone account, and as 404 when nothing points at it.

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
    { "board": "tech", "hue": 205, "slug": "fan-curve-2401", "subject": "linux fan curve", "archived": false, "excerpt": null, "no": 2401, "text": "the first words", "thumb": "/api/chat-images/1", "video": false, "replies": 12, "images": 3, "lastPostAt": 1798271000000, "at": 1798270000000, "unread": 2 }
  ],
  "away": ["meta/old-thread"]
}
```

The favorites of the page. A watch is a thread of `GET /api/me/threads` (`site-search.md`) with the same rules for its picture and
words, plus `at`, the time it was starred, and `unread`, the posts of others after the last seen one, 100 at most. The last starred
comes first. `away` names the starred threads that are on no list now: hidden by the login, or on a board that was taken down. A
removed thread is in neither. Nothing tells who watches a thread or how many do.

### PUT /api/me/watches/:board/:slug

Auth account. Optional body `{ "seenPostId": 24014 }`. 204. Idempotent. 409 `100 favorites at most`, code `watch_limit`.

### DELETE /api/me/watches/:board/:slug

Auth account. 204.

### POST /api/me/watches/:board/:slug/seen

Auth account. Body `{ "postId": 24014 }`, or `{}` for the newest post. Moves `seen_public_id` forward only. 204.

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

Auth an account: the "add friend" on a post. Rate 10 per hour per poster hash. Asks the author of that post to be friends. 201 `{ "id" }`. 400 `that is you` (also when the post is your own account's). 401 `sign_in` when logged out. 403 `banned`. 404 `no such post`. When the post has an account, that account gets a `friend_ask` notification whose actor is the asker.

One person has one pending request to another. A second ask, from any other post of theirs, joins the open request as long as the target still sees it (`boards::send_ask`, in a transaction that holds the asker's `users` row): the target keeps one row with the first post on it, gets no second notification, and the 7 days start again. The asker gets the same 201 with an id of its own, and their list keeps one row per post, each with its own 7 days and its own cancel. Asking the same post again answers 201 with the id it already has. Pending duplicates from before this are left in the table and read as one: the target's list and notifications show the oldest. Accept and decline settle every pending request from that asker to the target. After a decline the asker sees only the first post as declined; the others read `pending` until their own 7 days end, so nobody learns that two anonymous posts are one person. Until then they act like any other pending request: asking that post again answers with the id it already has, and cancel, expiry and the sweep work the same (`boards::waiting_post_sql` says which posts still wait). A request is also hidden from the target once the two became friends after it was sent. When the target's own request to the asker was accepted after it was sent, it stays hidden after they unfriend too; the asker's own list does not change, since that would tell whose post they asked. Asking the same post again after unfriending reaches them: the request shows again and rings once, unless another request from that person is already open (`boards::show_again`). It still ends 7 days after the post was first asked, on both sides. When that post's own 7 days are over, asking it again is a new request.

A follow and an ask from the same person share one notification too: whichever came first stays, and the other adds none. If the ask is cancelled or expires while the follow still waits, its notification is removed and the follow gets one of its own, told live like any other. An accept makes both follows first and then tells them; when the two had asked each other, the other request's notification is removed too. Following each other by hand does the same: once both follow, the request's notification is removed and told live, so the bell and its number agree. The request itself stays.

The target sees an ask when its poster hash is the post's, or its account wrote the post. A logged-out target sees asks with the same cookie. A logged-in target sees asks for their account, for their cookie, and for any post their account wrote, so a post made before signing in still finds them. Signing in or up, by password or with a provider, first gives the guest cookie's pending asks to that account (`boards::claim_asks`), since password sign-in clears the cookie. An ask with a `to_user` belongs to that account alone, and the cookie no longer opens it. When the browser was already signed in, the asks go to the account it was signed in as; when it holds a login that no longer works, nobody gets them. A provider sign-in keeps the guest cookie, but only for as long as its own login lasts, and clears it when the browser last belonged to another account or to a dead login. A cookie one account has claimed asks from never pays out to another account, and nobody is given an ask they sent themselves. Asking shows the asker: the target's `GET /api/anon-requests` row has `from` (name, avatar, verified) and the `friend_ask` notification's actor is the asker. The asker never learns the target's account before an accept; their rows have `from: null`.

### GET /api/anon-requests

Auth poster.

```json
{ "requests": [ { "id": "uuid", "board": "tech", "slug": "fan-curve-2401", "postId": 24011, "status": "pending", "incoming": true } ] }
```

### POST /api/anon-requests/:id/accept

Auth the target, signed in. Makes the two accounts friends (each follows the other) and opens the anon chat. 200 `{ "chatId": "uuid", "name": "asker" }`. 401 `sign_in` for a logged-out target. 404 `no such ask` for anyone else. 403 `500 is the max. remove one` when either of the two already follows 500 people: the follows are part of the same transaction (`follows::befriend`), so the ask keeps waiting. 409 `not pending`, or `no_account` when the asker has none.

### POST /api/anon-requests/:id/decline

Auth the target, by cookie or account. 204.

### POST /api/anon-requests/:id/cancel

Auth the asker, by cookie or account. Deletes a pending ask, or only that post of a request with several. 204. 404 `no such ask`.

A pending ask lives 7 days from `created_at`, and no longer than the newest post on it (`boards::live_ask_sql`). After that it is gone at read time: `GET /api/anon-requests` leaves it out (live rows carry `expiresAt`), its `friend_ask` notification is left out of the list, and accept, decline and cancel answer 410 `expired` ("request expired"). An hourly sweep (`boards::sweep_asks`, one box at a time under a redis lease) deletes expired pending rows and their notifications, and the expired posts that still waited under another request, and asking the same post again clears the old one first.

Each request to a post with an account is one `friend_ask` notification whose text is the request id. Accept, decline and cancel delete it and send `notify_removed`, so every tab drops it. Whether or not that notification is still there (it may have been dismissed), the end of a request also sends `asks_changed` to the person it was sent to, so an open page reads the requests again (docs/notifications.md); the asker is told nothing by it.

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
| POST | `/api/boards/:slug/threads/:thread/restore` | | clears `archived_at` and the lock and sets `bumped_at` to now, so it takes a slot like a new thread. on a full board the usual cap order (sunk, then least bumped) archives another thread with reason `cap`. sticky and sunk are kept. 204 |
| POST | `/api/boards/:slug/threads/:thread/sticky` | `{ "on": true }` | 204 |
| POST | `/api/boards/:slug/threads/:thread/lock` | `{ "on": true }` | 204. locked threads return `comments closed` |
| DELETE | `/api/boards/:slug/threads/:thread/posts/:postId` | | moves the post to `board_post_removals` and deletes the public row. 204 |
| GET | `/api/board-bans` | | live bans: `id`, `user`, `posterHashPrefix`, `netHashPrefix`, `reason`, `expiresAt`, `createdAt` |
| POST | `/api/board-bans` | one of `user`, `posterHash`, `net`, plus `reason`, optional `expiresAt` | the ban. 400 `no_net` (`this post has no network`) when the scope asks for `net` and the post has no net hash; nothing is saved. 400 `reason is too long` over 200 characters |
| DELETE | `/api/board-bans/:id` | | sets `lifted_at`. 204 |
| GET | `/api/news` | | drafts and published, each with its `images` |
| POST | `/api/news-images` | the bytes of one picture, 10 MB at most | 201 `{ id, width, height }`. re-encoded and checked like a picture of a board post, same types and limits. 422 `image_refused` when the check says no, 60 in 10 minutes per admin. in no news yet |
| GET | `/api/news-images/:id` | | the stored picture, for the editor, in any state |
| POST | `/api/news` | title, body, href, `publish` boolean, optional slug, optional `images` | `{ id, slug }`. the slug is cleaned as in `GET /api/news`, taken from the title when it is empty, `news` when that is empty too, and gets `-2`, `-3`… when it matches a stored slug or a stored slug's cleaned form. the admin form has no slug field and sends the title's |
| PATCH | `/api/news/:id` | those fields | the row. `images` is the whole list of picture ids in order, 10 at most: one left out is removed, and without the field the pictures stay as they are. 409 `image_missing` for an id that is no news picture, 409 `image_used` for one of another news |
| DELETE | `/api/news/:id` | | deletes the news row. news is not a user |

There is no endpoint for a poster to delete their own post or thread.

Board delete is archive. Thread delete is an admin archive plus lock, and the posts remain for the admin record. Post delete is the one hard remove, and it keeps `public_id` in `board_post_removals` so a later post does not reuse that id. Replies that pointed at it have `reply_to` set null.

## Churn rules

- Opening post does not count as a bump.
- A reply bumps until `bump_count` reaches `bump_limit`.
- Auto-archive boards then go to `board_archive` with reason `end`. Comments closed.
- `/meta/` does not auto-archive. It sinks. Replies still work. They do not raise the thread.
- Over `slot_cap`, sunk threads are archived with reason `cap` first, then the least recently bumped live ones. Sticky threads are skipped until they are the only ones left, then the oldest sticky is archived too.
- Continuations are not created by the server. The new-thread `continues` field is the only way.

## Open risks

Spam. Logged-out posting plus a required image is still cheap to automate. Mitigation: Turnstile on every new thread, separate IP and account buckets, a poster cookie so one browser cannot rotate anons inside a thread to dodge the per-poster reply cap, and board bans on account, poster hash, and net hash. The image requirement slows text floods and does not stop image floods; the upload bucket is 10 per 10 minutes per IP. This will not stop a patient botnet. A later captcha on replies is the next lever if the thread bucket is not enough.

CSAM and sexual images. Board images are public. Mitigation: the existing moderation check, refusal of `sexual/minors` and of any known-bad hash, and refusal of sexual and graphic flags on every board whose `nsfw` is off. A board with it on covers them, and never gives their bytes before a press. When the checker is down, the upload is refused rather than stored. Admin post delete is the path for something that still gets through. Hashes of refused uploads stay in `uploads`, which is the table the known-bad check already reads.

Feed scaling. A global newest-40 query and a websocket event per post will be fine at the size of eight small boards and will not be fine if every reply wakes every connected home page with a fat payload. Mitigation: the event is one short json object, reply text is cut at 120 characters, and the feed read is newest `public_id` first. The fan-out is the existing `*` watch, which already sends live presence to every home page. If that socket falls behind, the events gateway already drops a slow client. Do not add a second bus. Do not filter the feed per user on the server; that would turn one publish into one query per connection. Filters run in the browser.

Websocket fan-out. Every board post is published to everyone watching `*`, including people who are not looking at boards. Mitigation: the payload stays small and has no account id and no poster hash. An account post may include the public `author` object, which is the same for every viewer. Clients that are not on the home or a thread ignore `type: board`. A flood of replies can still fill the per-socket queue; the existing drop-when-behind behavior is the backpressure. Pause on the client does not pause the server, so a paused tab keeps receiving and only delays rendering.
