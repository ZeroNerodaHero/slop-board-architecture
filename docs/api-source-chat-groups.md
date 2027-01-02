# api/ source: chat, groups, profiles, media, voice, boot

the header comment of each file below and the doc comment of each top-level item, moved here when the source lost its comments (`.cursor/rules/no-comments.mdc`). the code is the truth; these say what a piece was written for at the time of the move, so check a detail against the code before trusting it. the other modules are in `api-source-core.md` and `api-source-realtime.md`.

## `api/src/about_files.rs`

The about files (docs/about.md) and the html cleaner the about blocks share. A picture, a
clip or a track goes up on its own (`PUT /api/users/<name>/about-file?type=`) and a block
names it by id; `GET /api/users/<name>/about-file/<id>` serves its bytes from the bucket,
cached for a year. The kind is sniffed from the bytes (`sniffed`, `sniff_file`), not trusted
from the name, and every upload goes through image moderation. A name has `FILES_MAX` files
in use, and `FILES_STORED_MAX` with the unused ones that are kept a day for the editor's undo.

`const MAX_IMAGE`, `MAX_VIDEO`, `MAX_SOUND`: A picture 2 MB, a clip 12 MB, a track 8 MB.

`fn about_key`: The bucket key. The row's uuid, so a rename does not move the object.

`fn ext_of`: The file's extension in the bucket, from its mime.

`fn sanitize_html`: A fragment of the tags a line needs (`p`, `br`, `b`, `strong`, `i`, `em`, `u`, `s`, `a`,
a list, `h2`, `h3`, `blockquote`, a `span` with a whitelisted `data-size`), nothing else. A
`div` becomes a `p`. A link is http or https (`http_url`), or it is not a link. Script, style,
and the rest are dropped with what is inside them. Cut at `TEXT_MAX` characters of text.
`about_md.rs` runs a text block's rendered markdown through it.

## `api/src/chat.rs`

`api chat`: the text chat of a group's channels. See docs/chat.md.

One websocket per reader at `/chat/<server>/<channel>`, the room `server/channel`.
Messages live in a redis stream per room (`chat:<room>`, last 500 kept). One task per
room with sockets tails that stream with XREAD BLOCK and pushes new lines to every
socket in the room; sending is just XADD, so everyone sees the same order.
Each line is also saved in postgres (history.rs, saved_lines.rs): the scroll
past this window, the search, and the jump to one line.
Anyone may read a channel. Speaking takes a login that has joined the server. The room
page opens `/chat/<server>/*` instead: every channel of the server on one socket,
each line tagged with its channel, so switching channels opens nothing (`handle_server`).
A line in a channel is also a row in the other members' inboxes (notify.rs
`channel_line`, docs/notifications.md), written from here on a task of its own.
The database is asked who the login cookie says the socket is (auth.rs). A login
names you; without one the socket only reads. A login's groups
(groups.rs) ride on its lines as badges. The picture
of a login rides along too (`avatar`, its upload time),
so the panel can draw a face by each line: the picture the row has *now*, read
at the say and again whenever lines come back out of redis (`with_faces`), the
way history.rs joins it for a line from postgres. A login's line carries its
account (`uid`), so the face follows a rename the way the badges do not.

`pub`: A line's length, in unicode scalars. A direct message (dms.rs) has the same.

`const LOGIN_TIER`: The token bucket a line is paid from (`Limiter`): three at once, then one every 3⅓ seconds.
The pages hold the same numbers (chat-atoms.ts `TIERS`) and refuse a line over them
before it is sent; the bucket itself is here, and the chat has the last word.

`const REACT_TIER`: A reaction's bucket (docs/chat.md "reactions"), apart from the lines': ten at once, then one a
second. A click on and off again is two. Only a login reacts, so there is one tier.

`const SWEEP_EVERY`: How often the buckets that have refilled are forgotten: a full bucket is the same as none.

`const SLOW_DOWN`: The words of a refused line. The frame carries the wait too (`slow`).

`Rooms` / `Lease`: every room this process reads, each with the set of its live subscribers (an id per
socket per room, and the ip it came from). `enter` puts one in the set and hands back a `Lease`;
dropping the lease takes it out, so a handler that returns early, panics or is aborted leaves the same
way as one that says goodbye, and nothing has to remember to call a leave. The count a room sends
(`count`) and the per-ip cap are both read off the set at the time, never kept as a number beside it.
The last lease out removes the room; its reader stops when its receivers are gone.

`const MAX_CHAT_SOCKETS_PER_IP`: chat sockets one ip may hold open in this process, across all rooms
(32), taken at the upgrade (`socket_slot`): past it the upgrade is a 429.

`const MAX_SOCKETS_PER_IP`: Sockets one ip may hold in one room. The count is per socket; this keeps "open
fifty tabs" from being fifty of it. (The rate is per speaker, so tabs share that.)

`const EVERY_CHANNEL`: The channel of `/chat/<server>/<channel>` that means every channel of the server: one socket
for the whole room page (docs/groups.md). Not a name, so no channel can be called it.

`const FILL_LIMIT`: Lines sent after a `since` id, per channel. The page holds about this many per channel
to begin with (`GET /api/groups/:group/messages`); a gap wider than this is a page that
was away for a while, and older lines still scroll in through history.rs.

`pub`: Deserialize too: a pin keeps the line as this json (pins.rs), read back the same way.

`pub`: One login's emoji put on a line of the room, or taken off (docs/chat.md "reactions"): the
`react` frame everyone in the room gets, each page adding `who` to the line's `emoji` or
taking them off it. Through redis like a line (`react_key`), so every chat process's
sockets hear it.

`pub`: A video on a line (chat_videos.rs, docs/chat.md "videos"): its id and its poster's, a picture
of `POST /api/chat-images`. Kept as `<video>,<poster>`: `vid` in the stream, `video` on the
row (a room's and a direct message's), the way `image` keeps the pictures' ids.

`const REPLY_QUOTE_CHARS`: The words of a quote: the start of the line answered, enough for the one row the panel draws.

`pub`: The words for a reply whose line is not in this room (never said here, or long gone).

`pub`: What a reply answers (docs/chat.md "replies"): the line's id, who said it with their marks and
face, the start of its words and how many pictures it had, as it was when the reply was said.
Kept with the reply (`r` in the stream, `reply` on the row, json both), so the quote outlives the
room's stream trimming the line it points at; the panel finds the line itself by `id`.

`struct Hello`: The first frame: `since`, the newest line the page holds.

`fn slow`: The frame for a line the bucket refused: `slow down`, and the wait rounded up to the ms.

`async fn ws_channel`: `/chat/<server>/<channel>`, the room `server/channel`. The browser sends the login
cookie with the handshake; `handle` reads it from the headers when it needs it, not through
the `Me` extractor: that turns a database error into a 500 before the upgrade, and reading a
room does not need the database. A missing channel is said on the socket and the socket
stops, so the panel does not reconnect. `/chat/<server>/*` is every channel of the server on
one socket (`handle_server`).

`fn refuse`: The room cannot be: said on the socket once it is open, and nothing more. The panel
reads these words as a reason not to reconnect.

`async fn server_of`: The server a `/chat/<server>/*` socket is for: a group that is there.

`struct Who`: Who a socket speaks as, once the database has said.

`async fn identify`: The cookie against the database. Every question in here is about
speaking: whose line it would be and what marks it carries. Reading needs none of
them, so a database that does not answer is `Busy`, not a refusal: the socket gets the
room and its lines, and is asked again on its first `say` (docs/chat.md: a socket the
database cannot vouch for is a plain reader). No login is `Reader`: it hears the room and
cannot talk.

`async fn face_now`: The picture (and the oauth mark) of the login on the line, as it is now (its upload time,
the `?v=`), by id, so a rename keeps it. Read at the say, not the hello, so a picture changed
mid-chat is on the next line. The database not answering, or not in 2 s (awaited on the
socket: bounded like `remember`'s insert), is a line with no face until it is read back
(`with_faces`): a say does not fail for a picture.

`type FaceRow`: The picture's version and the oauth mark, as `face_now` reads them.

`type FacesRow`: A row `with_faces` reads: id, name, the picture's version, the names held for it, the oauth mark.

`struct Face`: What a line wears of its speaker's row, as the row is now: the picture's version and the
oauth mark. The default: no picture, no mark (the database not answering).

`fn face_key`: Whose picture a line wears: the account's (`uid`, which the chat writes on every login's
line), for a verified line alone.

`pub`: The faces on lines read back out of redis, as they are now. A line keeps who said it, not
what they looked like: the picture is the row's today, the way history.rs joins `users`
for a line from postgres, so a new picture shows on every old line and a rename keeps a
login's for the hold's length; after it, the letter: the name leads elsewhere, and the page
fetches the picture by it. One query for the batch, none for a batch with no verified line. A row that is
gone is no face, as the join would have it. The database not answering, or not in 2 s (the
history frame and a `since` fill await this on the socket), leaves what each line was written
with: faces a little behind, and the history still comes with the database down.

`struct Tier`: A token bucket's size and pace: `burst` lines at once, refilling at `burst` per `window`,
one token every `window / burst`. Not a sliding window: three said at once are three gone,
and the next goes when one token is back, not when the oldest of the three is a window old.

`struct Bucket`: One bucket: the tokens in it as of `at`. Refilled by the time passed whenever it is read.

`struct Limiter`: The buckets, one per speaker (the account) per room, not per socket: another tab, or a
reconnect, draws on the same one, so neither is a fresh burst. Kept in redis for every chat
process (`take_shared`), with this process's own as the fallback. A token is paid
before the database or redis is asked anything about the line: a `say` the database cannot
vouch for yet costs like any other dropped line, so a socket admitted read-only cannot turn
every frame into a query, and a refused line costs nothing but this lock. Nothing awaits under
it, so it is std's. A bucket that has refilled is the same as none, so those are forgotten
once a minute (`SWEEP_EVERY`): the map is the speakers of the last minute or so.

`fn parse_say`: A `say` as it came: the words cleaned, the pictures' and the video's ids checked for shape.
`Ok(None)` is an empty line, dropped without a word. `Err` is what the socket hears. Nothing
here asks redis or the database, so it costs no token.

`pub`: The video a say named, read as a uuid; none for an empty one. dms.rs reads a line's the same way.

`async fn video_of`: The video `id` the api kept, with its poster, uploaded by `who` (media.rs `check`): `no such
video` or `not your video` otherwise.

`pub`: The words for a picture or a video somebody else uploaded: only its uploader may post it.

`pub`: The line's pictures, video and poster are posted `place` now (media.rs `mark_posted`): the
first line to name each says who may see it.

`enum Refused`: Why a line was not taken: the words alone (`error`), or words with how long until one would
be, in ms, the `slow down` frame's shape, which the panel counts down on the send button.

`const TIMED_OUT`: The words for a login timed out of a server (docs/groups.md), with the ms until it ends.

`const COOLDOWN`: The words for a login whose role has a cooldown, with the ms until the next line may go.

`const CHANNEL_COOLDOWN`: The words for a channel with a cooldown, with the ms until this login's next line in it may go.

`type Standing`: A member's standing in a server, for one line: whether they own it, whether they hold the
channels power, the ms left on a timeout that is running, the longest cooldown of their
roles and the channel's own, in seconds (0: none). None: not a member.

`async fn accept`: An identified socket's line into `room`: in a server's channel only a member may speak, one
who is not timed out (`timeouts`, the kick power's), and whose cooldowns have passed: their
roles' (the longest; a key in redis, `cd:<server>:<account>`, alive the cooldown long since
their last line in the server) and the channel's own (`cdc:<room>:<account>`, since their
last line in the channel); the line waits for whichever is longer. An owner and a site
admin wait for nobody; the channels power, which sets a channel's cooldown, is not held by
one, but waits on its roles' like anyone. The pictures must be ones the api kept;
then the line and the room's ttl in one atomic round trip (a room whose first line landed
but whose expire did not would otherwise live forever), and the row for history on its own
task. A reply's line must be in the same room (`reply_to`). `Err` is what the socket hears,
and the line is not kept. The channel is held while redis takes the line (set_aside.rs `hold`, by the
`uid` read with the membership), so a rename waits for the line or the line for the rename: it lands in the
channel's stream under the name it has then, and is refused when the channel is gone.

`pub`: A line out of a room for good (group_mod.rs `delete_message`): out of redis and postgres,
its reactions with it (its pictures stay in the bucket), and a `del` into the room's reactions
stream, which every chat process's reader turns into a `delete` frame for its sockets. The caller holds the
channel (set_aside.rs `hold`), so a rename at the same moment does not bring the line back.

`async fn reply_to`: The line a reply answers, by its id, from this room only: redis while the stream has it, else
the kept rows (history.rs `line_at`). Another room's id, a junk one, or a line long gone with
nothing kept is `no such line`; a quote of a quote is the line alone, not its own quote.

`async fn on_react`: A `react` frame, whole (docs/chat.md "reactions"): the id and the emoji checked for shape first,
at no cost; then a token from the reactions' bucket (`REACT_TIER`, keyed by `at`, the socket's
room as a line's is) before anything is asked; a socket admitted with the database down is
asked who it is now; then `react`. `Err` is the refusal's words, with the wait for `slow down`.

