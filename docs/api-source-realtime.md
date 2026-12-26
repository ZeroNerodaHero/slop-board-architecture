# api/ source: realtime and social

the header comment of each file below and the doc comment of each top-level item, moved here when the source lost its comments (`.cursor/rules/no-comments.mdc`). the code is the truth; these say what a piece was written for at the time of the move, so check a detail against the code before trusting it. accounts, storage, limits and ops are in `api-source-core.md`. chat, groups, profiles, media, voice and boot are in `api-source-chat-groups.md`.

## `api/src/events.rs`

`/events`: the gateway. One websocket per browser, open on every page. A process of its
own, `api events` on :4100, the `events` container: the chat is a different socket in a
different container, and the two share only the plumbing in socket.rs. See docs/status.md.

A socket says hello as a name (the cookie's login, else nobody) and from then on the name
is *here*: a member of the sorted
set `seen:<name>` scored by the time this socket last refreshed it, which it does on its own
20s ping. The first socket in and the last one out of a name are atomic EVALs that also put
a `seen` fact on the `events` stream. A socket may `watch` names: it is told their word
(`presence`) when it changes. Every socket watches its
own name without asking: `me` carries the word and the choice.

Facts come from one redis stream, `events`, written by the api
(`status`, `renamed`, and `dm` / `dm_react` / `dm_read` for the direct messages of docs/dms.md and
`notify` / `notify_read` / `notify_removed` / `notify_back` / `follows_changed` / `asks_changed` / `chat_read` for the inbox of docs/notifications.md, which go to
the sockets that *are* a name rather than to its watchers; the chat process writes `notify`
too, for a line in a channel) and by this module (`seen`).
One task per process tails it and routes
each entry to the sockets that care; the word is derived here, on delivery, from the inputs
(the set, the column), never carried in a fact, so two writers cannot race
a stale word past a fresh one. The pages never write through this socket: the choice is an
http PUT. A socket may also `watch` `group:<name>`: every change to that group (`group`
facts from groups.rs, forwarded whole), so a room on screen follows without asking again.

A `renamed` fact (docs/ids.md) re-keys the sockets of the old name to the new one: they
leave `seen:<old>` at once and enter `seen:<new>`, and they, and the old name's watchers,
get a `renamed` frame. A socket's name lives in the registry, not in its task, so the
ping that keeps it here reads the current one.

`const REPLAY_MS`: How far back the tail starts after a (re)start: the gap of a deploy, replayed. Deliveries
are idempotent (the word is recomputed from the truth), so a replayed entry costs nothing.

`const RECHECK_EVERY`: Every watched name's word again, pushed on change: notices a gateway that died without its
drain (its members go stale and nobody published `seen 0`) and heals an entry a watcher missed.

`const MAX_SOCKETS_PER_IP`: Events sockets one address may hold open at once in this process. The page keeps one per
browser (a shared worker carries every tab), so this is a household's worth of browsers.

`const MAX_WATCHES`: Names and topics one socket may watch at once. The sidebar watches every follow (500 at
most, follows.rs) plus the people on screen; past this a `watch` is dropped.

`const MAX_WATCH_FRAMES_PER_MIN`: `watch` and `unwatch` frames one socket may send in a minute; past it they are dropped
until the minute is over. Each watch of a name costs a lookup of its word.

`const GROUP_TOPIC`: The `watch` that means one group's room: `group:<name>`. Not a name either (the colon).

`fn group_topic`: `group:<name>` → the group, when the rest is a name. None for anything else.

`fn is_topic`: A `watch` that is a topic, not a name: no word to compute or recheck for it.

`const FIRST_IN`: The first socket of a name: trim the stale, add mine, keep the set alive, and say `seen 1`
if the set was empty. One EVAL, so two gateways cannot race a last-out against a first-in.
KEYS: seen:<name>, events. ARGV: socket id, now ms, name, window ms, ttl secs, maxlen.

`const LAST_OUT`: The mirror: remove mine, trim the stale, and say `seen 0` if nobody is left.

`Seat`: a socket's place in the registry. Made the moment it is inserted; dropping it removes the socket
from every index and, unless the process is restarting (`going`), queues its `LAST_OUT` on `leaves`, which
one task (`unmark`) runs. A handler that panics or is aborted is unseated like one that returned.

`const OUT_QUEUE`: frames waiting for one socket (1024). A socket that falls this far behind is not
buffered further: it is closed with 1013 `behind` and the page reconnects and asks for its whole set again.

`pub`: Every open socket of this process, and two indexes over them: which sockets are a name,
which sockets watch it. Behind one lock; nothing in here waits on the network.

`pub`: `api events`: the gateway on a listener of its own. `GET /health` for the container's
check, `/events` for the browsers, `/online` for the tests inside the network. On SIGTERM
every socket gets a close frame and up to DRAIN_LIMIT to leave, like the chat's rooms.

`async fn ws`: The login cookie came with the handshake; `handle` reads it. Not the `Me` extractor: a
database error would be a 500 before the upgrade, and a nameless socket may still watch.

`async fn online`: `{ "<name>": <open sockets in this process> }`. Inside the compose
network only (no caddy route); the tests read it locally, the truth for everyone else is
`presence` on `GET /api/users/:name`.

`async fn identify`: Who the socket is: the cookie's login; else nobody (no login, or a database that did not
answer: admitted, it may still watch, it marks nothing).

