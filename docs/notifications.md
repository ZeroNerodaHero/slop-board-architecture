# notifications

built. a login's inbox: the last 30 things that happened to them. someone followed them, a friend wrote, someone wrote in a channel of a group they are in, someone mentioned them, a note about their private messages (`shield`). the bell at the right end of every page's title row (where the gear once sat) wears how many are new and opens the list under it; opening it reads everything on it, here and on every other device of the login. which kinds are kept is the account's, four switches (follow, dm, chat, mention) on a `notifications` tab of the user modal (the gear in the list's header is the way there), saved through the api so the phone agrees; and a channel too noisy for the bell is muted one at a time, on the room page. the api keeps a row per thing (the chat process writes the channel kind, from the same binary) and clips each login to the last 30 on every write. nobody (a guest) has none: an inbox needs an id with a person behind it, `follows.md`'s rule for the follower.

```mermaid
sequenceDiagram
  autonumber
  participant A as alice
  participant API as api
  participant D as postgres
  participant R as redis · events
  participant G as gateway · /rt
  participant B as billy's tabs and phone

  A->>API: POST /api/users/billy/follow
  API->>D: INSERT a notification for billy if he keeps `follow` (not twice for one follower) · clip to 30
  API->>R: XADD events type notify name alice kind follow to {"billy": 41} at …
  R-->>G: the tail · notify
  G-->>B: {"type":"notification","id":41,"kind":"follow","name":"alice",…}  (billy's own sockets)
  B->>B: the bell says 1
  B->>API: PUT /api/notifications/read { id: 41 }  (the list was opened)
  API->>R: XADD events type notify_read name billy id 41
  R-->>G: notify_read
  G-->>B: {"type":"notify_read","name":"billy","id":41} to billy's other devices: their bell drops too
```

## why this shape

**a table, after all.** `follows.md` said no to an inbox: a toast is a frame that was on screen or was not, and the moment there is a list of missed ones there is read state, a cap, a sweep and a page. all true, and all of it is what was asked for: a list you can open later, on another device, that says what you missed. so the read state is a column, the cap is 30, the sweep is one statement on every write, and there is no page: 30 rows is the whole list. the plan's toast is not built; the number on the bell is the sign, the way the sidebar's number is for a chat.

**http writes, the socket tells.** `status.md`'s rule, `follows.md`'s, `dms.md`'s. the api is the one writer of the table: a row, then a `notify` fact on the `events` stream, and the gateway pushes the same row to every socket that *is* the login (`Gateway::tell`, the own-name index a `dm` uses), never to watchers. a stream that is gone from redis loses nothing: the rows are in postgres, and the list is asked again whenever the socket comes back.

**one fact, many names.** a channel line in a group of a hundred members is one row each and *one* fact, `to` a json object of login name → that login's row id, not a hundred entries on a stream capped at a thousand. the gateway walks the object and tells each name's sockets its own id. a follow and a dm name one login; the shape is the same.

**ids, not names.** `user_id` and `actor_id` are the row ids of `ids.md`, so a rename keeps the inbox and the actor shows under the name they have now (one join at read time). the frames and the routes speak names like everything else.

**settings on the row, as what is off.** `users.notify` is a json document of the kinds turned off (`{"follow": false}`); a kind not in it is on, so a row never written reads as all on and a new kind is on for everyone the day it exists (`chat` was, for every account from before it). the fan-out reads it in the same statement that finds who gets the row (`COALESCE((u.notify->>'chat')::boolean, true)`), and a kind switched off keeps nothing of that kind from then on; what is in the inbox already stays.

**one row a thing, not one a frame.** `follow` dedupes on the follower among the rows kept: a follow, unfollow, follow loop is one line. `dm` keeps the newest line from a friend as the one unread row from them, deleting the unread one before it: a conversation is one line of the list that says what they said last, not thirty, and a read one stays as history. reading the thread (`PUT /api/dm/:name/read`, and a line of your own sent with the thread on screen, `viewing` in `dms.md`) reads the dm rows from that friend: the `dm_read` fact already reaches the reader's devices, and the pages apply the same rule to their list. `chat` is the dm rule per room rather than per writer: the newest line in a channel is the one unread row for that channel, whoever said it, so a busy #general is one line of the list that says who spoke last and what they said. having the channel on screen reads it (`PUT /api/groups/:group/channels/:channel/read`, which the room page sends as it shows a channel and as lines land in the one shown; a `chat_read` fact tells the other devices).