`async fn react`: A login's `emoji` on the line `id` of `room`, or off it. Only a login reacts (the row is an
account); in a server's channel only a member who is not timed out, as only one speaks. The
line must be the room's to put one on (`history::line_at`, the reply's check: redis, then the
kept rows), never to take one off. A change goes into the room's reactions stream, and every
reader of the room fans it out; one that was so already says nothing. `Err` is what the socket hears.

`const NOTIFY_LIMIT`: The inbox rows for a channel's line are written within this long, or not at all. Two seconds longer than
`notify::CHAT_ROWS_LIMIT`, the limit those rows keep themselves.

`fn notify_line`: The inbox rows for a line in a server's channel (notify.rs `channel_line`), once redis has it:
one unread row a channel for every other member who keeps the kind and has not muted the
channel, and the fact that pushes them. Its own task, bounded like `remember`'s insert: a
database that is slow or away costs the members a row, never the room its line.

`type Tagged`: What one of a server socket's channels says, tagged with the channel, into the socket's one
queue. `Err(n)` is a room that ran ahead of this socket by n events.

`async fn follow`: A server socket follows one more channel: its room joined (counted, capped per ip like
any socket) and a task forwarding its events, tagged, into the socket's queue. The task
ends with the socket (the queue's receiver dropped) or with the room. False at the cap.

`fn is_stream_id`: `digits-digits`, a redis stream id, so a `since` the page sends cannot be anything else.

`async fn after`: The lines of a channel after `id`, oldest first, FILL_LIMIT at most: what the page missed
between the api's answer and this socket, or across a drop. Taken after the room is joined,
so a line in both arrives twice and is dropped by id, never in neither.

`async fn handle_server`: `/chat/<server>/*`: every channel of a server on one socket (docs/groups.md). The room page
opens this one and switches channels on screen, with no other socket and no history frame:
it drew every channel from `GET /api/groups/:group/messages`, and says in `since` the newest
id it has per channel, so the lines after each are sent and nothing falls between the api's
answer and this socket (or across a drop, on the reconnect). Lines go out as `message` with
`channel`, the count as `count` with `channel`; a `say` names its `channel`; `join` follows a
channel added since.

`fn remember`: The row for a line redis already accepted. Its own task: the socket goes back to the room.
The row goes under the channel's key (set_aside.rs `begin_in`, by the channel's `uid`), whatever its name is by then,
and under a key no channel has when it is gone. It takes turns with a delete of the line (`reactions::lock_line`) and
writes nothing for a line with a `deleted_key`, nor when redis cannot say whether there is one.

`fn deleted_key`: `deleted:<channel uid>:<id>` in redis, for `DELETED_SECS`: a line `remove_line` took out. By `uid`, so it
holds through a rename. A row is written within 2 seconds or not at all, so a minute is enough.

`async fn last_id`: The newest id in a room's stream, "0-0" for an empty room, None when redis does not answer.

`async fn reader`: Tails one room's stream and fans every new line out to the room's sockets, and its reactions'
stream (`react_key`) in the same XREAD, every reaction to them too.
Own connection: XREAD BLOCK would stall the shared multiplexed one, and the
default 500ms response timeout would cut every block short.

`fn viewer_of`: The account a socket's lines go to, for their reactions' `me`: a login's, none for a reader.

`pub`: The last lines of a room, oldest first (`latest`).

`const MAX_IMAGES`: Ten pictures on one line. The bytes stay in the bucket; the line names the ids. A direct
message (dms.rs) keeps the same cap, through `picture_ids`.

`pub`: The ids a say named. `images` when it sent the set, otherwise the one `image`. Each must
read as a uuid; a repeat is one picture. dms.rs reads a line's pictures with the same rule.

`async fn pictures_exist`: Every picture is one the api kept, uploaded by `who` (media.rs `check`).

`pub`: Ids in a stored field: one id, or several joined by commas.

`fn react_key`: The room's reactions as they happen (`React`): `l` the line, `e` the emoji, `w` who, `on` 1 or 0.
Not the lines' stream, which is the room's last 500 lines and nothing else. A delete
rides here too, `del` the line's id (`remove_line`), so the readers tail no third stream.

`const KEEP_REACTS`: Reactions a room's stream keeps: enough for a reader that fell a little behind, never history.

`const MAX_COMBINING`: A run of combining marks longer than this is "zalgo", not spelling.

`pub`: Trim; keep newlines, but at most two between visible characters; drop control
characters and the invisible format ones (zero-width space, bidi marks and
overrides, word joiner, byte order mark); cap a run of combining marks.
No unicode tables in this binary, so the sets are the explicit code points
that make a line lie about its direction, pad it invisibly, or climb the screen.
groups.rs cleans a badge and a group's description the same way.

`fn is_invisible`: Soft hyphen, zero-width space, the bidi marks (200E 200F), bidi embeddings and
overrides (202A-202E), word joiner and invisible operators (2060-2064), bidi
isolates (2066-2069), byte order mark. Not the zero-width (non-)joiner: emoji
sequences and several scripts spell with those.

`fn is_combining`: The combining diacritical mark blocks.

## `api/src/set_aside.rs`

A channel's key, which its lines are under for good, and holding a channel while something is written to it.

`fn aside`: `<server>/<channel>~<uid>`: a channel's name has no `~`.

`macro key_sql`: A channel's key: `lines_key`, or `<server>/<name>` for one made before that column and never renamed. The words are
the ones of `channels_lines_key_idx`.

`macro named_sql`: The `channels` row of a room's name, `<server>/<channel>`, through the table's primary key.

`const RENAME_KEEPS_KEY`: What a rename writes beside the name, so the key stays what it was.

`async fn key_of`: The key of a room by its name now, None when there is no such channel.

`async fn channel_deleted`: Keeps a deleted channel's key and whether it was kept to roles or hidden, for its media (media.rs `access`). In the
transaction that deletes the channel. A key deleted twice stays kept to roles when it was once.

`async fn group_deleted`: Those rows of a deleted group go with it.

`async fn look`: One try at a channel's row (`FOR KEY SHARE SKIP LOCKED`): held, taken by a rename, a delete or a pin
under way, or gone. It never waits in postgres, so whoever finds it taken gives the connection back, sleeps
(`FIRST_PAUSE`, doubled up to `LONGEST_PAUSE`) and looks again.

`async fn begin_in`: A transaction holding channel `uid`, its key, and its room now, None when it is gone. It waits for a rename or a
delete under way as long as its caller does. The channel's row is locked before its lines, here as in a rename and a delete.

`async fn look_to_delete`: `look`, and then the channel's turn to delete (`notify::deletes_take_turns`). While another delete has the turn the
channel counts as taken.

`async fn begin_to_delete`: A transaction holding channel `uid` with its turn to delete, and its room now, for a sealed line
(shield_groups.rs `unsay`). None when it is gone, `chat is busy, try again` after `HOLD_WAIT`. It keeps no connection between tries.

`const HOLDS`: Channels held at once in a process, of the 5 connections of a chat server (4 in a preview): a redis that does not answer keeps
each held one for its timeout, and the others still serve everything else. The next one waits for a slot, without a connection.

`async fn hold`: A channel by its `uid`, held the same way until `Held.tx` ends, with its key and the room it is now; None when it
is gone, `chat is busy, try again` when neither a slot nor the channel is free within `HOLD_WAIT`. `Held.slot` is let go
right after the transaction ends. Whatever is written by room name or key goes inside it: a line (chat.rs `accept`), a reaction (`react`), a deleted
line (`remove_line`), a hidden link card (unfurl.rs `hide_line`). Ask only `Held.tx` while it is open, not the pool:
enough holders waiting for a second connection would wait on each other.

`async fn hold_to`: `hold`, for a write or for a delete. A delete of a line also needs its turn, and lets go of the slot and the
connection between tries, so deletes waiting on each other never keep a post out.

`mod testing`: Built for tests only: how often `hold_to` or `begin_to_delete` found a channel taken. Postgres shows no waiter for it, so a test counts here to know
that a line waits.

`async fn move_stream`: `RENAMENX`: the stream keeps its expiry and never lands on another one.

`async fn free_streams`: Sets aside whatever redis has under a room's name, the lines and the reactions stream,
under `aside:chat:…` and `aside:chatr:…`. Called with the name's `channels` row held, so nobody else can take the name.

## `api/src/chat_images.rs`

A picture on a chat line. The page shrinks it first and posts the bytes here;
the say names the id, and the panel fetches it back. See docs/chat.md.

Webp, or jpeg when the browser cannot write webp. Profile pictures and group
pictures stay jpeg and do not come through here.

Who may post one and who is served one is media.rs's: a group channel's and a direct
message's are for those who may read them.

`const MAX_BYTES`: About five lines, drawn at two pixels per screen pixel, is still a small file.

`const RATE_PER_WINDOW`: Pictures per login per ten minutes. A chat, not a gallery.

`const THUMB_SIDES`: The small copies of a picture, by their short side: 160 (rows and tiles), 320 (the catalog,
link cards, and every picture drawn small on a screen with one dot per point) and 816 (the cards of a board on a phone, and every
picture drawn small on a sharper screen). `?thumb=<side>` draws one on the first ask and keeps it beside the original; a
picture that is animated or not larger is sent as it is. A picture of a private chat or group has them too, with the same question
who may see it asked first and the same `private, no-store`; one that is not sent yet gets none. The pictures of an about page have them
under `about/<row uuid>/<id>-t<side>.webp` (`Whose`). A copy keeps the color profile, and see-through edges get no dark rim.
At most 2 are drawn at a time (3 with an overdue one) with 64 MB of pictures waiting, and after 250 ms the full picture is sent instead,
so a page full of new pictures never holds up an upload. Deleting, the sweep and the purge at Cloudflare go over this list. A card at 430 px draws its picture 408 by 272 points. With three pixels per point a
picture 3:2 or wider needs a short side of 816, and a square or tall one (it would need 1224) still has two pixels per point.

`pub`: A chat picture kept: the row (postgres makes the id, the same as every other id, with the
bytes' sha256 and the uploader's address), then the bytes; a failed save deletes the row.
The upload's way in, and a chat video's poster's (chat_videos.rs), which the api drew itself.

`async fn some_stored`: The storage names of a few posted pictures, for health at the start of an api (s3.rs `start`).
From a random id on, and round to the first ones, so it reads a few rows by the primary key however big the table is:
there is no index on `posted_at`, and the newest ones would read all of it. Pictures taken down keep their row while a
board post shows their place, so those are left out. Each api gets others, so damage in one spot is not the whole storage.

`async fn take_down`: `DELETE /api/chat-images/:id`: a site admin's takedown. The bytes out of the bucket, the row
gone (a video it was the poster of keeps no poster), and the lines naming it say "removed".
204; 401 nobody, 403 anyone else, 404 no such picture.

`pub`: The picture `id` out of the bucket, then its row; a failed delete in the bucket keeps the row,
so the takedown can be tried again. chat_videos.rs takes a video's poster down this way too.
Its urls are purged from Cloudflare after (media.rs `purge`, cf_purge.rs).

`pub`: A picture of the api's own that is not wanted after all (a video's poster whose video was not
saved): out of the bucket and its row gone, no note kept.

`pub`: The site admins (`ADMIN_NAMES`), the same check as emotes.rs's.

`fn kind`: Webp (`RIFF….WEBP`) or jpeg (`FF D8 FF`). Anything else is refused: the page is meant to send one of these.

## `api/src/arriving.rs`

How every route that takes a file reads it: pictures, videos, voice messages and files of chat, boards, private chat,
about pages, avatars, group icons and banners. The types keep the order: an `Arriving` is a file nobody has read yet,
`counted` gives it a place and makes it a `Counted`, and only that has `all`.

`fn once`: The route's own checks (who sends it, whether they may) before the file is read. Refused, the file is
heard to its end without being kept, and then the answer goes out. A browser that is still sending may never show an
answer that comes earlier.

`struct Room`: The files arriving now, per api process, by the size they announce. `OWN_KB` is one visitor's share
(an account, or an address without one): ten of the biggest pictures and one of the biggest files. `ALL_KB` is
everybody's, and `SMALL_ONLY_KB` of it is kept for files of at most `SMALL_BYTES` (encoding.rs). Past either, the
answer is 503 `try again`. While there is room, a file that has its place is read to its end however slow it is.

`fn make_room`: A place is given up when others need it and the file hardly moves. When the next file does not fit in
everybody's room, files that have been arriving for `TIME_TO_GET_GOING` (60 s) at under `HARDLY_MOVES` (4 KB/s) on
average give up their place, the slowest first and only as many as needed. A big file takes the place of big ones
before small ones. If that would not make enough room, nobody gives up a place and the next file gets the 503. A file
past its sender's own share never takes a place from another. A file that gave up its place is answered like one that
went silent, and nothing of it is kept.

`fn announced`: A size that is missing or makes no sense counts as `BIGGEST`, a bit more than any route takes.

`counted` hands out the place next to the `Counted`. The route holds on to it until the file is stored or refused, so a
file keeps its place until it is stored. A file that is too big, broken off, silent (finish.rs) or given up ends the
route, and its place is free again. Dropping the place is all it takes, so an error, a panic or a sender who leaves
never keeps one.

`fn keeps`: The file's bytes with the place inside them, for a file handed to storage (s3.rs `put_file`). The place is
free once the route is done and the last of those bytes is gone.

`fn arrived`: From here a file counts as big as it is, not as big as it announced.