`async fn tail`: One tail of `events` per process, on its own connection. Starts REPLAY_MS back, continues
from the last id across redis blips, and when redis is back tells every socket to re-mark.

`async fn recheck`: Every RECHECK_EVERY, the word of every name somebody here is or watches, pushed on change.

## `api/src/follows.rs`

Follows: a login follows a name, and the panel in the corner says how each of them is.
See docs/follows.md.

One table of edges, `follows (follower_id, followed_id)`, both row ids (docs/ids.md): a
renamed name keeps its followers, and the routes still speak names like everything else.
The follower is a login (an edge needs an id with a person behind it); the followed is
any valid name, claimed or free, and a name with no row gets a bare one so there is an
id to point at, the way a bio does. Counts are public, the list is the login's own.

`GET /api/search?q=` finds names to follow: every users row whose name starts with the
letters (under three of them) or holds them anywhere (from three), the exact one first,
then the ones that start with them. A trigram index on the name (0001-baseline.sql) serves
both shapes once the table outgrows a read of the whole of it.

`const FOLLOWS_PER_LOGIN`: Names one login may follow. More than anyone watches.

`const CHURN_PER_HOUR`: Follows and unfollows per login per hour: a loop on one button must not write a row a second.

`const SEARCH_LIMIT`: Search answers this many at most: the box is for finding one person, not listing everyone.
The box knows the number (`SEARCH_LIMIT` in api.ts): an answer short of it is every name
the letters find, and more letters are cut from it without asking.

`const SEARCH_ANYWHERE_FROM`: Letters fewer than this find names that start with them; from this many, names holding
them anywhere. A trigram is three letters, so the index serves both; and `a` alone naming
every row with an a in it was never an answer anyone wanted.

`const SEARCH_PER_MINUTE`: Searches per ip per minute. The box asks once a pause in the typing and keeps what it
heard for half a minute, so a person makes a few dozen; a script walking the names is not
the box.

`const PEOPLE_SCAN`: `/people`: this many rows looked at (accounts first, newest change first), `PEOPLE_LIMIT`
shown after they are sorted online first.

`pub`: Do `a` and `b` follow each other: friends, in the sidebar's word. What a direct message
(dms.rs) asks before a line is kept. One probe of each index.

`pub`: The follow facts of one name as a reader sees them: `stats`'s answer.

`pub`: How many follow `name`, does `me` (a login's row id, or nobody) follow it, and does it
follow `me`: what every profile read carries. One round trip.

`pub`: The presence word of every name in one go. Each name comes with the choice its
row holds, read by the caller's own query (the list already joins `users`; nothing reads
it twice). Then one pipelined `ZCOUNT` per name. The rule is
presence.rs's; this is the same answer `GET /api/users/:name` gives, n times for the
price of one round trip. The list of direct message threads (dms.rs) draws its faces with
the same call.

`pub`: A row's status column as the choice it names: `online` for a row older than the column (its
default), `status_of`'s rule. With the name, what `words` wants.

`fn rank`: Online first, then do not disturb, offline; inside a word, as the rows came.

`type FollowedRow`: name, verified, avatar, bio, followed_at, mutual (that name follows this login back: a friend), status, oauth_verified

`async fn follow`: `POST /api/users/:name/follow`: 204, also when already. A name held after a rename is
followed as the account that holds it. The followed name's row is made bare when it has
none, in the one transaction with the edge.

`async fn account_named`: The row a follow points at, found or made bare, inside the follow's transaction. A
rename can commit between the look and the insert, so a row just made under a name that is held by
then is rolled back and the look starts over with the new name.

`async fn follow_as`: The follow itself, for the login `me_id` named `me_name`: all of it but the churn limit,
which needs redis. On the pool alone so a test can run it. The followed row's id and the
name it has now when the edge is new; None when it was there already.

`async fn unfollow`: `POST /api/users/:name/unfollow`: 204, also when not following. The exact name
first, then the account a held name became: a bare row left under a held name can still be unfollowed.
Not held: the same name once more, for a rename onto it that finished while the first try waited.

`async fn tell_own_pages`: A `follows_changed` fact for the follower, after a follow that is new or an unfollow that
took something away, so their other open pages read the list again. It carries the number the page sent as
`x-page`, by which that page knows its own press and does not read twice. The person unfollowed is told nothing.

`async fn following`: `GET /api/following`: the login's, by how they are, then newest follow first.
`mutual` is the other edge: they follow this login too. Nothing stores "friends"; the join is the list.

