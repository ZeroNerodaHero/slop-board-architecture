# follows

built, the first half. a login follows a name. the sidebar beside the page (pictures until you hover it or tab into it, and then it covers the page; the left side, or the right if this browser says so) shows the ones who follow you back, your friends, and how each of them is, and has the search box, the site's one, to find more; the profile popup has the button and `N followers`. the settings gear is the far end of your own line in the sidebar, and your picture there is the way to your own page. a follow is one way, nobody approves it, anyone may be followed. **since**: a new follower is a row in the followed login's inbox under the bell at the top right (`notifications.md`: kept, read on every device at once, the kinds switched on the user modal's notifications tab). **not yet**: the `follow` fact and its push, the modal tab with the followers list. a friend's chat window is the direct messages of `dms.md`, built. the sections below are the whole design; "## built" says which parts are in the repo and how they differ.

## the words on the buttons

two people are friends when each follows the other, so one follow works like a request that waits, and following back works like accepting it. the site says it that way to a login. the table, the routes and the fields keep the word follow. all of it is `frontend/src/infra/friend-words.ts`:

| you follow them | they follow you | the button | pressing it |
| --- | --- | --- | --- |
| no | no | `send friend request` | `send friend request` |
| no | not known | `add friend` | `add friend` |
| no | yes | `accept request` | `accept request` |
| yes | not known | `added` | `remove` |
| yes | no | `request sent` | `cancel request` |
| yes | yes | `friends` | `unfriend` |

- **who knows what.** "they follow you" is `follows_you` on the profile read, which the popup and the phone profile ask for anyway, and `mutual` on `GET /api/following`. the people page and the search have neither for a name you do not follow, so they say `add friend`. the hover card in a group and on a thread asks for nothing of its own: it says `add friend` until that person's profile was read on this page. somebody just added from a list reads `added` until `GET /api/following` is back, and keeps it when that fails. while your own list is not there, the popup and the hover card take `following` from the profile read.
- **nobody logged in** keeps `follow`, `following` and `unfollow` (the phone profile: `add friend`, `following`, `unfollow`): that follow stays in the browser and tells no one.
- **a double tap** adds once: a press on a person's button within half a second of the last press for that person does nothing, by finger, mouse or key, and the button looks as always (`friendPressedTwice` in `double-press.ts`, used by `useFriendship` and the × in the sidebar). it counts by name, because the × takes the button's place in the sidebar's search. a later press takes the friend back. the phone profile asks first, so it needs none of this.
- **a double click on a name** opens the profile popup, presses nothing in it and leaves it open: its friend button, `message`, a link or the `×` can come right under the pointer, and where the popup does not cover the name it is the dark area, which closes it. so until half a second has passed without a press, another press in the same place (48 px) does nothing in the popup or on the dark area around it, by mouse, finger or pen (`personOpened` in `double-press.ts`, called by `openProfilePopup`, so it holds for every way in). a press in another place, a key, and a press after a key opened it are heard.
- **a list whose row goes** when you press in it (unfriend, cancel, accept, decline, the × in the sidebar, and in a group: kick, ban, remove an owner, take a role (in the member list and in the member card), approve, deny, revoke an invite, lift a timeout) moves the next row under the finger. so for half a second after such a press another click in these lists does nothing, and tapping on in the same place does nothing until half a second has passed without a tap (`rowPressedTwice` in `double-press.ts`). when the row has left the page, that second press in the same place reaches nothing at all: after the last row of a list a chat or a board slides under the finger. a press somewhere else is heard. keys are never held back: the focus does not move to the next row by itself. the × of a notification is not part of it, so a full bell can be emptied quickly. the × of a picked picture, video, file or voice note (a chat, a reply, a new thread) stops only a second click in the same place (`tilePressedTwice`), so two of them can be taken away quickly. when a tile went, that second press reaches nothing on the page either, because the tray can close or get lower and a chat line slides under the finger: no click, no focus change, a scroll still scrolls.
- **the bell** (`addedYouWords`): `sent you a friend request`, or `accepted your friend request` when your own follow is the older one. `added you as a friend` while the list is not loaded, and when both follows are under 5 s apart: accepting a request from a thread writes both at once.
- **the lists.** the sidebar has `friends` and `groups`. there is no `following` list anywhere: a name you follow that does not follow back is a friend request you sent. a login finds those under `requests sent` with `cancel` on each, newest first (`sentRequestsAtom`): on a computer a tab of the friends window (`manage friends`, `#friend-tab-outgoing`, `#friend-sent-<name>`, `#friend-sent-<name>-cancel`), on a phone in the chat sheet under `friend requests`, with the same ids. requests sent to a post are in the same list. somebody who accepts moves to `friends` by itself.
- the bell's switch for a new follow is `friend requests`. a real count keeps its word: `N followers` in the about page's profile block.

## built

- `api/src/follows.rs`: the table (ids, below), `POST /api/users/:name/follow` and `/unfollow`, `GET /api/following` (the words in one round trip past the list), `GET /api/search?q=` (new: names holding the letters — starting with them, under three letters — the exact one first, then the ones that start with them, accounts before free names, 20 at most; `following` for the login; a trigram index on the name, `0001-baseline.sql`, so the box costs the same at a thousand names and a million; 180 a minute an ip, 429 past that), `follows::stats` for `followers` and `following` on `GET /api/users/:name`, and `follows_you` (the name follows the asking login) on the profile read; with it there `joined_at` (an account's `created_at`; null for a free name). the two were put there for the person card, which shows the status alone now; they stay on the wire, and `test/follows.js` reads them. the churn counter. no `follow` fact on the stream yet: nothing reads it until the push is built.
- the pages: `Friends.tsx`, the body of the sidebar beside the page (collapsed, the page uses the width that is left; open, the column covers it and the page stays put). `#user-panel` (`data-open` says which state it is in) rests as one column of squares: the search box as its icon, then an icon for friends (a person with a heart) over their pictures, a line, an icon for groups over theirs, each picture with the presence square on it, you at the bottom (`#my-presence`). a list nobody is in has no icon either. hover or focus (a tab into the search box) widens it over the page, and the squares stay exactly where they were: the box runs the width (`#friends-search`), each icon gets its word and count (`friends 3`, `groups 12`), and beside each picture come the name, the word for how they are, and the buttons (`#friends`: `#mutual-list` for people who follow you back — `#friend-<name>`, `#friend-chat-<name>`, `#friend-unfollow-<name>`, the two buttons each with its word over it while pointed at (`Tooltip.tsx`); letters in the box put `#friends-results` where the lists were: first the groups the letters find (`#result-group-<name>`, the groups list's own row; the ones you are in, then the public ones you are not, and inside each the exact title first, then the titles that start with the letters, then the explorer's order; the letters count anywhere in the title, the digits, the address, the badge or the about, the groups page's rule, `groupMatches` in `api.ts`, matched on the page from the explorer's answer so they are up on the letter), then the people, `#result-<name>` with the buttons its list would give it — `#result-chat-<name>` and `#result-unfollow-<name>` for a friend, the × alone for the rest you follow, `#result-follow-<name>` for a name you do not — the exact name first, then whoever is here, then the api's order (names starting with the letters, accounts first, by name); the people are the api's answer to the letters as they stand, never an older one under new letters: `searching` until it comes, `nothing called that` once it has with nothing of either kind. an ask that failed is no answer: it is asked again, and after five tries the box says `could not load` with `try again` (`#friends-search-failed`). the api is asked 200 ms after the last letter, and what it answers is kept 30 s (`follow-atoms.ts`): the same letters again show at once and ask nothing, and more letters than an answer that was complete (under 20) are cut from it on the key while the api is asked behind, so most of a word is typed without a request; closing empties the box). the second list, **groups** (`groups.md`): the groups you are in, under the group icon, each as its square where a face would go (the picture, or its letter on its colour, `GroupMark.tsx`); open, the title with its four digits (`#groups-list`, `#sidebar-group-<name>`; the row is the way to `/groups/<name>`, no card). `GET /api/explore`'s `yours`, asked at login and on every open while the list is shown (`myServersAtom`, `groups-atoms.ts`), and again after a join, leave, make or delete from the groups tab; its `discover` is kept with it (`publicServersAtom`) for the search, which asks once more on the first letter (`loadServers`) unless the open just before asked within 10 s, for nobody too: their open asks nothing, their letters find the public groups. **which lists, in what order** is this browser's: the settings tab's `lists in the column` (`#sidebar-lists`, a row a list, `#sidebar-list-<friends|groups>` with `data-on`): drag a row by its handle (`-drag`, or on it space, the arrow keys, space; escape puts it back), and switch each on or off (`-on`); the last one on is disabled, so one list always stays. `settings.sidebarLists`, `[{ list, on }]` top to bottom, friends, groups and both on by default; an entry a browser saved for the old `following` list is passed over, in the shares and folds too. the column skips a list that is off, and one nobody is in anyway; with everyone in a list that is off it says so and points to settings. the column is one stack with one gap between everything, the box, the icons, the faces and the lines: as many rows as fit at an 8px gap, then the room left over spread across the gaps in whole pixels, the ones that do not divide handed out a pixel a gap (whole lists first, the longest that fit, so their rows keep one pitch), so with the lists full the last row ends where the footer begins and no gap is more than a pixel from another; the lists are cut at those whole rows and scroll inside, with no bar. each takes the rows it needs, and when together they are longer than the room the lines between them say how the rows are shared: a weight a list, equal to start (30 rows over two lists: 15 and 15), a list shorter than its share taking what it has and leaving the rest to the others by the same weights. drag a line (`role="separator"`, or arrow keys on it) and a row moves from the list above to the one below or back, whole rows only: 14 and 16, 16 and 14; the weights of every list shown are then kept as the rows stand, as fractions of the room, so a taller window keeps the proportion. `settings.sidebarShares`, this browser's. open, a caret stands before each icon, on the edge side, and the caret, the icon and the word are one button (`#sidebar-fold-<friends|groups>`, `aria-expanded`) that folds the list to its icon line and unfolds it: folded, the icon keeps its place and the word its count, the rows slide away over 150ms as the other lists take the room (the list stays in the document at no height, `inert`), the caret turns to point along the line, and the line beside it does not drag. `settings.sidebarFolds`, this browser's, none folded to start; closed, the column shows no caret, the icon alone as ever. the panel itself widens and narrows in 100ms, easing out, and closes 100ms after the pointer leaves it. on the right side every row is mirrored, so the pictures stay at the edge there too. a friend's chat button opens `#friend-chat`, one window for every friend you chat with: a column down the side that faces the sidebar (`#friend-chat-rail`) with a tab per friend (`#friend-chat-tabs`, `#friend-chat-tab-<name>`: the faces, each with its presence square, the shown one in the blue stroke; a click or the arrow keys show another; pointing at a face, or tabbing onto it, puts the person's card beside the column, `#friend-chat-peek-<name>` (`PersonCard.tsx`; the sidebar's rows show the same one beside the panel, `#friends-peek-<name>`, a chat line's speaker beside the chat, `#chat-peek-<name>`, `chat.md`, and a group's roster beside itself, `#roster-peek-<name>`, `groups.md`): the face with the presence square on its corner (`data-presence` on the card; the word is there for a reader, not on screen), the name, then their status, the width of the card, whole words, four lines at most. nothing counted on it: how many follow them is on their page, on a phone. a row holds all of that, so the card is up at once and asks nothing; a chat line holds the name, the ✓ and the picture alone, and the word and the status come from one `GET /api/users/:name` asked when the card shows (`loadPeek`, the answer kept 30s a name, so going back and forth over the names asks once). the card is drawn into the body, so no list clips it and the chat window's transform does not move it, out on the side away from the edge and kept on screen; the × in a face's corner, `#friend-chat-remove-<name>`, takes that chat off the column) and a `+` under the last (`#friend-chat-new`), the thread beside them under a header that is the name, the glass and the × (`#friend-chat-thread`, `#friend-chat-log`, `#friend-chat-text`, `#friend-chat-send`; for pictures `#friend-chat-picture` with its file input `#friend-chat-picture-file` and the strip of picked ones `#friend-chat-picture-preview`; for the search `#friend-chat-search-open` on the header, the box `#friend-chat-search` with `#friend-chat-search-go`, the filter words `#friend-chat-search-filters` and the list of what a word could be `#friend-chat-search-list` under the header while it is up, and the hits `#friend-chat-results`; `dms.md`), dragged anywhere by its header, resized from a corner (`#friend-chat-resize-<nw|ne|sw|se>`, shown on hover, 300 by 260 at the least), and kept so for the visit. no shadow on it, nor on the settings window or the chat panel: a floating box over a page of boxes reads as one more block. a thread keeps its lines and its half-typed draft while another tab is shown. `#friend-chat-close` (or Escape in the box) hides the window and keeps everything; a friend's chat button (`#friend-chat-<name>`) brings it back on their thread, with the other tabs as they were. the `friends` line has nothing at its end: just the fold button. with no tab shown (the `+`, or no tabs at all, when the header reads `no chat`), the thread's place holds the friends to pick from, `#friend-chat-pick`: everyone who follows you back as a grid of faces, `#friend-chat-pick-<name>`, the ones already on the column in the blue stroke; a pick opens their chat. the lines are real, the api's (`dms.md`): a page on opening, older pages as you scroll up, new ones pushed over the events socket; what came while a thread was not on screen is counted on its face (`#friend-chat-unread-<name>`), on that friend's chat button in the open sidebar (`#friend-chat-<name>`, the number in blue on the icon's corner and in its name, `chat with <name>, 3 new`); nothing sums them on the friends icon. the panel is closed by Escape, the pointer leaving (not while the box or a row has visible focus, typing or tabbing: a click elsewhere does it then; a button pressed with the pointer does not hold it open), or a page change. no `following` button pins it any more: the box is a hover or a tab away, and your picture leads to your own page (`/profile/<you>`). which side, left or right, is `settings.panelSide`. every open asks `/api/following` again, so the words are now. `FollowButton.tsx` (`#profile-popup-follow` in the profile popup; the small one in the results and on the people page), `follow-atoms.ts` (`followingAtom`, `followingNamesAtom`, `follow`, `unfollow`, `setSearchQuery`, which shows what is in hand on the key and asks 200 ms after the last one). **a guest follows too, in the browser alone** (new, not in the plan below): with no login a follow is a name on this browser's own list, `localStorage.follows` (`[{ name, at }]`, the newest first, 50 at most; the 51st is refused in `#friends-note`, in the words of the api's own cap), kept by `follow-atoms.ts` and told to nobody: no row, no fact, no follower counted, nothing on another browser, and a login's list is its own (logged in, the browser's list is not shown and not added to; logged out, it is back). every follow button does it (the results', the popup's, the people page's) and the same button or the × on a search result undoes it; another tab of the browser follows at once. no list shows them: the column has the search box and `no friends yet`, and what the browser stored stays stored. each name's word, ✓, picture and status come from its profile read, `GET /api/users/:name`, one a name (`loadPeek`, the card's own): asked once the page knows nobody is logged in, on every open and after a follow, each answer kept 30s, so an open soon after another asks nothing, and a read that fails leaves its name offline. for a guest, and a login with no friends and no groups, the open column shows `#friends-empty` centered between the search box and the footer: the add-person icon at 40px over `no friends yet`, both muted
- **the people page** (new, not in the plan below): `/people` (`PeoplePage.tsx`), linked from nowhere (type the address), `noindex` by a meta tag and caddy's `X-Robots-Tag`: everyone with a row, as a rectangle each (`#people`, `#person-<name>` with `data-presence`, `#person-link-<name>`, `#person-follow-<name>`; `#people-count`, `#people-here`): the face with the presence square on its corner (the sidebar's way, `status.md`), the name with its marks, the word under it, a line of the bio, the follow button. online first, then do not disturb, then offline; inside a word accounts before free names, the newest change first. `GET /api/people`, polled every 10s. `PersonRow.tsx` is the row shape the people use; the sidebar's rows are their own, built around the fixed column of pictures.
- **the profile popup** (new, not in the plan below): a click on somebody in a group's roster (`groups.md`), or on their name in a chat (`chat.md`), shows them over the page you are on, discord's way: `#profile-popup` (`ProfilePopup.tsx`, a modal `<dialog>` the Shell mounts; `data-name`, and `data-presence` once their word is known). escape, the `×` (`#profile-popup-close`), a click on the backdrop and the page under it changing all close it, and the focus goes back to the row that was clicked. the head: the face, the name, its marks, the word for how they are and their group's badge (`#profile-popup-meta`). the name is the link to their page (`#profile-popup-page`, the tooltip `go to their page`, `go to your page` when the popup is about you), and so is the face (`#profile-popup-face`, the same address and tooltip; the tab key and a screen reader meet the name alone, and the face's ring turns blue while the name has the keyboard focus). on their own page neither is a link. under the name the friend button (`#profile-popup-follow`), one width whatever it says, and for a friend `message` (`#profile-popup-message`: the chat window on their thread, `dms.md`, the popup making way for it); on a phone the two share the row. no follower count, no status line, no tabs and no links row. the rest (`#profile-popup-body`) is the page of their own (`About.tsx`, `#profile-popup-about`), edge to edge, scrolling under a head that stays; a phone leaves out somebody else's `socials` block, as their page does there. **the box has its size before it opens and keeps it** (`data-size`): `full`, or `short` when the person is known to have no page (`voiced`, a phone's short sheet with room for the voice level row, when you hear them in a call). `knownPage` (`infra/known-page.ts`) reads that from what is in hand: the page as it was last read here, the profile read, the row that was clicked, the friends, the room's roster and voice, the direct chats. every answer that lists people carries `has_page` for it (`has_page_sql!` in `about_blocks.rs`: the published page has a block to show, the same for every viewer since a page has one audience, everybody; a page stored in more than 2000 bytes counts without being opened, so a long list stays cheap). not known, an older api among them, is `full`; a flag that turns out wrong keeps the size it opened with. it asks nothing the page does not: one profile read (`loadPeek`, the hover card's, kept 30s), then the about page; a skeleton (`#profile-popup-loading`) holds the place until both land, `#profile-popup-failed` with `try again` when the first does not. the name's word comes from the events socket for as long as the popup is up (`holdPresence`); a word the atoms kept from an earlier look at a name the page is not keeping is not trusted until the socket has answered, and the profile read's stands meanwhile. on a phone it is a sheet, dragged down to close. no hover card is drawn under it, and the focus it hands back to the row brings none up. **a setting of this browser**, `settings.profilePopup`, on unless turned off: the chat tab's `people` cards, `show them in a popup` or `go to their page` (`#people-popup`, `#people-page`, radios). off, a member's row is the link to their page it was, and a login's name in a chat lists that account's lines, as it did. either way a click on a member's row with a key held is the browser's own (their page in a tab of its own).
- `test/follows.js`, in `./scripts/test.sh` after `groups`: the 401s, follow/twice/self, the counts and the flags (`follows_you` and `joined_at` as the card wants them), the list's words (`mutual` once they follow back, then not), a free name gets a row, the box (hover), the card over a row (nothing counted on it; the free name's with its word and no status), search and follow from it, the people page (pal is there with a word and a `following` button, online first in the api's answer) and the sidebar search going to pal's page, a guest's follow from the box (the × in place of the button and no window asking for an account, the row back after a reload with the word the api gives, star's count unmoved, unfollowed from the row and gone from the browser), a rename keeps the followers (`ids.md`), unfollow from the row.
- found on the way: the `/login` and `/signup` pages never told the events socket about the new login (the security tab's login did), so a login made there read `offline` to everyone until a full page load. `AuthPage` calls `identityChanged('login')` now.

```mermaid
flowchart LR
  login[a login] -->|follow · unfollow| api[api]
  api -->|one row| db[(postgres · follows)]
  api -->|"XADD events · follow"| redis[(redis · events)]
  redis -->|the tail| gw[gateway · /events]
  gw -->|"follow · to the follower's own sockets"| tabs[every tab and device of the follower]
```

**the design, kept for its reasons.** the sections below were written before the build. the names in them (files, functions, atoms, fields, routes) are the ones planned then; some shipped under other names and some were never made, and line numbers were dropped because they drift. what is in the repo is the code; check a name there before relying on it.

## the short answer

yes: a table of edges. one row per `(follower, followed)` in postgres, both of them the row ids of `ids.md` (never the names: a name can change, an edge must not care), the primary key reading one way and a second index reading the other. that is a directed graph stored as an adjacency list, and it is how every site with follows stores them until the day the table does not fit on one box, which this one will not see.

- **not a graph database.** a graph database earns its keep on many-hop questions: friends of friends, the shortest path between two people, who to recommend. a follow asks one-hop questions only (who does billy follow, who follows alice, how many, does billy follow alice), and postgres answers one hop from an index. a fourth store beside postgres, redis and the bucket would be a fourth thing to deploy, back up and lose, for queries this one already does.
- **not redis sets.** `SADD following:billy alice` is the obvious shape and it is wrong here for the reason `status.md` gives: redis has no volume and is gone on a restart. the chat lines may go; who you follow may not. redis carries the *fact* that a follow happened (the stream), never the list.
- **not an array column or a json blob on the `users` row.** "who follows alice" becomes a scan of every row, two people following alice at once race on one row, and the cap is the row size, not a number you chose.
- **no counter column.** `followers` is `count(*)` over the reverse index, an index-only scan: microseconds at any count this site reaches. the day one name has a million followers and the number is on every page, a counter kept in the same transaction is the fix. not before.

## what for

- **the sidebar.** who you follow, and how they are, beside every page; the ones who follow back are friends, and a friend's chat is a dm (`dms.md`).
- **the number.** `12 followers` in the profile popup says something about a name that the `✓` and the bio do not.

## the rules

- a follow is `(follower, followed)`, two row ids. the follower is a **login**: the edge needs an id with a person behind it, and a guest's nick is a free name anyone can wear. the followed is **any valid name**, claimed or free, reserved too; a name with no row gets a bare one, so it has an id to point at (`accounts.md`'s one rule). a free name claimed later keeps its followers the way it keeps its bio, and a name that changes (`ids.md`) keeps them too: the edge points at the row, and the row is what stays.
- one way, no approval, no roles. "billy follows alice" says nothing about alice. a mutual follow is two rows; nothing stores "friends", a join finds them (below).
- not yourself: 400 `that is you`.
- a login follows up to **500** names. more than anyone keeps up with, and every follow is one more name the gateway must remember for every socket of yours. nobody chooses their followers, so no cap on those.
- follow and unfollow are idempotent: a second follow is 204 and writes nothing, not even the fact.
- **counts are public, lists are yours.** `followers` (the number) is on every profile read, for anybody. who exactly follows a name, and who a name follows, is shown to that login alone: `groups.md`'s rule for memberships (`mine`, never the list).
- the choice travels in redis as a fact, `follow billy alice 1|0`, never as a list. the gateway and every other tab learn it from the stream, the way `status` travels.
- churn: 120 follows and unfollows per login per hour (`auth::bump`, `auth.rs`, the login limiter's shape). a follow is one row and one `XADD`, and the `XADD` wakes every gateway process; a loop on one button must not.

## the graph, in postgres

```sql
CREATE TABLE IF NOT EXISTS follows (
  follower_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- a login's row
  followed_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- any name's row. a bare one is made for a name without
  followed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followed_id),                                 -- who does billy follow
  CHECK (follower_id <> followed_id)
);
CREATE INDEX IF NOT EXISTS follows_followed_idx ON follows (followed_id, followed_at DESC);  -- who follows alice, newest first
```

in `api/migrations/0001-baseline.sql`, applied by the api at boot to an empty database; the gateway reads a table the api made, as with `status`. it wants `users.id` (`ids.md`, phase 1) and nothing else from there. two indexes, one per direction, each answering its question from the index alone; the names come from one join on `users` when a list is shown, and are whatever the names are *now*:

| question | query | reads |
|---|---|---|
| does billy follow alice | `SELECT EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followed_id = $2)` | the primary key, one probe |
| who does billy follow | `SELECT s.name, f.followed_at FROM follows f JOIN users s ON s.id = f.followed_id WHERE f.follower_id = $1 ORDER BY f.followed_at DESC` | the primary key, one range, a row per name |
| how many follow alice | `SELECT count(*) FROM follows WHERE followed_id = $1` | `follows_followed_idx`, index only |
| who follows alice, newest first | `SELECT s.name, f.followed_at FROM follows f JOIN users s ON s.id = f.follower_id WHERE f.followed_id = $1 ORDER BY f.followed_at DESC LIMIT 100` | `follows_followed_idx`, one range, a row per name |
| billy's mutuals | `SELECT a.followed_id FROM follows a JOIN follows b ON b.follower_id = a.followed_id AND b.followed_id = a.follower_id WHERE a.follower_id = $1` | both indexes. `mutual` on `GET /api/following`, the sidebar's friends |

the follow itself takes the groups' `join` shape (`groups.rs`): a login, a valid name, not yourself, `EXISTS` first (already following: 204, nothing written), the cap, then one statement that makes the followed name's row if it has none, reads its id, and writes the edge, the way `create` makes a group and its first member in one (`groups.rs`):

```sql
WITH named AS (
  INSERT INTO users (name) VALUES ($2)
  ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name   -- the idiom that makes RETURNING answer for a row already there
  RETURNING id
)
INSERT INTO follows (follower_id, followed_id) SELECT $1, id FROM named ON CONFLICT DO NOTHING RETURNING followed_id
```

a row back means it happened, and only then does the fact go to redis. unfollow is `DELETE … RETURNING followed_id`, the same way. `ON DELETE CASCADE` on both sides: no account is deleted today, but a row that goes takes its edges with it rather than leaving them dangling, and a rename onto a free name (`ids.md`) moves that name's edges to the renamer before the free row goes. it holds the free row while it does, so a follow of that name waits and lands on the renamer. an unfollow that waited looks the name up once more, so it lands there too.

## the push

**as built:** the gateway keeps no followers. a new follow or an unfollow sends a `follows_changed` fact to the follower's own sockets, and a new follow one to the followed login too (`notifications.md`); a page that hears one reads `GET /api/following` again, except the page that made the change. when that page never got the answer to its press (no connection, or a 5xx) it reads the list again once too, and for two minutes also when its own frame comes later; the `not added` or `not removed` line goes when the list read shows the press went through. a refusal (4xx) reads nothing. the line goes away with the account, and stays when the same account gets a new name. what follows is the plan from before.

```mermaid
sequenceDiagram
  autonumber
  participant B as billy's laptop
  participant A as api
  participant D as postgres
  participant R as redis
  participant G as gateway · /events
  participant P as billy's phone

  B->>A: POST /api/users/alice/follow (cookie)
  A->>D: EXISTS · count < 500 · INSERT follows
  A->>R: XADD events type follow name billy followed alice on 1
  A-->>B: 204
  R-->>G: the tail · follow billy alice 1
  G->>G: followers[alice] += billy's sockets
  G-->>B: {"type":"follow","name":"alice","on":true}
  G-->>P: the same frame
```

the gateway already keeps a name's **watchers**, the sockets that sent `watch` for it (`events.rs`). a follower is a second kind of watcher, one the server knows about without being asked:

- **the registry** (`events.rs`) gains `followers: name → sockets` beside `watchers`, and each socket entry a `following` set beside `watching`. a frame for a name's followers goes to the union of the two, so a socket that both watches and follows alice gets it once.
- **at hello**, for a login: one `SELECT s.name FROM follows f JOIN users s ON s.id = f.followed_id WHERE f.follower_id = $1` (the gateway already asks postgres at hello, `whoami` and `is_claimed`; `whoami` now hands it the id too, `ids.md`), and the two maps are filled with the names as they are at that moment. a guest's socket follows nothing. nothing is recomputed and nothing is pushed: a follow is not a `watch`, and the words of 500 names are not what a page wants on open.
- **the `follow` fact** on the `events` stream, read by the tail like `status` (`events.rs`): for every socket whose name is the follower, add or remove the followed name in both maps, then `{"type":"follow","name":"alice","on":true}` to those sockets and those alone. the sender sees its own click come back through the server like everyone else, the chat's rule, so the phone agrees with the laptop with no side channel. a replayed entry (the ten-second replay on start) sets what is already set.
- **the `renamed` fact** (`ids.md`) re-keys the maps: `followers[billy]` becomes `followers[bobby]`, and every socket's `following` that said `billy` says `bobby`. the row the edges point at did not change; only the word the gateway files it under did. the maps are by name because the facts on the stream are (`status name alice`), and a fact must find its followers without a lookup.
- **presence is not pushed** for followed names. the following tab shows each name's word by asking http once when it opens, below.

## redis

| key | change |
|---|---|
| `events` | one more fact: `XADD events MAXLEN ~ 1000 * type follow name billy followed alice on 1` (`0` for unfollow). written by the api after the row, through `presence.rs`'s `publish` (`presence.rs`) as `publish_follow` beside `publish_status`. read by the tail. nothing else: no `following:` keys, no `followers:` sets. redis forgets on restart; the gateway reloads from postgres at every hello anyway |
| `rl:follow:name:<name>` | the churn counter, `auth::bump`, an hour |

## api

| | route | does |
|---|---|---|
| POST | `/api/users/:name/follow` | 204, also when already. 401 nobody, 400 `bad name…` / `that is you`, 403 `500 is the max. remove one`, 429 `too many changes. wait an hour` |
| POST | `/api/users/:name/unfollow` | 204, also when not. 401 nobody, 400, 429 |
| GET | `/api/following` | the login's: `[{ name, verified, avatar, bio, presence, followed_at, mutual }]`, online first, then do not disturb, offline, and newest follow first inside a word. `mutual`: they follow this login back. 401 nobody |
| GET | `/api/followers` | *not built yet.* the login's: `[{ name, verified, avatar, followed_at, mutual }]`, newest first, 100 at a time, `?before=<followed_at>` for the next 100. 401 nobody |
| GET | `/api/people` | `[{ name, verified, avatar, bio, presence, following }]`: everyone with a row, online first (then do not disturb, offline), accounts before free names, the newest change first, 100 at most of the 300 newest rows. for nobody too |
| GET | `/api/search?q=` | `[{ name, verified, avatar, bio, presence, following }]`: every row whose name holds the letters, or starts with them under three letters (`LIKE` on the trigram index, `_` escaped so it is a letter and not a wildcard), the exact name first, then the ones starting with the letters, accounts before free names, 20 at most. letters outside the name rule are dropped; nothing left is `[]`. for nobody too, `following` false. 429 `too many searches. wait a minute` past 180 a minute from one ip |

changed:

| | route | now |
|---|---|---|
| GET | `/api/users/:name` | + `followers` (the count) and `following` (does the asking login follow it; false for nobody); `follows_you` (does it follow the asking login; false for nobody) and `joined_at` (an account's `created_at`, null for a free name), which the person card used to show; the socials tab says `joined_at` (`socials.md`) |
| ws | `/events` | the server → client frame `follow`, above. no new client → server frame: a follow is http, `status.md`'s one-writer rule |

every route takes a **name** in the path and the pages only ever see names: the api resolves the name to its row id on the way in (`SELECT id FROM users WHERE name = $1`, or the bare-row insert above) and joins the id back to a name on the way out. the ids stay in the database, `ids.md`'s rule.

`GET /api/following`'s `presence` for n names in one round trip past the list, not 2n: the list's `SELECT` carries each row's `status` (it joins `users` anyway), then one pipelined `ZCOUNT seen:<name>` per name (`words`, `follows.rs`). `/api/search` and `/api/people` take the same path.

## pages

- **the user modal**: a `following` tab between `groups` and `security` in the `you` group (`USER_TABS`, `user-modal-atoms.ts`). two lists: `following` (`N following`; the square and the word of each name; `unfollow` on each row) and `followers` (`N followers`; `follow back` where not `mutual`, the word `mutual` where it is; `more` for the next 100). the profile tab's card gets the count beside its `✓`. nobody sees `follow people and they show up here` and the pointer to security.
- **atoms**: `follow-atoms.ts`: `followsAtom`, the `Set` of names the login follows, from `GET /api/following` once per page load, `undefined` until it answers, emptied by `forgetMe`, added to and removed from by the `follow` frame. `events.ts`'s dispatch gains the `follow` frame.
- **no browser `Notification`s.** the frame is in the page; a browser that is closed hears nothing. below.

## cost

one row per follow, about a hundred bytes with both indexes. one `XADD` per follow or unfollow, read by every gateway process, applied to the follower's sockets only. at hello, one `SELECT` of at most 500 rows for a login, nothing for a guest. on every profile read, one index-only `count(*)` and one primary-key probe. nothing new runs.

## tests

`test/follows.js`, after `presence` (it needs the push). two logins, `fan<run>` and `star<run>`, and nobody.

1. nobody: `POST /api/users/star/follow` 401; `GET /api/following` 401; `GET /api/users/star` carries `followers: 0, following: false`.
2. fan follows star: 204; twice 204; `GET /api/users/star` as fan says `followers: 1, following: true`, as nobody `followers: 1, following: false`; self 400; a bad name 400.
3. `GET /api/following` as fan lists star with a `presence`; `GET /api/followers` as star lists fan, `mutual: false`; star follows fan: `mutual: true` both ways.
4. a free name: fan follows `free<run>` (no row before) → 204 and it is in the list, while `GET /api/users/free…` stays 404 `no such user`.
5. two tabs: fan unfollows in one; the other's follow button reads `follow` within 3s (the frame, not a poll). `followers: 0`.
6. the cap: locally, 500 rows for a throwaway login straight into postgres (`docker compose exec database psql`), and the 501st follow is 403. off-box `SKIP`, the `errors.js` way.
7. the tab: `#you` → `#tab-following`: `1 following`, `unfollow` on a row removes it, `follow back` on a follower row.
8. a rename (`ids.md`): star changes its name; fan's `GET /api/following` lists the new name, `GET /api/users/<new>` says `followers: 1, following: true`, and fan's open tab gets the `renamed` frame, so its `followsAtom` says the new name with no reload.
9. cleanup: unfollow everything, `online`.

## code

- needs `ids.md` phase 1 (`users.id`) and the `Account` in `Me` from its phase 2 (`me.id` is the follower). it can ship before the rename itself.
- `api/src/follows.rs`, new: the four routes, `is_following`, `followers_count`, the two list queries, the churn counter. about 250 lines.
- `api/migrations/0001-baseline.sql`: the table. `api/src/main.rs`: the merge, the two fields on `get_user`.
- `api/src/presence.rs`: `publish_follow`. `api/src/events.rs`: the `followers` map and the `following` set, the load at hello, the `follow` fact in the tail, the re-key on `renamed`. about 90 lines.
- `frontend/src/infra/atoms/follow-atoms.ts`, `shared-components/FollowButton.tsx`, `user-modal/FollowingTab.tsx`; `api.ts` (`follow`, `unfollow`, `following`, `followers`, the three fields), `frames.ts` (the `follow` frame), `events.ts` (the dispatch), `user-modal-atoms.ts` (the tab). about 400 lines.
- `test/follows.js`. `docs/README.md`'s line. when it ships: `spec.md`'s api and tests tables, `status.md`'s phase 7 loses its first item, `accounts.md`'s `/events` row gains the `follow` frame.

## not this

- **a graph database, redis sets, an array column, a counter column.** the short answer, above.
- **a follow as a server-side `watch`.** the following tab would get presence words pushed for free. but `watch` recomputes and pushes a word per name (`events.rs`): 500 round trips at every hello, and the recheck (`events.rs`) does them again every 30s for every followed name of every connected login. the words come over http when the list is looked at.
- **the follow over the socket.** two writers of the table and a write-failure story on the socket. `status.md`'s argument, unchanged: http writes, the socket tells.
- **a `friends` table.** two rows already say it. a third table is a cache of a join, and a cache has to be kept right.
- **a `notifications` table, an inbox.** a toast is a frame that was on screen or was not. the moment there is a list of missed ones there is read state, a cap, a sweep and a page. maybe later. *built since, as `notifications.md`: the list you can open later was asked for, so the read state is a column, the cap is 30, the sweep is one statement on every write, and there is no page. the toast is still not built; the bell's number is the sign.*

## not here

- blocks (alice refusing billy's follow). the natural sibling: an edge table of the same shape, `blocks`, checked at follow and at the chat hello. a feature of its own.
- friend requests, approval, private accounts. a follow is one way by design; an approval is a different thing, a request with a state.
- browser notifications (`Notification`, web push with a service worker and vapid keys), email. the inbox is in the page.
- follower-only chat, follow goals, follow age on chat lines.
- recommendations, "who to follow", counts on home cards.

## open questions

1. **lists private, counts public?** the recommendation above, `groups.md`'s rule. the other way: a public followers page per name, the old twitch shape.
2. **follow free names?** the one rule says yes. the smaller feature: claimed names only, so a follow always has a person behind it. (recommendation: the one rule, as everywhere else.)
3. **where the toasts sit.** top right is the inspector's default spot too (`status.md`). (recommendation: top right; the inspector is draggable and the toasts are gone in 20s.)
4. **500.** a number. twitch has none; a limit nobody hits costs nothing and bounds the hello. (recommendation: keep, raise when asked.)