`fn move_arrived`: A file that is all there moves out of the room into the space beside it (`ARRIVED_KB`, what one line
of encoding.rs holds when it is full) and out of its sender's share, so files waiting to be encoded take no room from
files still arriving. Without space there it keeps its place in the room, and moves over once another one is stored. It
no longer counts as slow and is never ended for another.

## `api/src/encoding.rs`

The one line that pictures wait in to be made webp: chat, board and shield pictures, about-page pictures,
avatars, emotes, group icons and banners with their cut sizes, link previews, and every animated upload
(`pictures::store_animation`). A 12 megapixel photo costs seconds of cpu and over 100 MB while it is encoded, and the box
also runs the database and the other apis.

`const AT_ONCE`: Pictures encoded at once, per api process. The place travels into the blocking job, so a
visitor who leaves mid-encode does not let a third one start.

`const WAITING_KB`: How much sent picture may sit in memory waiting, per api process: twelve of the
biggest (10 mb). Past it an upload is refused at once with 503. Small pictures barely count.

`const LONGEST_WAIT`: Then 503 too. Cloudflare gives up on an answer at about 100 s, and the picture check
and the save still come after the wait.

A waiting upload holds its body and nothing else: no database connection, no thread. When the visitor
leaves, the request is dropped and its place and its memory go with it.

`const SMALL_BYTES`: A still picture of at most 1 mb is small. A bigger one is big, and so is any
animation, since a small file can hold many frames (`is_big`).

Small pictures get past waiting big ones. A big picture first takes one of two `big` places, then waits
for a `running` one; a small one waits for `running` only. So at most two big ones are encoding or next in
line, and the rest wait behind them on `big`. Each of the two waits is first come, first served, so once a
big one is next in line, small ones sent later cannot pass it. The minute covers both waits together.

`fn run_aside`: For pictures nobody uploaded just now: a banner's cut sizes and a fetched link preview. They
first take one of two `aside` places, so at most two of them are ever in the line with the uploads.
`const ASIDE_WAIT`: They wait ten seconds at most. A banner is then shown whole, cached for a minute, and
the next reader asks for the cut again. A link card goes without its picture, and that is not remembered.

`struct Together`: Those who ask for the same thing while it is being made share one piece of work. It goes
on while any of them still waits and is dropped, with its place in the line, when the last one leaves. A
banner's missing cut is drawn this way, one per bucket key.

`Line::of`: Videos, voice clips and pdfs have a line each, with the pictures' places, minute and `WAITING_KB`. Past
them the answer is 503 `try again`. A file over `SMALL_BYTES` is big.

`const SMALL_ONLY_KB`: The part of `WAITING_KB` that big files leave to small ones.

`struct Sender`: What one sender has in a line. A sender is an account, or an address for a visitor without one
(`fn sender`). At most two of their big files and two of their small ones are next in line or running, so somebody
else goes before their third, and `OWN_KB` of theirs may wait: two of the biggest files. It is forgotten once they
have nothing in line. A running job counts as theirs until it is done, also when they leave.

## `api/src/video_convert.rs`

What turns an upload into the mp4 that is kept. See docs/videos.md.

`fn look`: ffprobe's word on the streams and the length, with the demuxer named.

`fn pick`: The video and the sound to keep. `friendly` is an H.264 every browser plays as it is. An iPhone's spatial
sound track (`apac`) is passed over for the plain one next to it.

`fn keep`: A friendly video is put in a new box (`repack`) and made smaller when that is worth it (`smaller`).
Anything else is encoded, and has to be: when that fails the upload is refused.

`fn promising`: Two samples of two seconds each, encoded first, so a long video that would not get smaller is not tried whole.

`fn room_for`: The most bits a second an encode may use: twice the upload's busiest second.

`fn light_table`: The colours of an HDR video (HLG or PQ, BT.2020) as normal ones (BT.709), a table for ffmpeg's `lut3d`.
Debian's ffmpeg has no `zscale`, so the sums are here.

## `api/src/machine_turn.rs`

`fn of`: One of `at_once` turns on this machine, across the apis on it, held in redis (`turn:<machine>:<what>:<n>`). A lease of
30 seconds, renewed every 10, so an api that dies lets go. With no redis the job runs all the same: each api has its own line too.

## `api/src/chat_videos.rs`

A short video on a chat line, the pictures' way (chat_images.rs): the page posts the file
here, the say names the id, and the panel plays it back from the bucket. See docs/chat.md
"videos".

An mp4 or an iPhone's mov of H.264 or HEVC, or a webm of VP8 or VP9 (docs/videos.md),
10 mb and 30 seconds at most. The magic bytes say which container, and a walk of its header
(`probe`) refuses the wrong codecs before anything is run. Then ffprobe reads the file itself
(`prepare`): its streams' codecs again, and how long it really is, the container's word or its
packets' last timestamp, whichever is longer. One it cannot tell the length of is refused, as
is one over 30 seconds; the page's own reading is not asked for.

What the bucket keeps is ffmpeg's copy, not the upload: an H.264/AAC mp4 made by
video_convert.rs. The poster is a frame ffmpeg draws from that copy (a second
in, or the first), kept as a chat picture of the uploader's. ffmpeg and ffprobe run on a
blocking thread, two at most at once on a machine (machine_turn.rs), each with a timeout and, on linux, limits on its
memory, cpu time and file size, reading only local files (`-protocol_whitelist file`) with the
demuxer named, never guessed.

Who is served one is media.rs's: a group channel's and a direct message's are for those
who may read them. A site admin may take one down (`take_down`).

`const MAX_BYTES`: A phone's half minute at a sensible bitrate. The bucket is on the box, and its disk is small.

`const MAX_MS`: Half a minute, and half a second over for a container's rounding (a 30s recording reads 30.02).

`const RATE_PER_WINDOW`: Videos per login per ten minutes, on top of ratelimit.rs's `VIDEO_UPLOAD`. Stricter than the
pictures' 30: each is up to forty times the bytes.

`static CONVERTS`: The videos' line (encoding.rs), across every upload: the box has few cores and the site to serve.
A place may be waited for for ten minutes, since the one before it may take minutes.

`static JOBS`: The same for an about page's clip, which is only looked at (`sample_upload`), never converted.

`pub`: The poster of the video `id`, when the api kept one by that id and it still has its poster.
The say checks this before it keeps a line that names a video, and puts both ids on the line.

`async fn upload`: `POST /api/chat-videos`, the file as the body: 200 `{ id, poster, duration_ms }`, the poster
a chat picture the api drew. 401 for nobody; 413 `video too big`; 400 `not an mp4, mov or webm`,
the codecs' words, `video too long` or `could not tell how long that video is`; 429 past five
in ten minutes. A query is not read.

`async fn show`: `GET /api/chat-videos/:id`: the file, or the part of it a `Range` asks for (206, one range;
several are answered with the whole, which the spec allows), so a player can seek, and
Safari, which will not play a video it cannot ask for in parts, plays it at all. To whoever
may see it (media.rs `access`): 401/403 for anyone else, 410 `removed` after a takedown.

`async fn take_down`: `DELETE /api/chat-videos/:id`: a site admin's takedown. The file out of the bucket, the row
gone, its poster taken down with it, and the lines naming it say "removed". 204; 401 nobody,
403 anyone else, 404 no such video.

`fn range_of`: The one range a `Range: bytes=…` header asks of a file `len` long, as `start..=end`.
`Ok(None)`: the whole file (no header, one this does not read, or several ranges).
`Err`: a range wholly past the end, the 416.

`struct Ready`: What `prepare` made of an upload: the file to keep, its type, its real length and a poster.

`const MAX_PROBE_OUTPUT`: ffprobe's packet list, at most: a 30 second clip's is a few hundred kb.

`const MAX_POSTER_BYTES`: A chat picture's ceiling (chat_images.rs): the poster is one.

`fn bin`: ffmpeg's and ffprobe's paths: `FFMPEG`/`FFPROBE` when set, otherwise found on the PATH.

`struct Scratch`: A directory of one upload's files, gone when this is.

`fn prepare`: The upload made ready to keep, on a blocking thread: probed, its length checked, made an mp4
everybody can play (video_convert.rs `keep`), and a poster drawn from that.

`fn length_of`: The length to go by: the longer of the container's word and the packets' last timestamp, so
neither a header that lies short nor one that says nothing lets a long file by.

`fn packets_end_ms`: The end of the last packet of any stream, in ms: `pts + duration`, read off every packet.

`fn last_packet_ms`: The packets' list as ffprobe writes it, `pts,duration[,…]` a line, `N/A` for one not known.

`fn poster`: A frame of the kept file as a jpeg, 640 on its long side at most: a second in, or the first
frame for a clip shorter than that.

`fn ffmpeg_reading`: ffmpeg, reading `input` as `demuxer` and nothing but the local file, writing over its output.

`fn strip`: No metadata out: the file's, each stream's, the chapters', and no encoder's name.

`fn refused_or_broken`: A file ffmpeg would not read is the file's fault; anything else is ours.

`fn run`: One run of ffmpeg or ffprobe: stdin closed, stdout to `stdout` (or nowhere), stderr kept to
say why, killed past `timeout`. On linux, at a lower priority and with limits on its memory,
cpu seconds and the size of a file it writes, so one bad file cannot take the box.

`fn run_heavy`: The same for an encode: more memory, more time, the lowest priority, and killed when the sender leaves.

`struct Probe`: What the header says about a file: its type and, when written there, its length.

`fn probe`: The container by its magic bytes (`ftyp` at 4, or the EBML mark), then its header walked for
the codecs and the length. Anything else is refused.

`fn boxes`: The boxes laid end to end in `b`: their four letters and their insides. A box that runs past
the end is cut there and ends the walk (a file is whole here, so that is a broken one).

`fn probe_mp4`: `moov/mvhd` for the length, and each `trak`'s handler and first sample entry for the codecs:
every video track H.264 or HEVC, every sound track one of those an iPhone writes, and at least one video track.

`fn points_elsewhere`: A track whose data reference names another file. ffmpeg is told not to follow one either.

`fn vint`: An EBML variable-length number at the start of `b`: its value and how many bytes it took.
An id keeps its length mark (`0x1A45DFA3`); a size drops it, and all ones is `None`, unknown.

`fn elements`: The elements laid end to end in `b`: id and insides. One of unknown size (a recorder's
`Segment` and `Cluster`) runs to the end of `b`, and ends the walk after it.

`fn probe_webm`: The header's doc type must be `webm`. `Segment/Info` says the length (in its timecode scale,
a millionth of a second unless said), `Segment/Tracks` the codecs: every video track
`V_VP8`/`V_VP9`, every sound track `A_OPUS`, and at least one video track. The walk stops at
the first `Cluster`: the header is before the frames.

## `api/src/dms.rs`

Direct messages: a login writes a line to a friend (someone it follows who follows it
back), and every device of either sees it at once. See docs/dms.md.

One table of lines, `dms (from_id, to_id, text, image, sent_at)`, both ids (docs/ids.md): a
renamed name keeps its threads, and a line is shown under whatever name its writer has
now. A thread is the pair, whichever way round. The api is the one writer: a line is a
row, then a `dm` fact on the `events` stream, and the gateway (events.rs) pushes it to
the sockets of both names. Reading is http, a
page at a time. `dm_reads` says how far into each thread a login has read, so the count
of what is new holds across reloads and devices; a read on one device clears the others
through a `dm_read` fact.

A line may carry pictures, the room chat's way (chat_images.rs): the page shrinks each and
`POST /api/chat-images` keeps it, the line names the ids (`images`, ten at most), and the
row keeps them joined by commas in `image`, as a chat line does. The words may be empty
when there is a picture. A video goes the same way (chat_videos.rs): `video` names the id
`POST /api/chat-videos` handed back, and the row keeps it with its poster in `video`
(`<video>,<poster>`, chat.rs `Video`), the line answering `video: { id, poster }`.

A thread is searched the room chat's way too (`GET /api/dm/:name/search?q=`, history.rs
`read_search`: the words, a quoted phrase, and the filters among them), over its own rows
alone: the pair bounds a thread to a few thousand lines at most, so the words are matched
as `to_tsvector` over the text and a link is the rooms' regex over it, with no column or
index of their own.

`const PAGE`: Lines in one page of a thread. A shorter page is the start of the thread.

`const SEARCH_LIMIT`: Hits a search of a thread answers, newest first: the room search's number (history.rs).

`const THREADS`: Threads `GET /api/dms` lists, the newest first. More than a column of faces shows.

`const RATE_PER_MINUTE`: Lines per login per minute: a conversation, even a quick one, not a flood.

`const NOT_FRIENDS`: The one refusal of a line: the pages show it under the box as it is.

`async fn peer`: The account behind a name in the path: a held name answers for the account that left it
(docs/ids.md), a free name is nobody's and cannot be written to. 403 in the friends' words
either way: a name with no account is never a friend.

`type LineRow`: id, from (the name now), text, sent at (ms), the pictures' ids joined by commas (null for none),
then what it answers (`reply_to`) and that line as `QuoteRow` has it (nulls for one not there),
then its reactions (json, reactions.rs `Reaction`s, `[]` for none), then its video and the quoted
line's (`<video>,<poster>`, null for none)

`const LINE_SELECT`: A thread's line as every read of it selects it (`LineRow`), the line it answers joined: of the
same pair, so a reply never shows another thread's words. Its reactions with it, by the name
each reactor has now (reactions.rs).