`fn clean_query`: The letters a search may hold: the name rule's, lowercased. Anything else is dropped, so
`Alice!` finds `alice`, and `%` and `\` never reach the pattern (`search_pattern`).

`fn search_pattern`: The `LIKE` pattern for a cleaned query: the letters at the start of a name, or anywhere in
it from `SEARCH_ANYWHERE_FROM` letters. `_` is a letter in a name and a wildcard to `LIKE`,
so it is escaped; the trigram index reads both shapes (0001-baseline.sql). The query is ascii
(`clean_query`), so its bytes are its letters.

`type HitRow`: name, verified, avatar, bio, following, status, oauth_verified

`async fn search`: `GET /api/search?q=ali`: names holding the letters (starting with them, under three), the
exact name first, then the ones that start with them, accounts before free names, 20 at
most. `following` is for the login. 429 past `SEARCH_PER_MINUTE` from one ip.

`async fn people`: `GET /api/people`: everyone with a row, as the `/people` page. Online first, then do
not disturb, then offline; inside a word, accounts before free names, the newest change
first. 100 at most. `following` is for the login.

## `api/src/history.rs`

Durable chat lines, on unless `CHAT_PERSIST` says no. The saving itself is in saved_lines.rs.

Redis stays the live tail: the last 500, the join history, the fan-out. Postgres
(`chat_lines`, created by the api process with the other tables) is the record you
scroll into and search. A line is written to redis first and inserted here after,
so a slow database never holds up the room.

Reads take one side or the other. Anything still inside the redis window comes from
redis. A request older than the oldest id redis still has comes from postgres, strictly
older than the id the client sent, so a line kept in both is not returned twice.

`GET /chat/<server>/<channel>/before?id=`  older lines, oldest first. redis, then postgres.
`GET /chat/<server>/<channel>/after?id=`   the 50 lines right after one, oldest first: redis and postgres
from that id on, joined by id, so a line is there once wherever it is kept.
`GET /chat/<server>/<channel>/search?q=`   matching lines, newest first. off: `search is off`.
                                the box takes filters among the words (`parse_search`): `from:<name>`,
                                `has:image`, `has:link`, `has:video`, `before:<day>`, `after:<day>`,
                                `channel:<name>`.
`GET /chat/<server>/<channel>/around/<id>` a window around one line. redis when the id is still in
the stream, otherwise postgres. the panel scrolls to that id.

The room is `server/channel`. The search is the server's: every text channel the caller sees
at once (groups.rs `visible_text_channels`), each hit saying which channel it is in, unless
`channel:<name>` among the words names one.

`const PAGE`: How many older lines one scroll asks for. The panel treats a short page as the end.

`const WINDOW`: Lines on each side of the one a search hit opens on.

`pub`: A search's box, in unicode scalars: filters and words together.

`pub`: A link, for `has:link`, as the panel draws one (LinkedText.tsx): `http(s)://` or `www.` at the
start of a word. The rooms keep it as a column (`has_link`, 0001-baseline.sql, this same regex);
a direct message thread, too small for a column of its own, reads it over the text (dms.rs).

`pub`: A link to a video, for `has:video`: a postgres regex (case-insensitive) over the text of the
lines that have a link (`has_link`, 0001-baseline.sql). The host or the file type has to sit
inside a link of that same shape, so a video-looking word beside an unrelated link
(`a.mov … https://example.com`) is not one. A file link may end a sentence: the punctuation
the panel leaves out of a link (`LinkedText.tsx`) is allowed before a space or the end, so
`clip.mp4.` and `(…/clip.mp4)` are videos and `x.movie` and `clip.mp4.example.com/a` are not.
This is the pasted kind: the hosts people paste, and the file types a browser plays. A video
uploaded to the chat (`video` on the row) matches `has:video` too, apart from this. Not the
schema's: a host is added here. The same providers the panel draws a player for
(`ChatEmbeds.tsx`: youtube, vimeo, a twitch channel, vod or clip, streamable,
tiktok, a file), and dailymotion, kick's clips and `.m3u8`, which it draws none for.