**a channel is muted, not a group.** `channel_mutes (user_id, server, channel)`: a row says this login hears nothing from that channel, and the fan-out skips it in the same statement that finds the members (`NOT EXISTS (… channel_mutes …)`). per channel because that is where the noise is: a #clips that never stops can be put away while #general still reaches the bell; muting every channel of a group is muting each, and switching `chat` off is every group at once. the mute is not a membership: it outlives a leave (joining again finds the channel as it was left) and goes with the channel (the foreign key cascades), and with the group through it. what is in the inbox when a channel is muted stays, the kind switch's rule. a channel kept to roles (`groups.md`, `channel_roles`) is news only to the members who see it, the holders of those roles, the owners, the channels power and a site admin, in the same statement (`groups::sees_sql`).

**a deleted channel takes its rows with it.** `delete_channel` deletes the `chat` and `mention` rows of the channel, read or not, in the transaction that deletes the channel, and one `notify_removed` fact names every login that had some with their ids, so an open page drops them too. a new channel, or one renamed onto the name, first drops what an older one left under it (`notify::drop_rooms`). a deleted group does the same for all its channels at once (`delete_in`), also when the last one out leaves: the group's row, its channels by uid, then the rows by id. the order of the locks is the channel, then the accounts, then the rows by id: a mention holds its channel `FOR KEY SHARE` by uid before the accounts, so it lands before the delete and goes with it, or finds the channel gone and writes nothing; after a rename it carries the new name. reading the inbox or a channel locks its rows by id too, so none of them can wait for each other in a circle.

**the chat process writes it.** a line in a channel is accepted by `api chat` (`chat.md`), not the api, so that is where the row is written: `notify::channel_line`, on a task of its own once redis has the line, bounded at 5s like the history insert, so a slow database costs the members a row and never the room its line. the writer locks the channel's row (`SELECT … FOR NO KEY UPDATE`) before replacing the unread rows, so two lines at once in one channel are still one unread row an inbox, the way the dm writer locks the recipient, and a rename or a delete of the channel waits for it. a line, a reaction or a deleted line does not: they hold the same row `FOR KEY SHARE` (`chat.md`), which `FOR UPDATE` would keep waiting. one lock a line, however many members. in a process one writer a channel and two in all are at work at once; the rest wait without a database connection, in the same 5s, and postgres stops a statement that runs past them. the speaker gets no row: a line of yours is not news to you.

## the table

```sql
CREATE TABLE notifications (
    id bigserial PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- whose inbox
    kind text NOT NULL,                                                  -- follow | dm | chat | mention | shield
    actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- who did it
    text text NOT NULL DEFAULT '',                                       -- dm, chat: the line, 140 chars at most
    at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,                                                 -- when the login saw it
    channel text                                                         -- chat: <server>/<channel>, the dedupe and where it leads
);
CREATE INDEX notifications_user_idx ON notifications (user_id, id DESC);

ALTER TABLE users ADD COLUMN notify jsonb NOT NULL DEFAULT '{}'::jsonb;

-- a login's muted channels. no row for their lines
CREATE TABLE channel_mutes (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    server text NOT NULL,
    channel text NOT NULL,
    muted_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, server, channel),
    FOREIGN KEY (server, channel) REFERENCES channels(server, name) ON DELETE CASCADE
);
```

`api/migrations/0001-baseline.sql`, applied by the api at boot to an empty database. the one index is the list (`user_id`, newest first) and the clip; the chat writer's delete of the unread row for a channel walks the same index, thirty rows at most a login. the clip, after every write, for every login the write reached:

```sql
DELETE FROM notifications WHERE id IN (
  SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY id DESC) AS n
                  FROM notifications WHERE user_id = ANY($1)) ranked
  WHERE n > 30
)
```

## api