`type QuoteRow`: The line a reply answers, as a quote: id, who wrote it (the name now), the start of its words
(120 characters, the room chat's `Reply`), their picture's version, its pictures' ids, its video.

`fn quote_json`: A quote as the pages read it, the room chat's `Reply` shape: `images` is how many pictures,
`video` there when it had one.

`async fn quote`: The line `id` of the thread between `a` and `b`, as a quote. None for a line of another
thread, or none at all: a reply answers its own thread only.

`async fn pictures_exist`: Every id a line names is a picture `POST /api/chat-images` kept for the writer (the say's
check, chat.rs `pictures_exist`): 400 `no such picture` or `not your picture` otherwise.

`async fn thread`: `GET /api/dm/:name[?before=<id>]`: one page of the thread with `name`, oldest first, the
newest page without `before`, the page before a line with it. A line is `id`, `from`,
`text`, `at` and `images` (the pictures' ids, empty for none). `friends` says whether a
line may be sent now; the thread reads either way, so an old conversation is not lost
with the follow.

`async fn after`: `GET /api/dm/:name/after?id=<id>`: the page right after that line, oldest first, in the shape
and with the checks of `thread`.

`async fn search`: `GET /api/dm/:name/search?q=`: the lines of the thread with `name` that match, newest first,
50 at most, `{ lines: [{ id, from, text, at, images }] }`, a line as the thread has it. The
box is the room chat's (history.rs `read_search`): the words, a quoted phrase, and the filters
among them, `from:<name>` (one of the two; anyone else finds nothing), `has:image`,
`has:link`, `has:video`, `before:<day>`, `after:<day>`. 400 `say what to look for` for an
empty box, `too long` past 200 characters, and a filter's own words when its value will not
read; 401 nobody; 400 `that is you` and 403 for a name with no account, as the thread is. A
thread reads whether or not the two are still friends, and so does its search.

`fn search_sql`: The query for a search of a thread: the pair ($1, $2), then one clause per thing asked, each
bound in the order returned, and the limit last. The thread index narrows the rows to the
pair first; the rest is read off each row (`to_tsvector` over the words, the rooms' link
regex, `history::LINK`, over the text for `has:link`, `VIDEO_LINK` for `has:video`), since
a thread is a few thousand lines at most and a column for each would cost more than it saves.

`async fn send`: `POST /api/dm/:name` with `{ text, images?, reply? }`: a line to a friend. 201 with the line as
it was kept (`id`, `from`, `text`, `at`, `images`, `reply`: the quote of the line it answers, or
null); the same line comes back through the events socket to every device of both, which is
how the writer's other tabs hear it. 400 `too long` past 500 characters, `nothing to say` for
nothing once cleaned and no picture, `bad picture`, `too many pictures` (ten is the cap) and
`no such picture` for ids the upload never handed out, `no such line` for a reply to a line not
in this thread; 403 in the friends' words for anyone who is not one; 429 past 60 a minute.

`const REACT_PER_MINUTE`: Reactions per login per minute, apart from the lines': a click on and off again is two.

`async fn react`: `PUT /api/dm/:name/react` with `{ id, emoji, on }`: the login's `emoji` on line `id` of the
thread with `name`, or off it (docs/dms.md "reactions"). 200 with the line's `reactions` as
they are now; a change also goes out as a `dm_react` frame to every device of both. Putting on
one already there, or taking off one that is not, is no change and no frame. 400 `not a
reaction` for an emoji off the list (reactions.rs `EMOJIS`), `no such line` for a line not in
this thread, `too many reactions` for a new emoji on a line with 20; 403 in the friends' words
for anyone who is not one, the way a line is; 429 past 120 a minute.

`async fn mark_read`: The reader has seen the thread with `peer` up to `id`. Never backwards: two devices
reading at once settle on the further one.

`async fn read`: `PUT /api/dm/:name/read` with `{ id }`: the login has seen the thread up to that line. 204.
A `dm_read` fact tells the login's other devices, so their count drops too.

`type ThreadRow`: peer id, name, verified, avatar, bio, status, last id, last from, last text, last at (ms), unread, last pictures (joined by commas), last video

`async fn list`: `GET /api/dms`: every thread the login is in, the one with the newest line first, with the
other side as the sidebar lists people (face, ✓, bio, how they are), their account `id`,
the last line, and how many of their lines are past what the login has read. 100 at most.
401 for nobody.

## `api/src/emotes.rs`

A group's custom emotes, discord's server emoji (docs/chat.md "emotes").

An emote is a picture under a name in one group (`group_emotes`): the name is
`[a-z0-9_]`, 2 to 32, once per group, and a group holds `MAX_PER_GROUP`. An owner manages
them, and a role with the emotes power (group_mod.rs `EMOTES`), as it does the rest of a group.
The upload is a png, jpeg or webp of `MAX_BYTES` at most; the api decodes it and draws it again
as a `SIDE`-square webp (`redraw`), so what the bucket holds is a picture this binary made, with
no metadata in it, and anything that does not decode is refused.

In a line's text an emote is the token `<:name:id>` (`tokens`). Using one is for a member of
its group, in a group's channel and a direct message alike: the line is
settled when it is sent (`settle`), each token the sender may not use going back to plain
`:name:`. A line's length is counted with each token as its `:name:` (`shown_chars`), the
words the reader sees. A reaction may be an emote too, by its id (reactions.rs).

`pub`: Emotes in one group, at most.

`const MAX_BYTES`: The picture as it comes. The page crops and shrinks it first; this is the ceiling.

`const FORM_SLACK`: The multipart's own bytes around the picture and the name.

`pub`: The side of the square the api draws, in pixels: 1.375em at two pixels a screen pixel, and room for the jumbo size.

`const MAX_SOURCE_SIDE`: A source picture's side, at most: a small file can still claim a huge canvas.

`const RATE_PER_WINDOW`: Uploads per login per hour, on top of the upload tier (ratelimit.rs): an emote is a picture
the api decodes, so a little tighter than a chat picture's.

`const LOOKUP_MAX`: Ids in one `GET /api/emotes?ids=`.

`const NAME_MIN`: A name, in chars.

`pub`: A name as typed: trimmed and lowercased, then held to the rule. 400 in the rule's words.

`pub`: One `<:name:id>` in a line's text, where it stands (bytes, the `<` to past the `>`).

`pub`: The emote tokens in `text`, in order. Anything shaped otherwise is words, as typed: a name off
the rule, an id that is not a uuid, a `<:` never closed.

`pub`: A line's length as its reader sees it: each token is its `:name:`. The limits on a line
(chat.rs `MAX_TEXT_CHARS`) count this, so an emote costs what it shows.

`pub`: The longest a line may be with its tokens written out: every char of `MAX_TEXT_CHARS` could
be a two-letter emote's, `<:ab:` + 36 + `>` for `:ab:`. A chat frame holds this (socket.rs).

`pub`: `text` with each token rebuilt: `<:name:id>` with the emote's own name for one `user` may use
(a member of its group), plain `:name:` for any other (not a member, a deleted emote). The database not answering leaves every token plain: a line does not fail
for its emotes, and none goes through unchecked.

`async fn usable_of`: Of `ids`, the emotes `user` may use, with their names: those of a group they are in.

`pub`: Whether `user` may use emote `id`: it is there, and they are in its group.

`pub`: The upload decoded and drawn again: the middle square of it, `SIDE` on a side, as a lossless
webp. A png, jpeg or webp by its bytes (not by what the form says it is); anything else, or
one that does not decode, is `NOT_A_PICTURE`. What comes out has none of the source's metadata.

`async fn need_manager`: Owners, a role with the emotes power, and a site admin (group_mod.rs `allows`). 403 for anyone else.

`type EmoteRow`: id, name, uploader's name now (none for a gone account), unix seconds

`async fn list`: `GET /api/groups/:group/emotes`: the group's emotes, oldest first, for a member or a site
admin, with the cap and whether this login manages them. 403 `join the group first`.

`async fn upload`: `POST /api/groups/:group/emotes`, multipart: `name` and `image` (png, jpeg or webp, 512 kb).
A manager's. 201 with the emote. 400 for the name's rule or a non-picture, 409 for a name the
group has, 409 `FULL` at the cap, 413 past the size, 429 past `RATE_PER_WINDOW` an hour.

`async fn rename`: `PATCH /api/groups/:group/emotes/:id` `{name}`: a manager's rename. The lines already sent
keep their token's id, so they draw under the new name. 409 for a name the group has.

`async fn remove`: `DELETE /api/groups/:group/emotes/:id`: a manager's. 204. The lines that used it draw its
`:name:` from now on, and the reactions with it go (reactions.rs).

`pub`: A group on its way out: its emotes' pictures out of the bucket (the rows go with the group).

`async fn mine`: `GET /api/emotes/mine`: every emote of every group this login is in, by group then name: the
composer's `:` list and the reaction picker's sections. None for nobody.

`async fn lookup`: `GET /api/emotes?ids=a,b`: what the tokens in the lines on screen are, for anyone (a public
group's channel is read by everyone): name and group for each id still there. One missing is deleted,
and the page draws its token as plain `:name:`. `LOOKUP_MAX` ids at most; past that, ignored.

`async fn picture`: `GET /api/emotes/:id`: the picture, a webp, cacheable like a group's icon.

## `api/src/group_mod.rs`

An owner's powers, and the custom roles under them. See docs/groups.md.

The maker of a group is an owner. An owner can do everything, including name another owner.
Only an owner can do that. The picture and the banner are the owner's too: no role carries
them. A custom role is a name, a colour and a set of the powers below. It cannot grant
owner, it cannot touch an owner, and it reaches only the powers its holder has: whoever
makes, changes, deletes, gives or takes a role must hold every power on it. A role is
known by a uuid postgres made (0001-baseline.sql, docs/ids.md), so a rename is a save like any
other, and a page holds a role open while its name changes under it.

`pub`: Edit the about line, the colour, public or private, and the member order. Not the pictures: those are the owner's.

`pub`: Make, edit, delete and hand out custom roles. Not owner.

`pub`: Add a channel, rename one, and delete one that is not the home channel (`general`).

`pub`: Remove a member who is not an owner.

`pub`: The same, and they cannot join again until the ban is lifted.

`pub`: In a voice channel: server mute, deafen, disconnect, and move someone to another voice channel.

`pub`: Upload, rename and delete the group's custom emotes (emotes.rs).

`const MAX_BANNER`: The banner is 2560x640, the room's width on a sharp screen; a photo at that size needs the room.

`pub`: What this login may do here. An owner may do all of it. A site admin may do the listed
powers too, and still cannot name an owner: that check does not call this. A role counts only while its holder is in the group (`held`).

`struct Shaper`: Who is shaping a role, and what they hold. See `shaper`.

`async fn shaper`: The login shaping a role: an owner, a site admin, or the roles power. 403 for anyone else.

`fn not_an_owner`: A role cannot touch an owner: only an owner gives one a role, or takes one back.

`async fn role_perms`: A role's powers, by id, in this group. 404 `no such role`.

`async fn need_owner`: The picture and the banner are the owner's: no role carries them. A site admin may too,
as with everything here but naming an owner.

`fn target_name`: The member a body names (a role given, an owner named, kick, timeout, ban, a transfer): the
name rule, so a 400 `bad name` and not a lookup of whatever was sent.

`async fn owner_role_of`: What the group calls its owner role (docs/groups.md): `owner` until an owner renames it.

`async fn not_the_owner_role`: A custom role cannot be called what the owner role is: that word is the owners' on the roster.

`const MAX_COOLDOWN_SECS`: A role's cooldown is seconds, none to an hour.

`const MIN_TIMEOUT_SECS`: A timeout is seconds, ten to a week.

`fn member_order`: `name`, `newest`, or `oldest`. Owners stay first either way.

`pub`: `GET /api/groups/:group`: the whole room in one answer. The group, its roles, what the
login may do, its channels, who is in which voice channel, the roster (anyone's on a public group; a
member's or a site admin's on a private one), and (for the ban power) the bans. `roster`,
`holders` (who holds each role) and `bans` are null for someone who may not see them. `?roster=<n>` cuts the roster to its
first page, `roster_next` the cursor for `GET .../members?after=`. The page loads this once and then
follows the `group` facts on the events socket (docs/groups.md); nothing here is asked
again on a channel change.

`async fn voice_in`: Who is in voice: `{"<channel>": [{name, uid, since}]}` from `voice:<server>` (voice.rs),
each channel in order of who came first. Only the channels in `seen`, so a hidden channel's
people stay hidden with it. `{}` when redis cannot be asked: the room still opens, and the
`voice` and `voice_left` facts fill it in from there.

`fn seated_by_channel`: The fields of `voice:<server>` (user id to `{name, channel, since, ...}`) as the room's
`voice`. A field that does not read, or sits in a channel not in `seen`, is left out. Someone
in `muted` (a moderator's mute, voice.rs `server_mute`) says `muted: true`.

`async fn set_order`: `PUT /api/groups/:group/order` `{order}`: how the member list sorts after the owners. Appearance.

`async fn put_color`: `PUT /api/groups/:group/color` `{color}`: the group's colour, `#rrggbb` as the create form
takes it (`groups::clean_color`). Appearance, like the about line. The `color` fact repaints
the room, and the lists the page has, at once.

`fn role_json`: One role as the room, the list and a save's answer say it. `channels` is the ones kept to it that
the asker sees, `cooldown` the seconds its holders wait between lines (0: none).

`fn role_fact`: The `role` fact: one frame for everyone in the room, so it says only that the channels
kept to the role changed (`channels_changed`), and a page asks the room for its own.

`async fn roles_of`: The group's roles, oldest first: the id is a uuid and says nothing about the order. Each
with the channels kept to it that are in `seen` (`groups::visible_channels` of the asker), by name, and its cooldown.

`async fn holders_of`: Who holds each role, by the name they have now: `{"<role id>": [name, …]}`, a role nobody
holds left out. A holder is listed while they are in the group. The whole group's, not a roster page's, so a line's speaker past the pages
loaded so far still wears their role's colour in the chat (docs/groups.md).

`async fn kept_channels`: The channels a new role's body names, cleaned, as the shaper may put them: each a channel of the
group the shaper sees (`groups::may_see`; a hidden one and a missing one are both `no such
channel`, so the roles power cannot unlock for itself what it cannot see), never the home
channel (`general` until renamed: everyone's), each once, with its uid. Sorted, as `roles_of` lists them.

`async fn hold_channels`: Holds the rows of those channels to the end of the transaction, after the group's row and by uid, so
a rename or delete waits. 404 when one is gone or has another name since `kept_channels` read it: a
new role is never kept to another channel that took the name.

`async fn keep_channels`: Keeps `channels` to a role just made. Within the caller's transaction.

`async fn kept_and_seen`: The channels kept to a role that this login sees (`groups::sees_sql`), by name.

`async fn hold_keeps`: Holds the group's row to the end of the transaction, so a channel's save, a role's
delete, a role given, a voice channel's delete, the channels' order, the word filter's settings and someone leaving take turns in one group. Taken first, before any role, channel or filter row, as the other group writes do.
`FOR NO KEY UPDATE`, so a join, a warn or a word taken off, whose rows point at the group, does not wait for it, and no line does.

`async fn alone_keeps_unseen`: Whether some channel is kept to this role alone and this login does not see it.

`async fn keeps_unseen`: Whether some channel kept to this role, by it alone or not, is one this login does not see.

`fn keeps_what_you_miss`: The 403 a role's delete and a role given share when such a channel is not seen.

`async fn save_role`: What `update_role` (PUT, every field) and `change_role` (PATCH, some fields) share. The
role is locked under `hold_keeps`, a field or power that is not in the change keeps its value of that
moment, and the reach is checked there for the role as it was and as it becomes. With a `turn` each field and
power is asked on its own (save_turns.rs), and those left unwritten are named in the answer's `left`.

`async fn update_role`: `PUT /api/groups/:group/roles/:id`: the role replaced whole, name included: a rename is
this, since the id is what the role is known by. The same reach as making it. The channels kept
to the role stay as they are: `channels` in the body is accepted and not read
(`set_channel_roles` is the way to change them). The answer's `channels` are read after the save
(`kept_and_seen`), and the `role` fact says `channels_changed` false.

`async fn delete_role`: `DELETE /api/groups/:group/roles/:id`: the same reach as making it. No refusal depends on
the body: who may not delete the role is refused the same with any body. 403 and nothing
changed when the role alone keeps a channel the asker does not see (`alone_keeps_unseen`). A channel
no other role keeps is hidden first (`hide_what_it_alone_keeps`: `channels.hidden`), so it does not
open. The channels are locked by uid before that, as a rename locks them, and the names are read
after, so one renamed at that moment is hidden too. In the same `UPDATE` each channel that is hidden
notes a change of who sees it in its `save_turns` (`write_hidden`, `Book::seers_changed`), by the page in
the body's `turn`, or by nobody it can name when there is none or it cannot be read; one another role still
keeps notes none. A role made with `channels` notes each of them the same way (`keep_channels`). The checks, the hiding and the delete are one
transaction under `hold_keeps`. An `unrole` fact. 204.

`fn changed_roles`: The roles in one list and not the other: the ones a channel's save keeps it to, or lets go.

`async fn set_channel_roles`: `PUT /api/groups/:group/channels/:channel/roles` `{ roles: [id, …], uid? }`: who sees the channel
(docs/groups.md), from the channel's side. The channel is kept to exactly these roles, in
one transaction under `hold_keeps`; an empty list is everyone's (no `channel_roles` rows). A hidden channel is hidden no more, whatever the list. With `add` or `remove` only
those roles change, and a channel left without a role is hidden unless the form showed everyone and it was open or kept before. The channels power,
and a member. Each role kept or let go must be within the caller's reach, as with a role's
own save: nobody hands a channel to, or takes one from, a role carrying a power they do not
hold. → `{ channel, roles, hidden }`, and one `role` fact, for one of the roles whose channels changed, so an
open room asks again who sees what; a `seers` fact when no role's did and the channel was hidden, or when every role whose did is deleted by then. 400 for the home channel (everyone's), 404 for no such channel
or a role not of this group, 403 without the power or out of reach. Whether it is the home channel and its
uid are read from one row, and the uid is checked again under the lock, so a channel that takes the name in
between is left alone. The page may send the `uid` of the channel it opened: another one is 409 `channel_changed` and nothing changes.

`async fn transfer_ownership`: `POST /api/groups/:group/transfer` `{ name }`: the group is `name`'s from now on, and not
this login's (docs/groups.md): they are made an owner and the caller stops being one, in one
transaction, so the group has an owner throughout. An owner, for a member who is not one
(an owner already is 409), not themselves (400); the cap on owning counts for them as it
does for a naming. Two `owner` facts, theirs then the caller's. 204. The caller keeps their
roles and stays in the group; the members tab asks before this. A timeout running on the new
owner ends in the same transaction (`end_timeout`, also in `name_owner`), then a `timeout` fact
with `until` null, only when there was one. A refused change leaves the timeout.

`async fn rename_owner_role`: `PUT /api/groups/:group/owner-role` `{ name }`: what the owner role is called from now on
(docs/groups.md): the word on the roster's crown and the roles tab's first row. An owner
(or a site admin). A role's name rule; not a custom role's name (409). → `{ name }`, and an
`owner_role` fact to every room open. Owning itself is untouched: the owners stay the owners.

`const MEMBERS_PAGE_MAX`: The most of the roster one page carries (`GET .../members?limit=`, the room's `?roster=`).

`const MEMBERS_PAGE_DEFAULT`: A page's size when `limit` is left out but `after` or `q` asks for a page.

`struct Page`: One page of the roster: at most `limit`, after the row `after` names (`Cursor`), and with
`q`, only the members whose name, or a role they hold, has it in it.

`struct Cursor`: Where a page left off: the last row's sort key (owner, when they joined in microseconds,
name), so the next page goes on from there however many joined or left in between. Written
`<0|1>.<micros>.<name>`; the page hands it out as `next`, opaque to the client.

`fn page_of`: A page's `limit`, `after` and `q` read; none of them is the whole roster (`None`), the
answer from before there were pages. `limit` is held to 1..=MEMBERS_PAGE_MAX. `q` is the
room's search box (history.rs `SEARCH_CHARS`): 400 past that, or with a control character
(postgres refuses a \0).

`fn like_pattern`: The words as a `LIKE` pattern that means them: a `%` or `_` typed is not a wildcard.

`async fn members_of`: The roster: every member with their picture, when they joined (unix seconds, so a room
keeps the order right as people come and go), whether they own the group, and the roles
they hold. Owners first, then `order` (`name`, `newest`, `oldest`), the name breaking a tie.
With a `page`, that page alone and the cursor of the one after it (`None` at the end);
without, all of it and `None`.

`async fn members_where`: `members_of`, or with `only`, that one member's row alone (none when they are not in it).

`async fn timeout`: `POST /api/groups/:group/timeout` `{ name, seconds, reason? }`: no line of `name`'s in the group's
channels for that long (docs/groups.md): the chat refuses them with `timed out` and the wait.
The kick power; a member (404), not yourself (400), an owner only by an owner (403); ten
seconds to a week (400). Set again by a moderator, the new end stands, sooner or later; the word filter's
(`time_out` with no `by`) keeps a longer one that is running, whose end, reason and giver stay, and the sender is
told the wait that is left on it. A row of its own (`timeouts`), so
leaving and joining again does not end it; the expired rows of the group are swept here.
`reason` is kept with it, a ban's rule. They are out of voice too, and kept out until it ends
(voice.rs). A `timeout` fact carries `until`, unix seconds. 204.

`pub`: Writes a timeout (`time_out`), a moderator's or the word filter's (no `by`), in one transaction with
`put_ban`'s locks in `put_ban`'s order: their memberships, the group's row, the account rows. Under them it asks
again whether they are an owner (`spares`), so a promotion going on at the same time is waited for. `None` and
nothing written for an owner, unless another owner gives it: the route answers 403, and the word filter only
refuses the line (`punish` gives a warn with no count) and leaves them in voice. The sweep of expired rows is on its own, before
the locks.

`async fn lift_timeout`: `DELETE /api/groups/:group/timeout/:name`: the timeout lifted, early. The kick power,
never on yourself (400), whoever you are; an owner's only by another owner or a site admin (403). 204, also when there was none; the name needs an account (404), not a membership, since a timeout
outlives a leave. A `timeout` fact with `until` null.

`async fn list_timeouts`: `GET /api/groups/:group/timeouts?q=&cursor=&limit=`: the timeouts still running, newest
first, a page at a time: `{ items: [{ name, avatar, until, reason, by, member, created_at }], next_cursor, total }`
(`mod_pages.rs`). `until` is unix seconds; `by` is null when whoever set it is gone; `member` is false for one
who left while timed out, since it outlives a leave. The kick power, the one that sets and lifts them, as the
bans list is the ban power's.

`async fn ban_count`: How many are banned, for the room payload's `ban_count`.

`async fn list_bans`: `GET /api/groups/:group/bans?q=&cursor=&limit=`: who is banned, newest ban first, with the
reason and who banned them, paged the same way.

`pub`: True when this account is banned from the group. Join asks, and `groups::add_member` asks again
inside its transaction.

`pub`: Puts someone out and on the ban list in one transaction (`put_ban`). It takes the lock on their
memberships first (`groups::hold_memberships`), then the group's row, then the account rows, and only then
their membership, so a ban and a join take turns and a rename going on at the same time is waited for.

`pub`: The powers that moderate a member: kick (and with it a timeout, a line's delete, a voice
mute and a disconnect) and ban. A member's lines (`member_messages`) are for either.

`const ACTIONS_PER_MINUTE`: Moderation actions one login may take a minute here, on top of the route's tier (ratelimit.rs
`MODERATE`), so a hijacked login cannot wipe a channel.

`const LOG_PAGE_MAX`: The most of a member's lines one page carries.

`const LOG_REDIS_SCAN`: How far back redis is read for a member's lines: a room's stream keeps its last 500 (chat.rs).

`pub`: Whether `actor` may act on `target` (kick, timeout, ban, a line's delete, a voice mute or
disconnect): never on themselves, and on an owner only as an owner. The rule kick, timeout and
ban have always had; a custom role has no rank above another's.

`fn may_delete`: Whether `actor` may delete a line by `author` (None: no account behind it). Their own always;
anyone else's with the kick power (`moderates`), an owner's only as an owner (`may_touch`).

`pub`: The member a moderation names, for `who` with any power of `bits`: 403 without, 400 for
themselves, 404 for no member, 403 for an owner unless `who` is one. Paced. → (id, name).

`async fn one_member`: `GET /api/groups/:group/members/:name`: one member as the roster has them (name, owner,
avatar, joined, roles, timeout), for the member info modal: the roster's pages may not have
reached them yet. The roster's rule. 404 `they are not in the group`.

`struct LogCursor`: Where a member's log left off: its last line's id and channel, `<ms>-<seq>.<channel>` (an id
has no dot, so the first one splits them). The lines go newest first by (ms, seq, channel).

`fn log_key`: The log's order key of a line in `channel`: (ms, seq, channel), compared the other way round.

`fn merge_log`: The two sides of a member's lines into one page: by (room, id) once, newest first, `limit`
at most, the rest saying where the next page starts. `room` is `server/channel` on the way
in; the channel alone on the way out.

`async fn member_messages`: `GET /api/groups/:group/members/:name/messages?before=&limit=`: one account's lines in this
group, newest first (docs/groups.md), for the member info modal: in the text channels the
caller sees, each with its `channel`, and with what it answered (`reply`) as it was said.
The kick or ban power (an owner, a site admin). A past member's lines too: the name needs an
account, not a membership. `limit` 1..=50 (50 left out); `before` the page before's `next`,
null at the end. Kept rows and the redis tail together, so a line not yet kept (or a chat
that keeps none) is there too. 401, 403, 404 `no such account`, 400 `bad cursor`.

`async fn delete_message`: `DELETE /api/groups/:group/channels/:channel/messages/:id`: the line goes, from redis and
postgres with its reactions (chat.rs `remove_line`), and off the channel's pins. Its author
may delete it; anyone else's takes the kick power (an owner, a site admin), and an owner's
line an owner. Every room open hears it on the chat socket (`delete`, with the channel) and
drops it. 204. 401, 404 `no such channel` (or one the caller does not see), 400 `bad id`,
404 `no such line`, 403. The channel is looked up by name once and followed by its `uid`
from there, so a delete that meets a rename still deletes the line. `no such line` is said only when
the channel is there without the line; a channel deleted in that moment is `no such channel`.

`async fn put_icon`: `PUT /api/groups/:group/icon`: a jpeg, from an owner. The new version goes out as `icon`.

`async fn put_banner`: `PUT /api/groups/:group/banner`: the same, 1 mb, as `banner`.

## `api/src/ip_bans.rs`

Group ip bans by hashed network. See docs/ip-bans-and-vpn.md.

`fn seen`: Records the account's current net in the background, at most once an hour (`record_net`).

`async fn gate`: The one check every way into a group makes: `403 ip_banned` when the caller's net is banned there and the caller is neither exempt nor on `ip_allow`. Logs the refusal to `ip_block_log`.

`async fn ban_nets`, `async fn lift`: The ban's and the unban's half, inside their transaction.

`async fn possible_alts`: The names on a page that share a live banned net, in one query.

`async fn appeal`: `POST /api/groups/:group/ip-appeal`, the modal's `ask keepers`.

`async fn sweep`: Hourly, under a lease: `account_nets` and `ip_block_log` older than 30 days.

## `api/src/groups.rs`

Groups: a login joins one, and its chat lines wear the group's badge. See docs/groups.md.

A group is a name, a short badge, a colour and a line about it. A login owns a couple of
groups at most (`GROUPS_PER_OWNER`, two unless `.env` says otherwise), is in a few, and
deletes the ones it owns.

Every group is also a server. It starts with its home channel, a text one called
`general` (renamable; `channels.home` marks it), and a voice channel called `voice`
(`VOICE_CHANNEL`), and always keeps both kinds. The
maker is its owner and can do everything, including name another owner. A custom role
(group_mod.rs) is a name, a colour and some of those powers, never owner itself.
The explorer lists them; the room is `/chat/<server>/<channel>`.

Badges travel on the chat line itself (`groups`: name, badge, colour, picture, and for the
badge's hover card the line about it, the member count and the banner, as they were when
the line was said), so drawing a room, or a badge's card, needs no lookup here.

Every change to a group is also a `group` fact on the `events` stream (presence.rs), which
the gateway pushes to the sockets watching `group:<name>`: a room on screen loads once
(`GET /api/groups/:group` with the roster and the channels, `GET .../messages` with the last
lines of every channel) and then follows the facts, never asking again.

`const MAX_BADGE_CHARS`: A badge is a word, not a sentence: `VIP`, `mod`. The panel shows it in capitals.

`const GROUPS_PER_MEMBER`: Groups one login may be in. Its lines wear one badge (`badges_of`); the cap stays. Owning has its
own cap, `AppState::groups_per_owner`, read from `.env` (`groups_per_owner_from_env`).

`pub`: Groups one login may own when `GROUPS_PER_OWNER` is not set: the ones it made plus the
ones it was named owner of.

`const TEXT_CHANNELS_PER_SERVER`: Text channels on one server, `general` included; the voice ones have their own cap. The pages
hold the same number, so the add form goes at the cap; and it bounds what `GET .../messages`
answers for one room.

`const VOICE_CHANNELS_PER_SERVER`: Voice channels on one server. A group that had more before the cap keeps them, and adds none
until it is under it again.

`const MESSAGES_PER_CHANNEL`: Lines of each channel in `GET /api/groups/:group/messages`: what a room draws before its
socket says more. The socket fills from the newest of these, so nothing falls between.

`pub`: The name of the channel a group starts with, its home channel (`channels.home`). The home channel is not deleted, never kept to a role, and always text; it may be
renamed, and keeps all that under its new name.

`const VOICE_CHANNEL`: The voice channel a group starts with. Unlike
`general` it may be renamed or deleted, only not while it is the server's last voice channel.

`const CHANNEL_KINDS`: A channel is one of these: text for lines, voice for talking. Text unless asked.

`const RESERVED_CHANNELS`: Words the chat history routes already use, so a channel cannot be one of them.

`const MAX_CHANNEL_COOLDOWN_SECS`: A channel's cooldown is seconds, none to an hour, like a role's.

`pub`: What a chat line carries for each group its speaker is in.

`type BadgeRow`: The columns `badges_of` and `badge_of` read, in `BADGE_COLUMNS`' order.

`const BADGE_COLUMNS`: What a badge reads from `groups g`: the word and colour, the picture's version, and what the
hover card wants (the line about it, the member count, the banner's version). The count is a
subquery on the memberships' group index, so a speaker's badges stay one query.

`pub`: The badges of these groups, by name (the inbox's channel rows, notify.rs `list`). One query
for any number; a name no group has any more is left out.

`pub`: A group's name follows the name rule, from the path or the body.

`fn tagged`: The address: the title, then `-` and four digits. A long title is cut so the whole
thing still fits the name rule (32).

`fn clean_badge`: Cleaned like a chat line (no control or invisible characters, no zalgo), on one line,
1 to 12 characters.

`pub`: `#rrggbb`, lowercased.

`async fn member_of`: How many groups an account is in. The cap says when joining one more is one too many.

`pub`: `GROUPS_PER_OWNER` from the environment: how many groups one login may own. Unset or
empty is the default; anything that is not a count of one or more is said in the log and
the default is used, since a cap of zero would let nobody make a group. Never above
`GROUPS_PER_MEMBER`: every group a login owns is one it is in, so a higher cap could not
be reached, and the pages would offer `create` for a group the api refuses. More is said
in the log and `GROUPS_PER_MEMBER` is used.

`fn groups_per_owner_from`: The rule behind `groups_per_owner_from_env`, on the raw value, so it can be tested.

`pub`: How many groups this account owns: the ones it made, and the ones it was named owner of.
Making another, or being named owner of another, is refused at `groups_per_owner`.

`pub`: The words for the cap on owning, as the create and the naming of an owner say it: `a
group already. one each` for a cap of one, `2 groups already. that is the cap` above it.

`pub`: How many are in the group now: on every `joined`, `left` and `banned` fact, so a room
never counts on its own.

`pub`: One change of a group, to whoever has its room open (docs/groups.md). After the row is
written, never before: a watcher patches what it has, and must not run ahead of the api.

`type GroupRow`: name, badge, color, about, made_by, members, mine, public, title, tag, icon, primary

`async fn list`: `GET /api/groups`: every group a stranger may see, oldest first.
A private group is here only for someone in it. `primary` is the asking
login's primary group (`set_primary`), always false for nobody. `made_by` is the
maker's name as it is now, by the id: a renamed maker reads right everywhere.

`async fn create`: `POST /api/groups`: a login makes a group and is in it, as its owner. 201 with the group as
the list shows it. The body's `name` is the title. The stored `name` is that title plus `-`
and four random digits, so the same title can be made again. 400 for a bad name, badge or
colour; 403 while the login owns as many groups as `GROUPS_PER_OWNER` allows; 409 `name
taken` when eight draws of the digits were all taken.

`async fn join`: `POST /api/groups/:group/join`: 204, also when already in it. 401 for nobody, 404 for no
such group, 403 past the cap or when banned. Whoever joins starts with no roles in the group. Every way in
ends in `add_member_in`, which holds the account's memberships (`hold_memberships`), then the group, reads the
account's name and the bans under it, and clears the account's join request in the same transaction. No caller passes
a name. A private group files a request instead (`shield_groups::request_join`), under the same hold.

`async fn leave`: `POST /api/groups/:group/leave`: 204, also when not in it. 401 for nobody. 403 when this
login is the only owner and someone else is still in it: name another one first. The last
person out deletes the group. Their roles in this group go with them, in the same transaction.

`async fn set_primary`: `PUT /api/groups/:group/primary`: the one group whose badge this login's name wears, in
place of the first joined (`badges_of`), and the one its card shows (`badge_of`). 204. 401 for
nobody, 403 `join it first` for a group it is not in. Leaving the group, or the group going,
takes the choice with the membership row (0001-baseline.sql).

`async fn clear_primary`: `DELETE /api/groups/:group/primary`: back to the first joined group's badge. 204, also when it was not
the primary. 401 for nobody.

`pub`: A group with nobody in it is gone, pictures included. Whoever still has
the room open hears `deleted`.

`async fn remove`: `DELETE /api/groups/:group`: an owner, the one who made it, or an admin (`ADMIN_NAMES`).
204; its members are out with it, and the inbox rows of its channels go in the same transaction (notify.rs `drop_rooms`), as when
the last one leaves. 401 for nobody, 403 `not your group`, 404.

`pub`: A server and a channel, cleaned. The history words are not channels,
or `/chat/vip/by/alice` would be a room and a search at once.

`pub`: The room key `server/channel` once the channel is really there.

`pub`: Whether this account is in the group. Speaking in a channel asks; reading does not.

`pub`: The sql for "this viewer sees channel `c`" (docs/groups.md): a channel kept to no role is
everyone's; one kept to roles (`channel_roles`) is seen by whoever holds one of them, and a hidden one
(`channels.hidden`, its last role deleted) by no role; an owner, the channels power and a site admin see every channel. A role counts only while its holder is in the group. `c` is the `channels` row in
the query this goes into, `user` the placeholder of the viewer's id (null for nobody) and
`admin` the placeholder of whether they are a site admin.

`pub`: `KEPT`: the sql for "channel `c` is not everyone's": it is hidden, or a role keeps it. Every
query that asks this uses it.

`pub`: `member_sees_sql`: the same as `sees_sql`, for a query whose `user` is already a row of the
group's `memberships`, so it is not asked again.

`pub`: The channels of `server` this viewer sees (`sees_sql`), by name, in their order. What the
room, the messages and the server's chat socket go by.

`pub`: Whether this viewer sees `channel` of `server` (`sees_sql`). False for a channel that is not
there, so a hidden one and a missing one read the same: `no such channel`.

`pub`: `visible_channels`, text channels only: what has lines to read and say. A voice channel
is in the room's list but has no chat, so the messages, the server's chat socket, search
and pins pass it by.

`pub`: `may_see`, for a text channel only: a voice channel has no lines, so asked for its chat it
reads `no such channel`, like a hidden one and a missing one.

`type ChannelRow`: name, about, maker's id, maker's name, cooldown, kind, user_limit, home

`pub`: The channels of one server in their order (`position`, as the channels power last put them;
oldest first until then, `general` first because it was made with the group), as the room
answers them for `user`: the ones they see (`sees_sql`; a channel kept to roles they do not
hold is not here). The same rule as the explorer's: `can_delete` is who made the channel,
or anyone with the channels power (an owner, that role, a site admin).

`struct ExploreRow`: One row of the explorer's query: a server, and one of its channels (none for a server
without one this login sees). By column name: more columns than a tuple takes.

`async fn explore`: `GET /api/explore`: every server this login may see, split into the ones
it is in and the public ones it is not. A private group it has not joined is left out.
Inside each, oldest server first. Channels in their order (`position`), as the room lists them: the ones this login
sees (`sees_sql`), like the room.
`groups_per_owner` is the cap on owning, so a page offers `create` only under it.

`fn channel_kind`: The kind a new channel asks for: text when it says nothing, else text or voice, else 400.

`async fn create_channel`: `POST /api/groups/:group/channels` `{ name, about?, kind? }`: a member adds one, text unless
`kind` says voice. 201, with the `uid` the page opens the new channel's form by. `general` already exists. 20 text channels at most and 4 voice ones,
each kind counted on its own (`add_channel`).

`fn channels_cap`: How many channels of `kind` a server may have.

`fn channels_full`: Why a server holding `n` channels of `kind` cannot add another, or nothing when it can.

`async fn add_channel`: The channel itself, last in the order: 403 `<kind> channels: <cap> at most` when the server
has its kind's cap already (`channels_full`; each kind counts only its own), 409 `name taken`.
The group's row is held while it counts and adds, so two adds at once cannot both slip under
the cap. Every way a channel is made after the group's first two comes through here. A new channel starts empty,
whatever its name was used for before: its key is new, and `free_streams` (set_aside.rs) runs before the commit, and when it fails no
channel is made. `make_group` does the same for the first two. Answers with the new row's `uid`, which the
`channel` fact carries.

`async fn set_channel_cooldown`: `PUT /api/groups/:group/channels/:channel/cooldown` `{ seconds }`: a member waits that long
between their lines in this channel (docs/groups.md), 0 (off) to an hour; beside a role's
cooldown, the line waits for whichever is longer, and the owners, the channels power and a
site admin wait for nobody. The channels power, and a member. → `{ cooldown }`, and a
`channel_cooldown` fact (`channel`, `cooldown`) to every open room that sees the channel.

`async fn take_turn`: The turn of one save of a channel's name or about, to the end of its transaction. First the turn itself, an advisory
lock on the channel's uid (`CHANNEL_SAVE_LOCK`): it is taken before any row, one per save, and nobody takes it while holding a row, so it
is in no circle of waits. It is there because the rows are held in uid order: a rename to a name another channel has may wait for that
one's row and hold nothing of its own yet, and a second save would pass it. Then the rows: the channel, and one that has the wanted name, in uid
order, so two writers of several channels never wait for each other. `FOR NO KEY UPDATE`, so a line or a mention does not wait. The wait for
the turn ends after 2 seconds (`wait_shortly`), the one for the rows after 2 for each and 3 together (`LONGEST_STATEMENT`), so a save gives up
after 5 seconds at most, with `database error`. Each waits with a database connection in its hand and an api has 8, so when something holds a
channel up, all but one of its savers are gone again before anybody else gives up on a connection (5 seconds). The longer limits of
`allow_big_change` start only when the turn and the rows are held, for the work of a rename.

`async fn reorder_channels`: `PUT /api/groups/:group/channels` `{ order: [name, …] }`: the channels in this order, from
the top. The channels power, and a member. Every name must be a channel of the server, once;
a channel not named (one added since the page read the list) keeps its place after the
named ones. The group's row is held first (`hold_keeps`), so two orders sent at once take turns and the
later one stands. Then the channels' rows, all of them in uid order before the first is written, as `take_turn` does, so a rename at the
same time waits or is waited for. The names sent are matched to uids before the locks, the channels are read again under them and
written by uid, so a channel renamed in between still moves, and the answer and the fact carry its new name. → `{ order }`, the whole list as it now stands; the `channel_order` fact carries
the channels each person sees (`tell_order`). 400 for a name that is not a channel or a name twice, 403 without the power.

`async fn edit_channel`: `PUT /api/groups/:group/channels/:channel` `{ name?, about? }`: the channel is called `name`
from now on, and its line about it is `about`; either may be left out, not both. Who made the
channel, or the channels power; text or voice, the home channel too (it stays the home channel
under its new name). The name goes through the door a new channel's does (the name rule, the
history words, 409 for one the server has). Everything that knows the channel by its name
follows it in one transaction: the row, the mutes, pins and voice stays on it (the foreign
keys cascade), the inbox rows for its lines (`notifications.channel`). The lines kept for search, their reactions and link cards
are under the channel's key and stay as they are; the chat's stream in redis is renamed before the commit,
so the history reads on, and a rename that cannot move it changes nothing. A stream the new name was used for before is
set aside first (`free_streams`). A rename holds the row of the channel, and of one that has the new name,
in uid order first (`take_turn`), as a new order does with every row it writes, so the two take turns. It does not hold the group's
row. Whether the caller may is asked before that. The channel is read again once it is its turn, by its uid, and only then compared with what was sent, so a
save that changes nothing any more, or changes back what another one just stored, is right about it. A save without a `uid` that finds nothing to
change when it comes is answered at once, as ever. The row is changed by its uid as well as its name, so a different channel
that takes the name in between is left alone: 404 `no such channel`. Only what was sent is written: an `about` left
out stays as the row has it when the rename lands, one another caller just saved too, and an empty one clears it. A change goes through even when the caller hangs up. Then whoever sits in a voice one is seated under the new name. → the channel as the room
lists it; a `channel_renamed` fact (`channel` the old name, `name` the new, `uid` the channel's own) when the name
changed, then a `channel_about` fact (`channel`, `about`, `uid`, `seq`) when the line did, to every open
room that sees the channel. A page on the channel moves to the new address. Nothing changed is 200 and nothing.
The name and the about each ask the channel's book for their turn (docs/groups.md, *the order of saves*): the one that is left is named in `left` of
the answer while the other is written, and 409 `changed somewhere else` when nothing was.

`async fn delete_channel`: `DELETE /api/groups/:group/channels/:channel`: refused with 409 when `?uid=` is not the uid the name has now. Who made the channel, who made the server,
or an admin. The home channel (`general`, under whatever name it has now) stays, and so does
the server's last voice channel. For a voice channel the group's row is held first (`hold_keeps`), so two deletes sent at once take turns
and the later one counts what is left. A text channel's delete holds only its own channel, so no one leaving, kicked or given a role waits for it. Its kept lines stay under its key, which no channel has then (docs/chat.md), and `deleted_channels` keeps that key (set_aside.rs `channel_deleted`). Its inbox rows go there too (notify.rs `drop_room`). The `unchannel` fact (`channel`, `uid`) goes to who saw the channel, read from the
roles it was kept to, which go in the same transaction (`seers_by_role`).

`pub`: The channels of `server` this account has muted (docs/notifications.md), out of `seen`, the ones it
sees: none of their lines is a row in its inbox. In the room's answer, so the list can say so. Empty for nobody.
A mute on a channel the account does not see for now is kept, and is listed again once it sees the channel.

`async fn mute_channel`: `PUT /api/groups/:group/channels/:channel/mute`: no inbox row for this channel's lines, for
this login, from now on. 204, also when it already was. What is in the inbox stays, the way
a kind switched off leaves it. 401 for nobody, 404 `no such channel`, also for one the login does not see. Not only
a member's: a mute outlives a leave, so joining again finds the channel as it was left.

`async fn unmute_channel`: `DELETE /api/groups/:group/channels/:channel/mute`: the channel's lines reach this login's
bell again. 204, also when it was not muted. 401 for nobody, 404 `no such channel`, also for one the login does not see.

`async fn read_channel`: `PUT /api/groups/:group/channels/:channel/read`: the login has the channel on screen, so
what was said in it is not news any more: its `chat` rows for the room are read, up to row `id` when the body names one. A `uid` in the body
means the channel with that uid, whatever its name is now; one that is not in this group, or not seen by the login, reads nothing. 204. A
`chat_read` fact tells the login's other devices when anything was still unread. A channel the
login does not see is 204 too, and changes nothing.

`async fn messages`: `GET /api/groups/:group/messages`: the last MESSAGES_PER_CHANNEL lines of every channel
this login sees (`visible_text_channels`: a voice channel, or one kept to roles they do not
hold, is not here), oldest first, keyed by channel: `{ "general": [line, …], "clips": [...] }`.
One answer for the whole server, so a room draws every channel at once and switching
between them asks nothing. Redis only, like the socket's history: the room's stream holds
the last 500 of each. Anyone may read a server (chat.md). 404 for no such group.

`?limit=` (1..=MESSAGES_PER_CHANNEL) is lines per channel: a room asks for what fills its
screen twice, and scrolls up for the rest. `?channel=<name>&before=<id>` is that channel's
page strictly older than line `id`, in the same shape with the one key; a page shorter
than the limit is the start of what redis keeps (the chat's `/before` goes on into
postgres). 400 `bad id`, `before needs a channel`; 404 `no such channel` for one this
login does not see.

The answer's `x-lines-tag` is `lines_tag`: the limit and a hash of every channel and line
as this login sees them. `?seen=<tag>` (`same_lines`) reads the last MESSAGES_PER_CHANNEL
lines as ever and answers 204 with no body when the newest `<limit>` of every channel still
hash the same, the whole answer otherwise.

## `api/src/main.rs`

The json api. Bios live in postgres.

A name with an account (auth.rs) is the one thing a login is for: only its owner can
save its bio, its pictures (profile.rs) or chat as it. A login can also join groups
(groups.rs), whose badges go on its chat lines, follow names (follows.rs), write to
friends (dms.rs), and has an inbox of the last 30 things that happened to it (notify.rs):
a new follower, a friend's line, a line in a channel.

Every users row has a uuid that never changes (docs/ids.md). Logins,
memberships, groups and the pictures in the bucket point at it, so a login can
change its name (auth.rs, `POST /api/name`) and keep all of them. The name stays
the url and every redis key: nothing a person reads is an id.
The tables are `api/migrations/0001-baseline.sql` and the migrations after it, applied at boot (schema.rs).

The same binary run as `api chat` is the text chat server (chat.rs), `api events` the
gateway (events.rs), `api monitor` watches the other boxes from a box of its own
(monitor.rs), and `api passwd <name>` resets a password.

/api/health says how this box is doing (postgres, redis, the s3 bucket,
uptime, build). The pages post their own failures to /api/errors (debug.rs).

`impl FromRef`: The bucket alone, for routes that want nothing else.

`pub`: The status, the words, and for a 429 the seconds until a retry can work (`Retry-After`).

`pub`: Postgres said a unique key was already there (23505): a race somebody else won.

`impl From`: A missing or malformed query string is a 400 in the same `{error}` shape as
everything else, not axum's plain-text page.

`pub`: Lowercase a-z 0-9 _ -, 1 to 32 chars. The same rule as the pages.

`pub`: A name from the path.

`const OPTIONAL_PROBE`: How long the container's `/health` waits for redis, and a start for a real bucket.

`const HEALTH_PART`: The debug db, the dropped reports and the emote count get this long in /api/health,
less than fleet's 1.5s for a whole answer. The bucket has its own limit (s3.rs `HEALTH_PROBE`).

`fn shared_connections`: The connections the whole process shares: 4 in a preview (`api slot`, which only `fleet/slots.yml`
starts), 8 in every other. All pools full at once are 93 of the 100 postgres allows, and admin and blog are refused from
97 on. A roll adds none: the old container is gone before the new one starts.

`const RELEASE_PART`: What /api/health waits for the release deployed. After that it gives the last one read.

`async fn ask_postgres`: One question on a connection of `health_db`, `LONGEST_STATEMENT` at most.

`async fn health`: 200 when postgres and redis answer, 503 otherwise. The rest of the body is for
a monitor: the release deployed (`version`, release.rs) and when, the bucket reachable,
the uptime (it goes backwards after a restart), the build, reports the limits dropped,
the emotes and the pages published (release.rs `pages_published`). See docs/debugging.md.

`const MAX_BIO_CHARS`: The status, in characters. A row saved before this was 500 keeps its longer one until the
next save.

`fn clean_bio`: The status as kept: a chat line's cleaning (no control or invisible characters, no zalgo),
one line (any run of whitespace is a space). 400 past MAX_BIO_CHARS, not cut: the page's
box stops there, so only a script sends more.

## `api/src/profile.rs`

The profile picture and the socials.

The picture is stored in the bucket at `avatars/<id>.jpg`,
keyed by the row's id (docs/ids.md), so a name can change and nothing moves.
The users row only keeps when it was saved. That time is the `?v=` of the
url, so it is cached for a day and still changes the moment a new one is saved.
Only the name's owner may change it, the same rule as the bio.

Socials are where else to find them (docs/socials.md): their links on `/profile/<name>`.
One jsonb document on the row, replaced whole like the bio: how the links sit (`row` or
`grid`), how big, and the links, each a kind from a fixed list (the icon the page draws),
an http(s) url and a label of theirs. Checked at the door, every field: a url that is not
http(s) with a host never reaches the row, so the page can draw what the row holds.

The bio itself is the status, one line beside the name (main.rs `put_user`).

`const MAX_AVATAR_BYTES`: The ceiling on an uploaded picture.

`const AVATAR_CACHE`: The url changes with every upload (`?v=`), so a day is safe.

`type ProfileRow`: bio, picture, account, joined, socials, oauth verified

`pub`: Bio, picture version, account flag, oauth-verified flag, when the account was made and the links, in one query. A name nobody saved anything for is all defaults.

`pub`: Every key a row's pictures can sit under: for a rename that takes a free name's row away.

`pub`: Objects nobody can reach any more, dropped. Best effort: a miss leaves an orphan, nothing worse.

`fn jpeg_body`: The body as the jpeg it has to be: not a form, under `max` (the route's read limit stopped
an oversized one already, and that reads as the same 413 here), and starting like a jpeg.
The page resizes before sending, so this is all the api ever checks of a picture.

`async fn put_avatar`: The route's body limit stops reading at the ceiling, so an oversized upload costs nothing past it.

`const MAX_LINKS`: How many links one name may put on its page.

`const MAX_URL_CHARS`: A link as kept, at most. The page's box stops here too.

`const MAX_LABEL_CHARS`: The words on a link, if they gave any. One line.

`const MAX_SOCIALS_BYTES`: The whole document, as a body: twenty links with the longest url and label each is under 12 kb.

`pub`: How the links sit on the page: in a line that wraps, or as squares with the words under each.

`pub`: How big the icons are drawn.

`pub`: The places a link can be of: the word the page picks its icon by. `web` is any other site.
A word is a label the owner picks, never a check on the host: a `youtube` link may be a
`youtu.be`, a redirector, a linktree. What is checked is the url, the same for every kind.

`const PLATFORMS`: Each kind and its word on the wire. One list, read both ways.

`impl`: A word the row holds that this build does not know (a kind taken off the list) reads as
`web`: the link stays, with the plain icon. The door (`clean_socials`) is where a word is refused.

`pub`: One link: where, the url, and the words on it ('' for the kind's own word).

`pub`: The document the row keeps and the page draws. Replaced whole, like the bio.

`struct SocialsBody`: The body as the page sends it: strings, checked below. `layout` and `size` may be left out.

`fn clean_url`: A link as kept: absolute, `http` or `https`, with a host and no credentials, MAX_URL_CHARS at
most, written back the way the parser has it (the scheme and host lowercased, a control
character escaped: nothing a browser would read differently, and nothing postgres refuses in
json). None for everything else: `javascript:`, `data:`, a path, a bare `twitch.tv/bob`. The
parser is the whatwg one, the browser's own `new URL`, so the api and the page agree.

`fn clean_label`: The words on a link as kept: a chat line's cleaning (no control or invisible characters),
one line, MAX_LABEL_CHARS at most. Empty for none: the page says the kind's word then.

`fn clean_socials`: The body as the document the row will hold, or the first thing wrong with it. Refused, not
trimmed: the bio loses its tail quietly, but a link dropped from the middle of a list is a save
the owner cannot see. A layout or size left out is the default; one given wrong is refused.

`async fn put_socials`: The document, replaced whole. The bio's gate and the bio's upsert, so a name nobody saved
anything for gets its row here too; an empty list clears it. → `{ name, socials }` as kept.

`fn origin`: `https://<host>` as the browser sees it. Caddy keeps the Host header and sets the proto.

## `api/src/save_turns.rs`

The order of the saves of a group's settings. See docs/groups.md, *the order of saves*.

`struct Turn`: What a page sends with a save: its word, the number of the press, and what it had seen. `after` names the pages the tab showed before it.

`struct Book`: One row's `save_turns`: the counter and, for each field, the counter at its last change (what was forgotten, when it has not changed since it came in), the page noted for it (which made that change, or asked for exactly what is stored while nobody was noted), and the newest press of each page. Who sees a channel also keeps who made its changes: the last one of each page (`made`) and the highest that may be somebody else's (`rest`). `gone` is the highest counter of what was forgotten. It is read and written under that row's lock. One that cannot be read is an empty one.

`fn seers_changed`: Who sees the channel was changed by a role that was made or deleted. It puts the channel's own counter up by one: once for each channel a deleted role hides, and once for each channel a role is made with. A delete that leaves another role on the channel does not count. It is not asked whether it may be written: it has been. The page's press number goes into a field of its own (`seers_by_role`), where it tells a press named in `after` from a later one and holds no save back.

`fn asks`, `fn asks_part`: May this save be written? `Write`, `Stored` (it is not written, and its value is the stored one) or `Left`. It notes the press and the change, so it is asked once, right before the write and in its transaction. A part of who sees a channel that undoes nothing (`Now::Beside`) is written also when somebody else changed it since `seen`.

`enum Now`: `Same` and `Other` say whether the value asked for is the stored one. `PartSame` is a save that names only a part of the value, and that part is stored. `Unheard` is for what nobody is told of (the filter): the counter stays.

`fn page_key`: The account and the page's word, hashed: a page's number means nothing for another account, and the row names nobody.

`fn prune`: What is older than an hour goes, beyond 64 presses an account pushes out its own oldest, and beyond 256 fields the oldest go. `gone` rises to the highest counter of a field that went. In a channel's row who sees it never goes, nor does the press number of a role (`seers_by_role`) while its page is noted for a change of who sees it.

`fn changed`: The book to store, or nothing when it is as it was. A save writes it in the `UPDATE` of its value: two updates of one row in a transaction also wait for the rows it points to.

`async fn of_group`, `async fn of_channel`: The book of a row, which is locked until the transaction ends.

## `api/src/schema.rs`

The database is `api/migrations/NNNN-*.sql`, listed in `MIGRATIONS`, starting with
`0001-baseline`. At boot, and in `api release` and `api passwd`, the api applies each listed migration that `schema_migrations` does not
have yet, in order, each in its own transaction with its row, under an advisory lock. A fresh
database gets every migration; an existing one gets only the new ones. Never edit a migration that
has shipped: a change is a new file (api/migrations/README.md).

`const MIGRATIONS`: The migrations in order: `("NNNN-what", include_str!("../migrations/NNNN-what.sql"))`.
Append only. A name is applied once, ever (`schema_migrations`).

`const GIVES_UP_ON_A_BUSY_TABLE`: The migrations that wait 1.2 seconds at most for their table, then roll back to be tried again (api/migrations/README.md).

`const BUSY_TABLE_WAIT`, `const BUSY_TABLE_LIMIT`: `api migrate-additive` starts the next try 3 seconds after one that gave up on a busy table, and starts none once 40 seconds are over. `slot-up.sh` stops it after 300.

`const SHORT_TRY`: Only a try that ended within 2.5 seconds is repeated, so one that waited for two tables still is. A longer one did work under its locks first, and visitors would wait for that again each time.

`struct BusyTable`: The error of a listed migration whose table was busy (Postgres code 55P03) and whose try was short. No other error is tried again.

`async fn until_free`: The tries of `migrate-additive`. Each takes the advisory lock anew and reads `schema_migrations` anew, so nothing is held in between and what another api applied meanwhile is not applied twice.

`pub`: Apply the migrations the database does not have yet. The api calls it at boot, `api release` and `api passwd` before their own work. Chat and events only wait for it.

## `api/src/voice.rs`

Voice channels: the grant a page takes to the voice server, and the voice server's own
calls back here (docs/voice.md).

Joining is two steps. The page asks `POST /api/groups/:group/voice/:channel/join` with its
login; the api checks the person may be there and hands back a grant, 32 random bytes as hex,
kept in redis as `voicegrant:<hex>` for `GRANT_TTL` seconds. The page gives the grant to the
voice server (`/voice`), which redeems it here once (`POST /api/voice/redeem`, GETDEL) and
learns who it is talking to. The voice server never sees the cookie, and a grant is good for
one connection and half a minute.

Who is in a channel is `voice:<server>`, a hash of user id to `{name, channel, seat, since,
beat, session}`, and `voiceof:<user>` says `server/channel` for whoever is in one;
`voice:servers` is the set of servers with anyone in voice. The voice server writes them
through its own calls: `attached` once a person has a seat, `left` when the seat frees, and
one `beat` every 15s for everyone seated. Each stay is a `voice_sessions` row (its id is the
field's `session`), and each change is a group fact on `group:<server>`, `voice` and
`voice_left`, `{who, uid, channel}`. Join only reads them, for `already in voice` and
`channel full`.

A voice server that dies says nothing, so `sweep` drops every field whose beat is older than
`STALE_AFTER` the same way `left` does: its people are gone within a minute.

The internal routes answer only inside the compose network: a request caddy passed (it
always sets X-Forwarded-For) is a 404, and one without `X-Voice-Secret` equal to
VOICE_SECRET is a 403. With VOICE_SECRET unset or empty, voice is off and they are a 503.
Neither the secret nor a grant is ever logged.

`const GRANT_TTL`: How long a grant waits to be redeemed, in seconds.

`const DEFAULT_LIMIT`: How many fit in a voice channel whose `user_limit` is 0 (no limit set).

`const SWEEP_EVERY`: How often `sweep` looks, in milliseconds.

`const STALE_AFTER`: A field whose beat is older than this, in milliseconds, is a seat nobody holds any more: three
beats missed. Swept within `STALE_AFTER + SWEEP_EVERY`, a minute.

`const SERVERS_KEY`: The set of servers that have had anyone in voice, for `sweep`.

`const TAKE`: Takes field ARGV[1] out of hash KEYS[1] and → it, or nil when it is not there. With ARGV[2]
set, a field whose beat is at or past ARGV[2] stays (a beat came in after the sweep looked).
With ARGV[3] set (seat ids, comma separated), a field whose `id` is none of them stays and the
answer is the empty string: a newer seat's. A field with no `id` goes.

`enum Take`: What a `leave` may take: any field, one whose beat is older than a time (the sweep), or one
written by one of these seats (`left`).

`const BEAT`: Sets `beat` to ARGV[2] in field ARGV[1] of hash KEYS[1], only while the field is there: a
beat never brings back someone who left. → 1 when it did.

`const MOVE_SEAT`: Gives the seat of user ARGV[1] in hash KEYS[1] the channel name ARGV[4], when its `room` is ARGV[2] or it has none and
its channel is ARGV[3] (a rename), and their `voiceof` KEYS[2] with it when that named the seat, in one go so neither a beat nor another
rename lands in between. A seat without a `room` gets it.

`const DEL_IF`: Deletes KEYS[1] only while it still holds ARGV[1].

`const FORGET_IF_EMPTY`: Forgets server ARGV[1] in set KEYS[2] only while its hash KEYS[1] is empty.

`pub`: The set of user ids a moderator muted in `server`'s voice (`server_mute`): their mic carries
nothing until a moderator lifts it, across leaving and coming back.

`struct Seated`: One person in voice: the value of their field in `voice:<server>`. `since` and `beat` are
unix milliseconds (as a chat line's `at`), `session` the `voice_sessions` row of this stay.

`fn beat_of`: The beat in a field of `voice:<server>`, None when it has none or is not json.

`fn stale`: Whether a field last beat at `beat` is a seat nobody holds at `now`: more than `STALE_AFTER`
seconds ago, or no beat at all.

`fn secret`: VOICE_SECRET, read once. None while it is unset or empty: voice is off.

`fn same`: Whether two strings are the same, in a time that says nothing about where they differ: both
are hashed first, and the digests compared byte by byte with no early way out.

`fn voice_on`: VOICE_SECRET as `secret`, or 503 `voice is off` while it is unset or empty.

`fn inside`: The gate on every internal route, with VOICE_SECRET as `secret`: 404 for anything caddy
passed, 503 `voice is off` without a secret, 403 `bad secret` for a wrong or missing header.

`async fn may_talk`: A voice channel this account may be in: a member of the server (403), who sees the channel
(404 `no such channel`, a hidden one and a missing one alike), and it is a voice one (400).
→ its `user_limit` and its uid, which a seat keeps as `room`. Join asks this, and redeem asks again: a grant is half a minute old.

`async fn may_stay`: The questions of `may_talk` about a seat that is written, in one read and by the channel's uid.

`async fn keeps_seat`: `may_stay` for the seat an `attached` just wrote. A no takes that session's field alone, no
answer keeps the seat and asks about the group's seats again later (`ask_later`). Runs on when the caller hangs up.

`fn room_for`: How many fit: the channel's `user_limit`, `DEFAULT_LIMIT` when that is 0.

`fn others_in`: How many others are in `channel`, from the fields of `voice:<server>` (user id → json with a
`channel`). `user` is not counted: being in it already takes no second seat.

`fn voice_url`: VOICE_URL, the voice server inside the compose network (`http://voice:7881`). Its
`/internal/voice` is not behind caddy: caddy sends `/voice` alone there, as `/ws`.

`pub`: Takes `user` out of voice in `server` now, whatever voice server seats them: a kick, a ban,
a timeout (group_mod.rs), a moderator's disconnect, an `attached` refused with 403 or 404.
The disconnect is sent whatever `voiceof` says. The voice server drops their peer, and
their seat leaves the room here at once rather than at its `left`. Never fails the caller:
a voice server that does not answer is a warning, and the seat goes from the room anyway.

`pub`: `ask_drop`: asks an api to take `user` out of voice in `server`, from a process with no
VOICE_SECRET: the word filter's timeout and ban (group_automod.rs `punish`), which run in the
chat process. Puts a `DropAsk` on the redis list `DROPS`. A redis that refuses it is a warning.

`pub`: `hear_drops`: every api instance waits on `DROPS` and carries out what it takes
(`drop_asked`). Never runs while voice is off.

`async fn came_back`: Whether the seat is newer than the order and its holder may be in the channel
again: an order that waited for an api does not end the call of someone whose timeout is over.

`const VOICE_MOD`: The powers that moderate voice: kick (docs/groups.md) or the voice power, which says so.

`async fn server_mute`: `POST /api/groups/:group/voice-mute {name, muted}`: a moderator's mute on `name`'s mic in this
group's voice, or its lifting. The voice server stops carrying their audio (and starts again);
they cannot lift it themselves, and it stays across leaving and coming back. The kick or voice
power; not on yourself (400), an owner only by an owner (403), a member (404). A `voice_mute`
fact `{who, uid, muted}`. → `{muted}`.

`async fn disconnect`: `POST /api/groups/:group/voice-disconnect {name}`: `name` out of this group's voice now
(`drop_from_voice`); they may join again. The kick or voice power, and the rules of
`server_mute`. 204, also when they were not in voice.

`async fn leave`: Takes `user` out of voice in `server`: their field (what `Take` allows: any, only while its
beat is older than a time, only one of these seats', or only this session's), their open `voice_sessions` rows, `voiceof` while it still
names this stay, then `voice_left` to the group. Row first, then the fact. → whether there
was a field to take.

`pub`: `follow_rename`: The voice channel of `server` is called `to` now (groups.rs, `edit_channel`): whoever
sits in it keeps their seat under the new name, in `voice:<server>` and in their `voiceof`.
Then the name is read from the database, and the seats move again while it is another one (`follow_name`): two renames may come here
in the other order. The voice server knows a seat by user and server only, so it carries on as it was; the room
follows the `channel_renamed` fact.

`async fn attached`: `POST /api/voice/attached {user_id, server, channel, seat, id?}`: the voice server's, inside only,
once the person has a seat; `id` is its number for the seat, kept in the field. Asks `may_talk`
again (a 403 or 404 for a group also drops them from voice), takes them out of wherever they were
(`leave`), opens a `voice_sessions` row, writes their field, `voiceof` and `voice:servers`,
asks for a group's channel once more (`keeps_seat`, a no is a 404), then tells the group `voice {who, uid, channel, muted}`. → `{session}`.

`async fn left`: `POST /api/voice/left {user_id, server, id?, took?}`: the voice server's, inside only, when a
seat frees. `leave` for the field of seat `id` or of one it `took` (any field when no `id` is
said), and → `{left}`, false when they were not in voice there (already swept, a second
call, or the field is a newer seat's).

`pub`: Every `SWEEP_EVERY`, takes out of voice everyone whose beat is older than
`STALE_AFTER` (`sweep_once`). Not at boot: after an api outage the voice server's next beat
brings its people's fields back to now, and it beats every 15s, so the first sweep waits a
full `STALE_AFTER`. Never runs while voice is off.

`async fn sweep_once`: One sweep over `voice:servers`: `leave` for each stale field (only while it is still stale,
so a beat that lands meanwhile wins), and a server whose hash is empty is forgotten. A field
whose key is not a user id is dropped outright. → how many it took out.