`const LINE_COLUMNS`: A line's columns, with its speaker's picture as it is now (`LineRow`), and its room last (a
server's search spans channels, and says which one a hit is in). The row keeps no picture:
a read joins `users` for it, by account for a verified line (so a rename keeps it for
the hold's length; after it, the letter: the name the page fetches by leads elsewhere). A
line that is not verified joins nothing. A line out of redis gets the same from `chat::with_faces`, so the
two sides of the window agree.

`async fn viewer`: Who is reading: the login the cookie names (or nobody), and whether they are a site admin,
who sees every channel.

`async fn seen_room`: The room key of a server's channel, once it is there and this viewer sees it (groups.rs
`may_see_text`: a voice channel, or one kept to roles they do not hold, reads `no such
channel`, like one that is not there). `server` and `channel` as the url has them; the
clean server name comes back with the room.

`async fn room_of_channel`: The room key of a server's channel for the login the cookie names (`seen_room`).
With the viewer's account, for the lines' reactions (`reactions::Reaction::me`).

`async fn search_channel`: A server's search, from the channel on screen: every channel this viewer sees, or the one
`channel:<name>` names (`no such channel` for one they do not see, like one that is not
there). The channel in the path must be one they see, as for every read of it.

`pub`: On unless `CHAT_PERSIST` is 0, false, off or no. Unset and empty are on.
The chat process reads it at its start, the api process when it fills a group's first lines.

`pub`: One accepted line, after its XADD. A conflict (the same id twice) is fine.
`key` is the channel's key (set_aside.rs `key_sql`), not its name. The caller tries again (`saved_lines::save_with_tries`) and does not tell the sender: the line is already in the room.
The account id is dropped when the account is gone.

`pub`: The box as a search: trimmed, at most `SEARCH_CHARS`, its filters taken out from among the
words (`parse_search`), and asking for something. 400 `too long`, `say what to look for`,
or a filter's own words when its value will not read. A room's box and a direct message
thread's (dms.rs) are read the same way.

`async fn search_rooms`: The lines of `rooms` that match, newest first, 50 at most. `server`: the rooms are its
channels, and each hit says which (`Hit::channel`).

`struct Hit`: A search hit: the line, and the channel it is in, so the page can open it there.

`fn hit_of`: The row as a hit, with its room's channel (the room is `server/channel`).

`pub`: What the one box asked for: the words looked for, and the filters taken out from among them.

`pub`: The box's text apart: a `key:value` word with a key this knows is a filter; the rest are the
words, kept in their order. Inside a quoted phrase nothing is a filter, so `"from: the top"`
is still a phrase; the phrase ends at its closing `"` even mid-word (`world",`), as
`websearch_to_tsquery` reads it. A known key with nothing after the colon, or a value it
cannot read, is a 400 that says what the key wants.

`pub`: A value the search binds after the room ($1), in the order `search_sql` named them. A thread's
search (dms.rs) binds the same three kinds after its pair.

`fn placeholder`: The next placeholder: the room is $1, so a bind pushed here is $(its count + 1).

`const ROOMS`: The rooms asked for ($1, their names now) with the keys their lines are under (set_aside.rs `key_sql`). A
name no channel has gives no lines.

`fn lines_sql`: The newest lines of those rooms: up to the limit from each channel, in the order of its index, and then the
newest of them, so no channel is read whole.

`fn search_sql`: The query for a search: the rooms (one, or a server's channels, as a text array), then one
clause per thing asked, each bound in the order returned, and the limit last. `simple`: the
words as written, not stems; websearch so a quoted phrase stays a phrase. `has:image` and
`has:link` are the partial indexes of 0001-baseline.sql; `has:video` is a regex over the linked
lines; the dates are the room index; `from:` is the index of 0014-chat-lines-speaker-index.sql, and the account's own.

`async fn older`: Lines strictly older than `id`, oldest first, one page.
A full page from redis is still inside the window, and postgres is not asked.
A short page is the end of redis: the rest, older than the oldest redis line
returned (or older than `id` when redis had none), comes from postgres.

`async fn redis_older`: Newest first, strictly older than `id`, at most `limit`. Empty when redis has none
(the id is already past the window, or the room's stream does not have it).

`fill_pages`: Fills every page that has fewer lines than asked with the saved lines older than its first one,
in one query. On a preview the saved lines are merged in between its own.

`pub`: One line of `room` by its id: from redis while the stream has it, else from `chat_lines`
(asked whatever this process's `CHAT_PERSIST`: the chat process is the one that writes it).
None when neither has it (never said here, or trimmed with nothing kept). Not faced: the
caller keeps it as said (a channel's pins, pins.rs). 400 `bad id` for a junk id.

`pub`: One account's verified lines in any of `rooms`, newest first, `limit` at most, from the kept
rows: strictly before `before` (`(ms, seq, room)`, the order they come in) when given. → each
with its room. A group's member log (group_mod.rs `member_messages`) adds what redis has.

`type LineRow`: `LINE_COLUMNS`, in order: `image` is the picture ids on the line (one, or several joined by
commas), then the speaker's face the join found, the room, and the oauth mark of the row the
join found (false when it found none: `u.id` and `r.id` are null, and so is no EXISTS), and
what the line answers (`chat::Reply` as json, null for nothing), and its video (`<video>,<poster>`,
`chat::Video`, null for none).

`async fn json_lines`: Lines of `room` as the reads answer them, with their reactions as they are now, `viewer`'s own marked.

`pub`: A redis stream id, `milliseconds-sequence`. Anything else is a 400, so a junk
id cannot become (0, 0) and read the whole table.

## `api/src/notify.rs`

Notifications: a login's inbox of the last 30 things that happened to them. See
docs/notifications.md.

The kinds, among them: `follow`: someone followed them (one row per follower among the rows kept: a follow, unfollow,
follow loop is one line). `dm`: a friend wrote (the newest line from them is the one
unread row; reading the thread reads it). `chat`: someone wrote in a channel of a group
they are in (the newest line in the channel is the one unread row for it; opening the
channel reads it; a channel can be muted, `channel_mutes`, and then writes none). Which
kinds are kept is the login's own, `users.notify`, a json document of the kinds
turned off; a kind not in it is on.

One table of rows, `notifications (user_id, kind, actor_id, ...)`, both ids (docs/ids.md),
so a rename keeps the inbox and the actor shows under the name they have now. The api is
the writer of the other kinds and the chat process (chat.rs, the same binary) of `chat`: a
row, then a `notify` fact on the `events` stream naming every login it reached and their
row ids, and the gateway (events.rs) pushes the same row to each one's own sockets, the way
a direct message reaches every device of its reader. Reading is http. Every write clips
the login's rows to KEEP, read ones first: an inbox is a short memory, not a log.

`pub`: Rows kept per login. With every write the read ones past it go, oldest first, then the oldest unread.

`const TEXT_CHARS`: A direct message's, or a channel line's, words in its row: one line of the list, not the whole message.

`pub`: What can happen to a login: the `kind` column, the settings' keys, the frame's `kind`.

`pub`: Which kinds a login keeps, as the row's `notify` document reads: every kind on unless the
document says `false` for it. The settings tab's switches, and the json of the api.

`struct Actor`: Who did it, as the row is drawn: the name now, the ✓, the picture.

`struct Made`: What one write made: a row per login reached, and when. The fact carries all of it.

`async fn clip`: Every login's rows past KEEP go: read ones first, then the oldest unread (docs/notifications.md).
One statement for any number of logins. A row
another write holds is skipped, and goes with the next write. A trim that fails is only logged: the
notification is stored by then, and is still told live.

`async fn tell`: The fact, once per write: the gateway pushes a frame per login named in `to`. The redis
handle, not the api's state: the chat process writes a kind of its own (`channel_line`).

`pub`: `follower` followed the login `followed` (follows.rs, once the edge is new): one row, if they
are a login who keeps `follow` and have none from this follower among the rows kept. A row that is there
already shows again when it was left out, and `notify_back` says so. A `follows_changed`
fact goes out first, row or no row, so the followed login's open pages read the friends list again.

`async fn unfollowed`: `me` unfollowed `them` (follows.rs, after the commit): the `follow` row of either about the other
that is over now (`ask_over_sql`: neither follows the other or the row is marked over, no request on a post waits without a row of its own) leaves their open pages with a
`notify_removed` fact. Nothing is locked, so an unfollow never waits for a rename; a follow looks once more after its own row instead. The row stays in the table, so a second ask finds it and does not ring.

`async fn follow_marks`: The `follow` rows between `followed` and those who just followed them, in the transaction that makes the
follows (follows.rs `add_follow`, auth.rs `take_free_row`). A row about a new follower is true again and loses its mark. A row about
`followed`, who does not follow the new follower, is marked over (`line_id` `over`): that request was taken back, and the new follow must not
show it again. The rows are locked first, so of two who add each other at once the second sees the first. Older code passes the mark by.

`async fn friend_accepted`: A friend request was accepted (boards.rs `anon_accept`, after the commit): the
`follows_changed` fact once to each of the two, whichever follows were new, then a row for each new follow.

`async fn friend_asked`: A friend request came: its row and the `notify` fact, or, when it gets no row, an `asks_changed` fact.

`async fn friend_ask_done`: A friend request ended: its row goes with a `notify_removed` fact, and the person it was sent to
(`asked`) gets an `asks_changed` fact, row or no row. The asker gets neither. `None` when the request goes on and is rung again.

`pub`: `from` wrote `text` to `to` (dms.rs, once the line is kept): the newest line from a friend
is the one unread row from them, so a conversation is one line of the list that says what
they said last, not thirty. An unread row from them goes as the new one comes, including
when two messages land at once; a read one stays, it is history.

`async fn messaged_line`, `async fn messaged_sealed`: The same for a line with an id: the row keeps it, and none is saved for a line that is
gone by then.

`async fn drop_dms`: The rows about these lines of `from` to `to` go, read or not, inside the transaction that deletes the lines
(called while they are locked and still there). A row without a line id goes when only these lines fit its words and time.
When the unread row goes, `older_dm` writes the one of the newest older line that is still unread, from `since_line` on.

`async fn drop_line`, `async fn drop_sealed_line`: The `chat` and `mention` rows about a channel line go inside the transaction that
deletes the line, after `fall_back` had its try. `deletes_take_turns` comes first, before anything else
in that transaction is locked: set_aside.rs `hold_to` and `begin_to_delete` ask it.

`async fn deletes_take_turns`: One try at the channel's lock that only deletes take. False when another delete has it: roll back and try again.

`async fn fall_back`: Every unread `chat` row about the line becomes the one of the newest line its member has not read, in place and
in one statement. It runs in a savepoint with its own time limit; when it fails the rows are dropped.

`fn hears_chat_sql`: Whose inbox a line of the channel reaches. The writer and `fall_back` share it.

`async fn tell_dropped`: After the commit: one `notify_removed` fact, with the rows that fell back in `back`.

`async fn hold_inbox`: The account row of the person written to, first of all locks, for the writer and the delete alike.

`async fn tell_dropped_dms`: After the commit: what a read at the same moment covered goes, then `notify_removed` for the
rows that went and `notify_back` for the one that came back.

`async fn dm_row`, `async fn mention_rows`: Hold the account rows of the people written to (`FOR NO KEY UPDATE`,
by id), so two writes to one inbox take turns. Not `FOR UPDATE`: a row of `notifications` points at both
accounts, so two people writing to each other would each wait for the other, and a ban would wait too.
`mention_rows` holds the channel first (`FOR KEY SHARE`, by uid): nothing is written for a channel that is gone, and
the row carries the name the channel has now.

`async fn drop_rooms`: The `chat` and `mention` rows of these rooms go, locked by id: a deleted channel's, every channel's of a
deleted group, and what an older channel left under a name that is taken again. Gives back the ids by login, for `tell_gone` after the commit.

`async fn rename_room`: The rows follow a renamed channel; what the new name still had goes first. Both rooms' rows are
locked together by id.

`async fn tell_gone`: One `notify_removed` fact for all of them, so every open page drops its own.

`async fn dm_seen`: `reader` read their thread with `peer` (dms.rs `mark_read`): with no line of theirs past the mark,
what `peer` wrote is not news any more. It is asked also when the mark did not move, since the notice may have been saved
after the mark passed their line; true when there was one. The `dm_read` fact that follows tells the reader's other devices.

`async fn dm_seen_to`: The mark can pass a line while its notice is still being saved. `dm_row` asks this right after its
commit, so such a notice is read at once and told to nobody, whichever came first. The sender (dms.rs) then says `dm_read`
once more behind the `dm` fact, so a device that heard the read before the line does not keep it as new. That fact names the
stored mark, capped at the newest line from the writer (`read_so_far`), never the line just saved: with two sends at once
the mark can be past it already. A wish to chat privately has no line and is always told.

`async fn dm_row`: One unread notice a writer, for their newest line. When two sends overlap, the older line's notice can
come last: it then leaves the unread notice of the newer line alone and adds none. A line that is read already takes no
notice away, and its own row is saved as read.

`pub`: The chat's room key for a channel, the one on the row and in the fact (chat.rs `room_key`
without the prefix): `<server>/<channel>`.

`pub`: `actor` said `text` in `channel` of `server` (chat.rs `accept`, once redis has the line, on
a task of its own so the socket does not wait): a row for every member of the server but the
speaker who keeps `chat` and has not muted that channel. The newest line in a channel is the
one unread row for it, the dm rule per room rather than per writer: a busy channel is one
line of the list that says who spoke last and what they said, not thirty; the unread row for
the room goes as the new one comes, a read one stays. A channel kept to roles (groups.rs
`sees_sql`) is news only to the members who see it; `admins` are the site admins, who see
every channel. Never fails the line: it is in the room already; a miss is logged. The chat
process has no `AppState`, so this takes the handles.

`pub`: `reader` has `channel` (`<server>/<channel>`) on screen (`PUT /api/groups/:group/channels/:channel/read`):
what was said there is not news any more, up to the row `upto` when the page names one. True when a row was still unread; the `chat_read`
fact the caller publishes then tells the reader's other devices.

`type ItemRow`: id, kind, actor name, actor verified, actor avatar, at (ms), read, text, actor id, channel, sealed

`async fn list`: `GET /api/notifications`: `{ settings, items, asks_wait }`. The login's rows, newest first, KEEP
at most and unread ones before read ones, each with who did it as they are now (`name`, and `actor`, the id), whether it has
been read, and a `chat` row's `channel` and its group's `badge` (null once the group is gone); and which kinds are kept. 401 for nobody.

`async fn read`: `PUT /api/notifications/read` with `{ id }`: the login has seen everything the list shows up to that row,
on this device. 204. A `notify_read` fact tells the login's other devices, when anything
was still unread.

`async fn remove`: One of `user`'s rows goes. True when there was one: another login's row is never touched,
however its id is asked for.

`async fn dismiss`: `DELETE /api/notifications/:id`: the login dismissed a row by hand (the × on it). 204, and a
`notify_removed` fact tells the login's other devices to drop it too. 404 for a row that is
not theirs or is gone already (the same answer: whose a row is never leaks). 401 for nobody.

`struct SettingsBody`: The body of a settings save: a kind left out stays on.

`async fn settings`: `PUT /api/notifications/settings` with `{ follow, dm, chat, mention }`: which kinds the login
keeps from now on, replaced whole. 200 with the settings as kept. What is already in the
inbox stays. 401 for nobody.

## `api/src/pins.rs`

A group channel's pinned lines (docs/groups.md "pins"). Group channels only: a dm has none. A pin is (channel, line, who pinned it, when), at most `MAX_PINS` a
channel, and keeps the line as it was said (`channel_pins.line`), so a pin outlives the
room's stream trimming the line. The channels power pins and unpins (an owner and a site
admin always may: `group_mod::allows`); whoever sees the channel reads its pins. Each change is
a `pin` or `unpin` fact on the group's topic, with the channel and the line's id alone, to
whoever sees the channel (`groups::tell_channel`).

`pub`: How many lines one channel keeps pinned. One more is a 400 until one is unpinned.

`async fn seen`: The server, the channel and its room key, once the channel is there and this viewer sees it
(`groups::may_see_text`): a voice channel, or one kept to roles they do not hold, reads
`no such channel`.

`pub`: The ids pinned in each of `channels` of `server`, newest pin first: the room's answer
carries them (`pins`), so the header's count and the lines' marks need no request.

`type PinRow`: line, speaker_id, pinned_by (their name now), pinned_at (unix ms)

`async fn sealed_of`: The pinned lines that are sealed, read by id. `pin` asks again when it is cut, the list shows the rest.

`async fn pins_json`: The lines as kept, faced as they are now (`with_faces`), each with who pinned it and when.

`async fn list`: `GET /api/groups/:group/channels/:channel/pins`: the channel's pinned lines, newest pin
first, each a chat line as the messages have it plus `pinned_by` (a name, null for an
account since gone) and `pinned_at` (unix ms): `{ pins: [...] }`. Whoever sees the channel,
logged in or not; 404 `no such channel` for one they do not (or that is not there).

`async fn pin`: `POST /api/groups/:group/channels/:channel/pins/:message`: pin the line with that id. The
channels power (an owner, a site admin). → the pin, as the list has it; the same when it was
pinned already. 401 nobody, 404 `no such channel` (or one this login does not see), 403
without the power, 400 `bad id`, 404 `no such line` (not this channel's, or long gone),
400 at `MAX_PINS`. A `pin` fact (`channel`, `id`) to every open room that sees the channel.
The channel's row is locked `FOR UPDATE`, not the weaker lock of the inbox rows (`notifications.md`): a delete of the
line has to wait for the pin, or the pin outlives its line. The line is read after that lock, in the same transaction, so a
pin that waited for a delete finds no line and answers 404 `no such line`. A sealed line's delete (shield_groups.rs
`unsay`) holds the channel the same way, and takes the line and its pins in one transaction.

`async fn unpin`: `DELETE /api/groups/:group/channels/:channel/pins/:message`: unpin it. 204, also when it was
not pinned. The channels power; 401, 403, 404 and 400 `bad id` as for a pin. An `unpin`
fact (`channel`, `id`) when one went.

## `api/src/presence.rs`

Presence: the word next to a name (`offline`, `online`, `dnd`), the choice
behind it (`users.status`: `online`, `dnd`, `invisible`), and the redis stream every
fact about a name goes through (`events`). See docs/status.md.

The word is derived, never stored: a socket for the name is open on the gateway
(`seen:<name>`, a sorted set of socket ids scored by the time they were last refreshed)
and the choice says which word; else offline.
The gateway (events.rs) derives it the same way when it pushes; this file is the one place
the rule lives, so the two cannot drift.

`pub`: The stream every fact goes through: `status`, `renamed` and the rest from the api, `seen` from the
gateway. One structure that is both the history and the live tail, with ids, so a gateway
that restarts resumes from where it was (docs/chat.md makes the same argument for the rooms).

`pub`: Entries kept. Mirrors the pages' ring; `redis-cli XRANGE events - +` is the server-side inspector.

`pub`: A socket's member in `seen:<name>` counts while its score is this fresh. The gateway refreshes
every 30s, so a member nobody refreshes (a gateway that died without its drain) lapses on its own.

`pub`: The set itself goes when nothing writes it for this long.

`pub`: The word next to a name. Read, never chosen.

`pub`: The one you pick. A column and a json field; it reaches nobody else: watchers only ever get the derived word.

`pub`: Unix milliseconds: the scores in `seen:<name>`.

`pub`: The rule, in one place: a socket open and the choice decides; nothing, offline.

`pub`: Is a socket for the name open on some gateway: a member of `seen:<name>` scored within the
window. `ZCOUNT` with the floor, not `ZCARD`: a stale member is not here even before the
gateway's next lazy trim removes it.

`pub`: The choice. `online` for a name with no row, and for a row older than the column (its default).

`pub`: The word, with the caller's redis and database (`presence_with`).

`pub`: The word, from the api's state (`presence`).

`pub`: One fact onto the stream. It never fails the request it rides on: a stream that cannot be
written is logged, and the gateway's 30s recheck heals what a watcher missed.

`pub`: The choice changed.

`pub`: An account changed its name (docs/ids.md). The gateway re-keys its sockets of the old
name and tells them, and the old name's watchers, where it went.

`pub`: A direct message (docs/dms.md), its row written. `name` is who it is to, the gateway's
key; it goes to the sockets of both names, so the writer's other devices see it too.
`from_id` is the writer's account, so the open thread still matches after a rename.
The text rides in the fact: the stream is the one road to every gateway, and a thousand
entries deep it is gone. So do the pictures' ids (`images`, joined by commas, left out when
there are none): the bytes stay in the bucket, the page fetches them by id.
`reply` is the quote of the line it answers (dms.rs `quote_json`), json in the fact. `video` is
the line's video and its poster (`<video>,<poster>`, left out for none).

`pub`: A login's emoji on a direct message, or off it (docs/dms.md "reactions"), its row written. `name`
is the other side, the gateway's key; it goes to the sockets of both names, as the line did.

`pub`: A login read a thread up to a line, on one device: its other devices drop their count.
`peer_id` is the account they read, so a rename still matches the inbox row.

`pub`: A notification (docs/notifications.md), its rows written: `name` is who did it (the
actor, with the ✓ and the picture the row is drawn with), `actor` that account's id,
`to` a json object of login name → that login's row id. One fact for a line in a channel
with a hundred members; the gateway pushes one
frame per name in `to`, to that name's own sockets. The words of a direct message or a
channel line ride in it like a `dm`'s do; `channel` is a `chat` row's `<server>/<channel>`.

`pub`: A login saw its notifications up to a row, on one device: its other devices drop their count.

`pub`: A login dismissed one of its notifications by hand, on one device: its other devices drop the row.

`pub`: A login had a channel on screen, on one device (`channel` is `<server>/<channel>`): the `chat`
rows for it are read, and its other devices drop their count, the way a `dm_read` does.

`pub`: A group changed (docs/groups.md): `name` is the group, `what` says how (`joined`, `left`,
`channel`, `role`, `about`, `deleted`, …) and `data` is the change as json, carried whole so
the gateway forwards it without knowing its shape. To the sockets watching `group:<name>`:
a room on screen follows every change without asking the api again.

`async fn put_presence`: `PUT /api/users/:name/presence` with `{ status }`: the choice, for the name's own
login (`may_act_as`). The api
is the one writer of the column; the gateway reads it and tells every socket of the name.

## `api/src/reactions.rs`

Reactions: an emoji from a short list on a line, discord's (docs/chat.md "reactions", docs/dms.md),
or a group's custom emote (emotes.rs) by its id, for a reactor in that group.

The same everywhere a line is drawn: a group's channel (chat.rs, a `react`
frame on the room's socket) and a direct message thread (dms.rs, `PUT /api/dm/:name/react`).
One row is one login's one emoji on one line (`chat_reactions`, `dm_reactions`): the key is
the "once per emoji per person" rule, so a second `on` is no change. A line holds
`MAX_KINDS` different emoji at most; a new one past that is `too many reactions`, and one
already there may still be added to. Only a login reacts: the row is an account, read back
under the name it has now, so a rename keeps every reaction.

The reactions are never kept with a line: every read of lines asks for them (`with_reactions`
for a room's, the join in dms.rs `LINE_SELECT` for a thread's), and a change goes out as a
frame of its own (`react`, `dm_react`) that the pages apply to the line they hold.

`pub`: The emoji a line may wear: a curated grid, no free text, so a reaction is never a way to say
what the box would refuse. The pages draw the same list in this order (frontend
`shared-components/reaction-list.ts`), the first six as the picker's quick row.

`pub`: Different emoji on one line, at most.

`pub`: The names a reaction carries, the first to react first: the chip's tooltip lists them, and says
how many more past these.

`pub`: The words for an emoji not on the list.

`pub`: The words for a new emoji on a line that has `MAX_KINDS` already.

`pub`: The words for a socket with no login behind it.

`pub`: One emoji on a line: how many reacted with it and the first of them by name (`NAMES_SHOWN`),
in the order they reacted. A line's reactions are in the order each emoji first came.

`pub`: The words for a custom emote the reactor is not in the group of.

`pub`: A custom emote's id, when the reaction is one: the id as the api writes it (lowercase, with its
dashes), so one emote is one reaction however it was typed.

`pub`: A reaction as it is kept: one off the list as it is, an emote by its id written the api's
way. None for anything else (`NOT_A_REACTION`). The shape alone: whether the reactor may use
the emote is `may_put`'s.

`pub`: Whether `user` may put `emoji` (already `shaped`) on a line: anyone may, one off the list; a
custom emote only a member of its group (emotes.rs `usable`). Taking one off asks nothing: an
emote's group left, or the emote deleted, a reaction still comes off.

`pub`: An emote deleted (emotes.rs `remove`): its reactions go with it, everywhere.

`pub`: What a reaction asked for came to.

`const LOCK_CLASS`: The class of the advisory locks a line's new reactions take (`lock_line`): a number of its own,
apart from the schema's lock.

`async fn lock_line`: Holds the line until the transaction ends, so two new emoji at once read the cap one after the
other and the line never passes `MAX_KINDS`. `line` is a key of its own per line: the room and
the id, or the thread's line id. A chat line's insert and its delete take turns on it too (chat.rs `remember`, `remove_line`).

`pub`: One login's `emoji` on a room's line on or off. The line is the caller's to have found in the
room. The cap is read in the insert itself, under the line's lock (`lock_line`).

`pub`: `set_line` for a direct message: the line is the caller's to have found in the thread. The same
lock, keyed `dm <id>`, which no room's `<room> <id>` is (a room's name has no space).

`type ReactionRow`: room, line id, emoji, how many, the first names, whether the viewer is one

`pub`: The reactions on room lines, each line with its room (a server's search spans channels): one
query for the batch. Like the faces (chat.rs `with_faces`), a database that does not answer,
or not in 2 s, leaves the lines without: they still go out, a little behind. `viewer` is who
the lines go to (`Reaction::me`); none for nobody.