| | route | does |
|---|---|---|
| GET | `/api/notifications` | `{ settings: { follow, dm, chat, mention }, items: [{ id, kind, name, verified, avatar, at, read, text, actor, channel, badge }] }`: the login's rows, newest first, the last 30, without the ones for a channel the login does not see (or that is gone; `item_rows`), each with who did it as they are now (`name`, the ✓, the picture), `at` in unix ms, `read`, a dm's or a channel line's `text`, a channel line's `channel` (`<server>/<channel>`, null on the rest) and its group's `badge` (`{ name, badge, color, icon, … }` as a chat line wears it, one query for the list; null on the rest; the pushed frame has none, the bell finds it among the sidebar's servers); and which kinds are kept. 401 nobody |
| PUT | `/api/notifications/read` | `{ id }` → 204: the login has seen everything up to that row. a `notify_read` fact reaches the login's other sockets when anything was still unread |
| DELETE | `/api/notifications/:id` | 204: the row is gone, dismissed by hand (the × on it). only the login's own: `WHERE id = $1 AND user_id = <login>`, so another login's id is 404 like a row that is gone already, and whose a row is never leaks. a `notify_removed` fact reaches the login's other sockets. a write, counted by the shared per-caller limit (`ratelimit.rs` `WRITE`). 401 nobody |
| PUT | `/api/notifications/settings` | `{ follow, dm, chat, mention }` → 200 the same, as kept: which kinds go in from now on, replaced whole; a key left out is on. 400 for anything that is not a boolean. 401 nobody |
| PUT | `/api/groups/:group/channels/:channel/mute` | 204: no row for this channel's lines, for this login, from now on; also when it already was. what is in the inbox stays. 401 nobody, 404 `no such channel`, also for one the login does not see. DELETE the same → 204, the channel reaches the bell again. the room (`GET /api/groups/:group`, `groups.md`) says which of the channels it sees the login has muted, `muted: [name, …]` |
| PUT | `/api/groups/:group/channels/:channel/read` | 204: the login has the channel on screen, so its `chat` rows for it are read. a `chat_read` fact reaches the login's other sockets when anything was still unread; a channel the login does not see is 204 and changes nothing. the room page sends it as it shows a channel, and as a line lands in the one shown. 401 nobody |

the writers, inside routes that already exist: `POST /api/users/:name/follow` (follows.rs, when the edge is new: `notify::followed`), `POST /api/dm/:name` (dms.rs, after the line and the writer's own read mark: `notify::messaged`), `dms::mark_read` (`notify::dm_read`, when the mark moved), and, in the chat process, a `say` into a server's channel (chat.rs `accept`, once redis has the line: `notify::channel_line`, every other member of the server who keeps `chat` and has not muted the channel). none of them can fail the call they ride on: a miss is logged.

## the facts, the frames

| fact on `events` | the gateway | the frame |
|---|---|---|
| `type notify name <actor> kind follow\|dm\|chat\|mention\|shield to {"<login>": <id>, …} at <ms> text <words> verified 1\|0 [avatar <v>] [channel <server>/<channel>]` | for each name in `to`, to every socket that *is* that name (`Gateway::tell`) | `{"type":"notification","to":"billy","to_id":"<billy's account id>","id":41,"kind":"follow","name":"alice","verified":true,"avatar":1729…,"at":1729…,"text":""}`; a channel line's has `"kind":"chat"`, its `text` and `"channel":"gaming-0042/general"` |
| `type notify_read name <reader> id <n>` | to every socket that is `reader` | `{"type":"notify_read","name":"billy","id":41}` |
| `type notify_removed name <owner> id <n>` | to every socket that is `owner` | `{"type":"notify_removed","name":"billy","id":41}` |
| `type notify_removed name to {"<login>": [<id>, …], …}` (a deleted channel or group; `name` is empty) | for each name in `to`, one frame an id, to every socket that is that name | `{"type":"notify_removed","name":"billy","id":41}` |
| `type follows_changed name <login> [by <page>]`: `login` just followed or unfollowed somebody (told to that login alone, after the commit, and not when nothing changed; `by` is the number the page sent as `x-page`), or somebody just followed `login` by the button, or a friend request `login` sent or was sent was just accepted: then each of the two gets it once, also when one of them already followed the other. sent after the commit, whether or not a `follow` row is written (the switch is off, an older row from that person is kept, the account has no password); no row, no number, no sound | to every socket that is `login` | `{"type":"follows_changed","to":"billy","to_id":"<account id>","by":123}`: the frame names its receiver (`to_id` is left out for a socket with no account) and, for the login's own press, the page that made it (`by`), and nothing else. somebody who is unfollowed is told nothing. a page or a gateway that does not know it ignores it |
| `type asks_changed name <login>`: a friend request sent to `login` just came without a row of its own (the asker's `follow` row is there already), or just ended (accepted, declined, cancelled, expired, or both follow each other now), also when its row was dismissed or clipped before. only the person asked gets it, never the asker; no request, no reason, no row, no sound | to every socket that is `login` | `{"type":"asks_changed","to":"billy","to_id":"<account id>"}`, like `follows_changed` |
| `type chat_read name <reader> channel <server>/<channel>` | to every socket that is `reader` | `{"type":"chat_read","name":"billy","channel":"gaming-0042/general"}` |

a replayed fact (the ten-second replay of a gateway restart) is the same `id`, and the pages drop a row they have. a socket that is nobody is never a name in `to` and hears nothing. a line in a channel with a hundred members is one fact.

## the pages

`notification-atoms.ts`: `notificationsAtom` (the rows, newest first, from `GET /api/notifications` when the login is known, `undefined` until then), `unreadNotificationsAtom` (the number on the bell), `notificationsOpenAtom`, `notifySettingsAtom`, `notifySettingsNoteAtom`; `loadNotifications` (an ask that fails is made again at the pace of the message list, `dms.md`; `could not load` stays up during those quiet asks, and `try again` shows the loading look. a row the link brings is put on top of an ask's answer only when it came during that ask, and not when the answer has a newer row from that person or channel), `forgetNotifications` (a login change), `closeNotifications` / `toggleNotifications`, `markNotificationsRead` (the rows read here, `PUT read` with the newest id), `setNotifySetting` (the switch moves on the click and stays unsaved until the api has kept it. one save runs at a time: it reads the settings, puts every unsaved switch on top and sends `PUT settings` with the whole document, and goes round again for what was clicked meanwhile, so quick clicks land in order. a save that fails forgets the switches it carried and shows them as last kept, with the note. its read and its write get 10 seconds each (`SAVE_WAIT_MS`), and one with no answer by then is a failed save, `not saved: could not reach the server`, so a dead connection never holds the next click; loading the inbox and waiting for the login check have no limit. a write given up on may still reach the server later: the switch shows as last kept until the next save or inbox load reads what the server has, and one that lands after a newer save puts its older settings back. a login change forgets them all, and nothing is saved while the tab checks who is logged in). the `notification` frame goes to the top of the list (a dm from somebody replaces the unread dm from them; a channel's line replaces the unread row for that channel; a dm whose thread is on screen in the chat window is read at once, and so is a channel's line while the room page shows that channel, which also tells the api, `PUT .../read`; with the list open it is read at once); `notify_read` reads the rows up to the id; `notify_removed` drops the row, and a `notification` for that id that comes later is left out; a dropped friend request also reads the requests again, so the number on `manage friends` goes with it, and so does an `asks_changed` frame for this login, once when both come; a `follow` row, and a `follows_changed` frame for this login, reads the friends list again (`catchUpFollowing`, `follow-atoms.ts`), which the row's words and the friend buttons go by, once when both come, and never for a press made on this page (`by` is its own `PAGE`, `page-account.ts`), whose list is right already; it reads the friend requests again too (`sentAsksChangedSoon`, `ask-atoms.ts`) when a list on screen has a request you sent, so an accepted one leaves it; `dismissNotification` (the ×) drops it here at once, an unread one taking its count off the bell, sends `DELETE`, and puts it back in its place on a refusal (a 404 is a row gone already: it stays gone); a row dismissed while an inbox ask is in flight stays out of that ask's snapshot; `dm_read` reads the dm rows from that peer; `chat_read` reads the chat rows for that channel; the socket coming back asks the list again, and the friend requests too when the list on screen has one you received (`receivedAsksChangedSoon`, `ask-atoms.ts`), since one may have ended meanwhile. the channel on screen is the room page's server (`roomAtom`) and the channel the chat shows (`chatChannelAtom`), in a tab that is visible: whenever that changes, when the chat of another group is drawn, also on a channel of the same name, when the inbox lands with one on screen, and when the tab is shown again, the unread chat rows for it are read and the api told. only a chat that is drawn with its lines counts (`chatShown`, told by `ChatPanel.tsx`): behind the voice room, before its lines have come and under a phone's direct message sheet (`dmSheetAtom`) its rows stay unread, and are read once it shows again.

the `notification`, `follows_changed` and `asks_changed` frames count only for the account the page shows: by `to_id` (a rename keeps it) once `/api/me` has answered for this login, else by `to`. a frame without them, from an events service older than the page, counts when the last `me` frame named this account; one left out is made up for by asking for the inbox and the friends list again once `me` does. after a login the open link belongs to the new account only about a round trip after the inbox was read, and a row saved in between is in neither, so the inbox is asked for once more when a `me` frame hands an open link to this account (`linkTookOver`, `events.ts`). the first `me` after the link opens, a repeated one and a rename ask for nothing.

the bell (`NotificationsBell.tsx`, `NotificationsBell`): `#notifications` at the right end of the title row (`PageFrame.tsx`), `data-unread` and `#notifications-unread` with the number while something is new, `aria-expanded`. the list (`Notifications`, mounted once by the Shell beside the chat window and the user modal): `#notifications-panel`, a `<dialog>` shown, not modal, placed under the bell against its right edge (400px, less on a phone; the top right of the window until the bell is measured), closed by the ×, escape, a press anywhere else, or a page change. its header: the word, `#notifications-settings` (the gear: the user modal on the notifications tab) and `#notifications-close`. then the rows, `#notifications-list` with `#notification-<id>` each (`data-kind`, `data-fresh`, a chat row's `data-room`): the face with the kind in its corner (a `#` for a channel), the name with its ✓, `followed you` / `mentioned you` / the dm's words / `in #general of gaming-0042` and the line's words (`a picture` for a line of pictures alone), `3 min ago` on a 30s clock with the exact time in the `title`, a `×` at the row's right (`#notification-remove-<id>`, `aria-label` `remove notification`, the tooltip `remove`), up while the pointer or the focus is on the row and always on a phone or a screen with no hover, a sibling of the row's link so pressing it never opens what the row leads to (the focus moves to the next row's ×, or the close); and the blue square at the end of a row that was new when the list opened or came while it was open (the mark stays for as long as the list is open, so what was new can be told apart after the bell's number has gone). a follow is a link to the person's page; a dm opens the chat with them (`openDm`, with the person as the chat window or the sidebar has them); a channel's line is a link to that channel of the room (`/groups/<server>/<channel>`, the room itself for `general`). on a phone the account sheet's two notifications buttons (`#drawer-notifications`, `#notifications-new`) open the list over the account sheet (`openNotificationsOver`): the sheet stays open and `inert` under it and is there again, unmoved, when the list closes; while files are still loading the last press on the account sheet wins and closing the sheet drops what has not arrived (`infra/atoms/account-over.ts`, for the list, settings, the chat and log in); a row that leads to a page closes both, a dm or a friend request opens the chat over the account sheet. `#notifications-empty` for an inbox with nothing in it; `#notifications-nobody` for a guest, with the pointer to an account; a footer line when the list is at 30. opening the list reads everything on it (and asks the api only when this tab has no list yet: the rows come by push, and the socket coming back asks again).

the tab (`user-modal/NotificationsTab.tsx`, `#tab-notifications`, in the `you` group after security: it is the account's): four cards with a checkbox each, `#notify-follow`, `#notify-dm`, `#notify-chat`, `#notify-mention`, the chosen ones in the blue stroke with `on`; `#notify-settings-note` is empty, or says `not saved: <why>` when a save failed. the tab shows no rows: the list is the bell's. `#notify-nobody` for a guest.

the mute (`ServerRoom.tsx`, the channel list, `groups.md`): for a member, a bell at the right of each channel's row (`#channel-mute-<name>`, icon only, `aria-pressed`, the word a tooltip), up while the pointer is on the row or the focus is on it (always on a screen with no hover); a click mutes the channel, and the bell is the crossed one from then on and stays up, the mark that says so (the `li` says `data-muted`), until a click unmutes it. the room answer carries `muted`; `setChannelMuted` (room-atoms) moves the list on the click, `PUT` or `DELETE .../mute`, and puts that channel back to what the server has on a refusal; an answer asked for before the click does not undo it (`own-marks.ts`). a channel deleted under the page takes its mute with it, as the table does.

## cost

a row of about a hundred bytes per thing, 30 at most a login: the table is bounded by the number of accounts. a follow and a dm are one insert, one delete over the inbox index and one `XADD` each; a channel line one lock on the channel's row, one delete and one insert over the members (a short transaction in the chat process, off the socket), one `XADD`. a channel's lines are rate-limited per speaker (`chat.md`, three in ten seconds), so a hundred members chatting at once is at most a few hundred row writes a second, each inbox still thirty rows. the gateway does one map lookup per name in `to` and reads nothing from postgres. the list is one query over the one index plus a join on `users` for the names.

## tests

`test/notifications.js`, after `dms` in `./scripts/test.sh`. three logins (a star, a fan, a friend) and nobody. nobody is 401 on all three routes; the settings read all on and a switch saves and reads back (a bad value 400); the fan follows the star and the star's inbox has a `follow` row from the fan, pushed into an open tab (the bell says 1, the row is in the list, the api says `read: false`); a second follow after an unfollow adds no row; a friend's line is a `dm` row, a second line replaces it (one unread row, the newest words), reading the thread reads it; opening the list in a browser reads everything (the bell's number goes, the api says `read: true`, a second tab's bell drops by push), the rows link where they should; 40 writes leave 30 rows; a group of three: a line in `general` over the server socket is one `chat` row with its `channel` and `text` in each other member's inbox and none in the speaker's, a second line replaces it (one unread row, the newest words, whoever spoke), the read route reads it, a channel muted by one member keeps that member's inbox as it was while the other's still gets the row, unmuted it lands again, `chat` switched off keeps none, the mute and read routes are 401 for nobody and 404 for a channel that is not there, the room answer lists the muted channel, and in a browser the row under the bell says the channel and links to it, the room page's `mute` button moves the api and marks the channel, and a line that lands while the channel is on screen is read at once; cleanup.

## not this

- **a toast.** `follows.md`'s plan: a stack in the top right, gone in 20s. the bell's number is one sign for every kind and does not cover the page; a toast can come later as a view over the same frame.
- **a fact per recipient.** a hundred entries on a stream capped at a thousand for one channel line, and every gateway reads each one. one fact with a `to` map is the same work for the gateway and a thousandth of the stream.
- **fan-out from the gateway.** the gateway could read the members on a fact and push with no row at all. `follows.md`'s argument: a postgres read on the gateway's hot path in every gateway process, and then nothing is kept for the phone that was off.
- **a counter for unread.** 30 rows at most: `filter(!read).length` on the page, `read_at IS NULL` in the table. a counter is a second thing to keep right.
- **a kind per setting column.** three boolean columns would do today and want a migration for every kind after. one json document of what is off reads the same in the fan-out query and costs nothing to extend.
- **browser `Notification`s, web push, email.** the frame is in the page; a browser that is closed hears nothing, and the list is there when it opens. web push wants a service worker and vapid keys; later, if ever, as a view over the same rows.
- **a row per line in a channel.** thirty rows is three minutes of a busy channel. the newest line is the row, the channel is the unit, and the room itself is the log.
- **muting a whole group in one click.** it is each channel, on the room page, or the `chat` switch for every group. a group's mute is a row per channel, and a list of them is what the room already answers; a button that does all of them is a loop over the same route, later if the groups grow enough channels to want it.
- **a mute that reaches the other devices by push.** a mute is one login's and rides on no fact; another device sees it on its next load of the room. the rows it stops are stopped for every device at once, which is the part that matters.

## later, not now

- the toast, as a view over the `notification` frame, gated by `do not disturb` (`status.md`).
- more kinds, each a line in `Kind` and a key in the document: a reply to a post (`posts.md`).
- a `clear all`.
- a page past the 30 (the cap is the design; raise it before paging it).
