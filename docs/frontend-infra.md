# frontend/src/infra

the header comment of each file in `frontend/src/infra`, moved here when the source lost its comments (`.cursor/rules/no-comments.mdc`). what a file does now is the code; these say what it was written for and the reasons behind it at the time of the move, so check them against the code before you trust a detail.

## `about.ts`

The about tab's page (docs/about.md), the parts that are not the tab itself (About.tsx):
the rules for a link, and the cleaning of a text block's html. A text
block is a fragment of a few tags, never html from a string: the tab parses it and draws each
tag it allows as its element. A picture, a clip and a track are objects the owner put up;
the page names them by id. Scripts have no door: there is no block that takes one.

## `about-shape.ts`, `about-slots.ts`

The few constants and checks of an about page that `api.ts` and `about-kept.ts` need, so every page loads them.
They import only types: `about-blocks.ts` and `markdown.ts` are 16 KB compressed that only the about page, its editor
and the news need (`tests/first-load-about-code.test.ts`).

## `api.ts`

The json api behind /api. Same origin, so the dev server and caddy both forward it.

## `ask-beside.ts`

What a first ask does when nothing comes back (`askBeside`, the `beside` option of `request`). It is never
cut for being slow. After 20 s without one byte a second ask goes out beside it with `no-store`, because
Chromium holds a second ask for the same address back behind the first one. The first to send a byte wins and
the other is ended. From then on, and after the second ask went out, 30 s of silence end it with `NoAnswer`,
which react-query does not try again by itself: the wait between asks is `ask-again.ts`'s, so an api that is
away gets at most 2 asks a minute for each question.

A `Stay` says whether somebody still waits for the answer. Left before the 20 s, no second ask is sent and
the first is ended at 20 s; left later, both end at once. When the account changes while two asks are out, both
end and the question is asked anew. Answers shared by several lists (`/api/board-threads`) end when the last
of them is left (`join`).

An ask for older news in the news window (`app/home/news-pages.ts`) has a `Stay` of its own: silence ends it, and the
last row says so with `try again`.

## `upload-limit.ts`

When an upload is given up: on the board (`uploadInTime` in api.ts: pictures, files and voice messages) and in chat
(`uploadToChat`: pictures, videos and voice messages; in a private chat `put` in `shield/media.ts`, for the check and
for the locked file), and for the pictures of a person and a group and its emotes (`uploadPicture`: it ends as a failed upload with `could not reach the server`). While it is being sent, 45 s without progress end it: the api drops an upload after 30 s of
silence. After the last byte it waits 180 s for the answer: Cloudflare gives up at 125 s, and a browser says "all
sent" some seconds before the bytes are out. "All sent" is read from the progress itself, since Firefox fires the
upload's own `load` only with the answer. Progress of one upload also counts for the others in the tab, which may be
queued behind it on the same line. A timer that fires more than 5 s late means the device slept, so the wait starts
again. An upload that is given up is aborted and ends with `NoAnswer`. The server may still have saved it, so nothing
sends it again until the person does (`upload-once.ts`). A 524 ends it the same way, and is still reported:
Cloudflare says with it that the server took the request and did not answer in time. Every other error may be sent
again: 522 and 523 (and a 504 from caddy) mean the server was not reached, 520 that the connection broke or the
answer made no sense, like any lost connection.

In chat both end as a failed upload, with the words and the retry of a lost connection, and a private file never goes
up unlocked instead. Taking a file out of the box ends the wait of a send that was pressed with it: what is left goes
out at once.

## `ask-until-answered.ts`

The first load of a page that is read once: `/profile/<name>` and `/about-me/<name>`. An ask that
fails (cut, 429, 5xx) shows `could not load this page` and is asked again by `ask-again.ts`, at the
pace a group page has: a growing wait with some chance in it (30 s at most), at once when the link,
the network or the focus is back, and never from a hidden page. The words stay on screen until an
answer is in. Any other refusal, a name nobody has included, is an answer. Leaving the page, another
name and `try again` end the asks and drop the answer of one that is running. A second ask is given
up after 30 s without a byte (`untilSilent`, api.ts), never for being long, so a big page on a slow line
arrives, and only the first failure is reported. When the page is in, the bars ask for the
name's card once more if that had failed too. A published page is the same for every login, so
signing in or out changes nothing here.

The profile popup asks for its card and for the page under it the same way. There only a cut or a 5xx
is asked again (the `worth` argument), and a card that is already on screen stays when a later ask
fails.

## `first-load.ts`

The first load of a react-query query, once its own quick tries are used up. A query with
`meta: comesBack()` that has nothing to show and failed for want of an answer or with a 5xx is asked
again by `ask-again.ts`, at the same pace as above, for as long as something on screen reads it.
Every other answer (404, 403, 429) ends it. Queries with the same `comesBack('<name>')` wait
together and are asked in one go. React-query drops the error the moment it asks again, so the
failure is held here: `useFirstLoad(key, refetch)` gives it to the page, whose words and button stay
until an answer is in, and gives the button its `retry`, which drops the quiet ask that is running
and shows the loading look. A quiet ask is one request, not reported and given up after 30 s without a byte; the
query's function passes `loadOptions(key)` on for that, which also puts a second ask beside a first one
that stays silent (`ask-beside.ts`). A query with data never gets here, unless its meta is
`refreshComesBack()`: then a failed refetch is asked again the same way while the old data stays on
screen, and only an answer ends it, not a `setQueryData` in between. Only `exploreQuery` uses that.
Used by the news on home and in their window, and everything `app/board/data.ts` loads for a page:
the boards, thread lists, archives, threads and the new posts on home, which wait together. A round
for the lists of all boards is one ask to `/api/board-threads` and, if that fails, one board's own
list to tell an outage from a broken shared answer, so it costs two asks and not one per board.
The groups come back the same way, signed in or not: the groups page and the phone home read one
`exploreQuery` (`groups-atoms.ts`), also after a failed refresh, the trending groups on home
`trendingQuery` (`home-atoms.ts`).
Your friend requests (`use-asks.ts`), favorites (`favorites.ts`) and the posts of a thread that are yours
(`useMine`) come back the same way while you are signed in, and your hidden words and boards
(`useFilters`) and your own threads (`my-threads.ts`) in the round of the boards. React-query keeps the
options of a query's last reader, so every reader of a key passes the same function and `meta`: one with
`skipToken` or without `meta` ends the asks of all. Threads that have nothing on the page yet wait there for the
words' answer, at most `FILTERS_WAIT_MS` (`afterWords` in `board/data.ts`). A visitor's do not, so an outage costs a signed out page nothing more; they are asked for
on the next return to the tab. All but the friend requests pass `quietAgain(key)` or `quietly()` on
instead of `loadOptions(key)`: a repeat is quiet, and a silent first ask gets no second one beside it.

## `last-copy.ts`

A small saved copy of an answer, for the first paint of the next page. `lastCopy({ name, most, now, slim, open, from })` keeps it in
localStorage under `last:<name>` as `<version> <time> <json>`.

- `slim` picks the fields to keep, `most` is the longest text: a longer one is cut to a smaller share of the rows, and not kept
  if that does not fit either. `open` checks what was read. A copy that is broken, from another version or older than a day is removed.
- It is read once, when it is first asked for, and saved a few seconds after a change while the page is idle, or at once when the
  page is hidden or left. A tab with an older answer never writes over a newer copy.
- `from` names the queries whose answers it follows. `patch` changes the copy itself, for live frames.
- Closed or full storage: there is no copy and the page loads as without one.

Change `VERSION` when the shape of a copy changes.

## `last-who.ts`

Who used this browser last: id, name, picture version, the joined trending groups and the favorites. It counts only while `login-mark.ts` says that nobody
logged in or out since, it is removed when the account is left, and an ask that failed never writes it. `lastWho()` is for the time
before `/api/me` has answered: the account corner, the recent threads, the favorites and the joined marks. Nothing is asked or sent with it.

## `atoms/auth-atoms.ts`

Who is logged in. The cookie is httponly, so the page never sees it; it asks
/api/me once and remembers the answer. Nobody has to log in: without an
account you are the name in `nickAtom` (localstorage), see chat-atoms.

## `atoms/chat-atoms.ts`

The text chat in a server's channels. A room is one websocket at /chat/<server>/*, every
channel's lines on the one socket, each tagged with its channel, so the room page switches
channels on screen (`showChannel`) and opens nothing. The lines of the channels not on screen
wait on a shelf; the api's last lines of every channel seed it (`seedChannels`), and the
socket is told the newest id it has per channel (`since`) so nothing falls between the two.
See docs/chat.md and docs/groups.md.

Every room is a `ChatRoom` of its own, kept by its key (`chatRoomFor`): `<server>/*`. Its
lines, its draft, its socket, its shelf and its scroll are its own, so two panels on two rooms
at once each show their own lines and send to their own room. Panels join and leave a room
(`join` hands back the leave); the room closes `LEAVE_MS` after its last panel went, and two
panels on one room share it: one socket, one list of lines, no line twice.

## `atoms/chat-layout-atoms.ts`

Where this browser left the friends' chat window (FriendChat.tsx), kept over a refresh: where
it was dragged and how big, whether it was on screen and which tab it showed. One versioned
key; nothing said in a chat is in it. Whatever localstorage holds is read through a check: a
box that is not four finite numbers is the default place, and the window pulls a kept box
back on screen itself (`fitted`), so a smaller window than the one it was left in never hides
a chat.

## `atoms/crop-atoms.ts`

The crop dialog's one request: the file somebody picked and what the upload wants of it.
`cropPicture` is the whole exchange for the actions that save a picture: it opens the dialog
(CropDialog.tsx, mounted by the Shell) and answers with the bytes to send, or null when the
dialog was closed without. The action sets its own `saving` after that, so the status line
stays quiet while the dialog is open. It answers null too when the account changes (`onAccountLeft`).

## `atoms/dm-atoms.ts`

Direct messages with friends (docs/dms.md): the threads the login is in, their lines, and
the window that shows them (FriendChat.tsx). The api keeps the lines; this module asks for
them a page at a time, sends new ones over http, hears them come back on the events socket
(to every device of both sides, so a line sent here lands in your other tabs too), and
counts what is new. One window, a tab per friend down its side; it hides and shows with
its tabs kept, and with no tab shown it offers the friends to pick from. A thread is
searched over http too (`searchDm`), and a hit is put in view by loading the pages back to
it (`openDmLine`). Same shape as the other atom modules: atoms for what renders, action
functions for every transition.

## `atoms/follow-atoms.ts`

Who the login follows (docs/follows.md), and the panel in the corner that shows them. The
list comes from `GET /api/following` each time the panel opens, so the words beside the names
(online, offline) are fresh; a follow or an unfollow changes the list at once and
asks again behind it. A `follow` notification, a `follows_changed` frame (docs/notifications.md: it comes
with no notification too, and for a follow or an unfollow made on another page or device of this login), and a connection that comes back, reads the list
too (`catchUpFollowing`), so a friend who accepts is a friend on the open page: a second later,
since accepting writes the two follows one after the other, once for however many notices came
in that second, and after any ask already under way. The friend requests are read again with it only
while a request you sent is in the list on screen (`sentAsksChangedSoon`, `ask-atoms.ts`): the friends
panel keeps that list in use on every page, so a follow alone must not read it. Search goes to `GET /api/search` a beat after the last letter
(`setSearchQuery`), and what it answered is kept a short while, so letters it has seen, or
more letters than an answer that was complete, are shown without asking. What the person
card needs past what its row holds (a chat line's speaker: the word and the status) comes
from `GET /api/users/:name` when a card shows, kept a short while per name. An ask for the list
or a search is never cut for being slow: 20 s without a byte put a second ask beside the first (`ask-beside.ts`),
and 30 s of silence end it. A list that a follow, a sign-in or a sign-out overtakes is ended at once, so its download
does not hold up the next one. One that fails (silence, cut, 429, 5xx) is not an answer: `ask-again.ts` asks again, five tries in
all with growing waits, never from a hidden page, for letters that changed or for an account that
left, and once more when the connection, the network or the focus is back. Until the list is known a
phone profile keeps the loading shape of its two buttons, and a search says `searching`, then
`could not load` with `try again` when the tries ran out, an ask ended in silence or the api said to wait. The list
says so after 10 s without an answer (`SLOW_MS`), while its ask goes on, and stops saying so when an answer starts
to arrive. `try again` there (`retryFollowing`) ends an ask that has had no answer yet and asks anew at once; one that
is arriving is kept. Everything else (`loadFollowing`) joins the ask under way. A list asked for
before the login changed, in this tab or another, is dropped. A guest
follows too, in this browser alone (the last part of this file): the names are kept here,
localstorage like the nick, and told to nobody, and how each of them is comes from that
same profile read, a name each.

## `atoms/groups-atoms.ts`

Groups: the list from `GET /api/groups`, which of them are mine, and the actions on them.
See docs/groups.md. The user modal's groups tab edits them and the profile tab shows mine;
the sidebar lists the ones I am in as servers (`GET /api/explore`'s `yours`, which has each
one's picture) and its search box finds those and the public ones
(`discover`). The chat needs little from here: the server puts each
speaker's badges on the line itself, and a badge only reads the freshest picture version
from these (`groupIconsAtom`). Same shape as the other atom modules: atoms for what
renders, action functions to change it.

The groups page (`loadExplore`) and the sidebar (`loadServers`) share one `GET /api/explore` on
load: whoever is second joins the request under way, or takes an answer under 10s old
(`SERVERS_FRESH_MS`). Opening the page again, a return to the tab and a reconnect ask as before.
An answer is shared only while nothing changed since it was asked for (`exploreMark`): the account
shown, whether it is sure who is here, `login-mark` and `groups-mark` (any tab), a group write from
this tab (`onGroupEdit`, api.ts) and the room on screen. A request under way when one of these
changes is asked again before anyone sees its answer, or dropped if the account changed.

Two of these only mean the answer may be old: the live link opening again (`exploreDoubts`) and the
room on screen changing (`exploreStirs`). While the sidebar has no list yet, such an answer is shown
and the new one replaces it, so a link that keeps dropping never holds the first list back. For a room
that changed, the list is asked for once more and that answer is taken, however often the room changes
meanwhile, so a busy group on a slow line does not keep the sidebar asking.

An ask for either list (`loadServers`, `loadGroups`) that fails (cut, 429, 5xx) is asked again until one
lands, first load or refresh, with the growing wait of `ask-again.ts` (30 s at most, some chance in it),
at once when you come back to the page, and never from a hidden or signed out page. An ask without an
answer for 10 s (`SLOW_MS`) counts as failed too: later asks no longer wait for it, but its answer is still
taken when nothing newer has landed, and then the ask made in its place is not repeated. An ask made
again ends after 30 s without a byte, so asks that hang do not pile up, and skips the browser's cache (`no-store`),
where Chromium would hold it behind the hanging one for the same address for 20 s. Any other 4xx is an answer. Nothing is shown
while it is unsure who is here. A mute or star pressed while a list is on its way stays on it, as in the
room (`own-marks.ts`).

When the live link opens again, `catchUp` in `groups-atoms.ts` asks for
`/api/explore` and `/api/groups` once each, so a group joined, left or deleted meanwhile is right in
the sidebar. The first time it opens it does so only when the lists were first asked for more than 3 s
before (`LISTS_OLD_MS`), so a normal load asks once. It waits a random part of `CHECK_SPREAD_MS` (3 s)
first, so pages that come back together after a deploy spread out. A list read since the link opened is
not asked for again, a failed answer changes nothing on the page, and an answer for another account is
dropped.

Both lists follow the socket too. `left` and `banned` about me take the group out and ask again,
`joined` about me asks again, and `deleted` only takes the group out: everyone who was in it hears
that at the same moment, so it asks for nothing.

The same events change `groupsAtom`, the list your own badge comes from (`heardSince`): a group you
left or that is gone stops being yours at once, and one you joined is added from the `/api/explore`
answer above. They are played again over a `/api/groups` answer asked for before them.

A first `/api/explore` that stays silent gets a second ask beside it (`ask-beside.ts`), and when a newer ask lands
the older ones end and take its answer, so the groups page does not wait for them.

## `atoms/home-atoms.ts`

The home page's groups: `homeGroups` takes the trending groups asked for on the press
(`home:trending`, prefetch.ts), else asks `GET /api/groups/trending` itself.
`mine` in the answer is for whoever asked, so when `meAtom` changes the running request is
cancelled, `mine` is cleared on the cached groups and the list is asked for again. The list
stays on screen meanwhile. A rename does the same: at that moment it looks like another
account logging in.
`useTrending` gives the answer, or the saved copy until there is one.
It is asked again every minute, and on a return to the tab only as `tab-return.ts` says. An ask that stays silent
gets a second one beside it (`ask-beside.ts`).

## `atoms/inspector-atoms.ts`

The messages inspector: the frames this browser sent and received, on the sockets
(`/events`, `/chat/<server>/*`, `/rt`), the last 1000 in a ring, with a filter. The ring is a
module handle (frames.ts), never an atom; `framesTickAtom` says it changed, once per frame
of animation, and the panel reads the ring directly. Where the events worker holds the
socket it also holds the ring (every tab sees the same 1000, a tab opened later gets
history); this tab mirrors it. Without a worker the ring here is the one. See docs/status.md.

## `atoms/notification-atoms.ts`

The login's inbox (docs/notifications.md): the last 30 things that happened to them, unread
ones before read ones, as the api keeps them. Someone followed them, a friend wrote, someone wrote in a channel of a group
they are in. The list comes from `GET /api/notifications` once
the login is known; new rows arrive on the events socket (to every device of the login, so a
phone and a laptop hold the same list); opening the bell's list reads everything on it, here
and through the api, which tells the other devices. A channel's row is read by having the
channel on screen, the way a friend's is by the thread. Which kinds are kept is the account's,
saved through the api from the user modal's notifications tab. A click reads the server's
settings and changes only that kind, so a save from another page is not turned back on. Same
shape as the other atom modules: atoms for what renders, action functions for every transition.

## `atoms/presence-atoms.ts`

Presence: the word next to a name (`offline`, `online`, `dnd`) and the choice
behind mine (`online`, `dnd`, `invisible`). The words arrive on the events socket
(events.ts): `me` for my own, `presence` for the names the page watches. The choice goes
out as an http PUT; its answer comes back on the socket to every tab and device, so nothing
here guesses. A refused choice goes back to the last one the server is known to have. Same shape as the other atom modules. See docs/status.md.

## `atoms/profile-atoms.ts`

My profile, from anywhere: the status (one line beside the name; `bio` on the wire, since
`status` is the presence choice's word, docs/status.md), and the picture. Read under
the name I am (`myNameAtom`: the login, else the nick lowercased), written only while logged
in. The user modal's profile tab edits them and the corner panel shows the picture.
A read that fails (cut, 429, 5xx) is made again by `ask-again.ts`, at the pace of the message list
(docs/dms.md), and one that is older than a save made meanwhile is thrown away and made again.
One save of the status is out at a time: a save asked for meanwhile waits for the answer and then sends what the
field holds, if that differs, so an older save never lands on a newer one, here or on the server. A save without an
answer is given up after 20 seconds, so it does not hold the newest words back. The words last refused are kept: they are not sent again until they
change, settings is opened again, or the person leaves with words the closed notice was not about (`keepMyBio`,
`closeBioNotice`). After a lost answer or a 5xx the server may hold those words (`bioLost`), so typing the old ones back writes them again. A read
that brings such words brings the own save, not a change made elsewhere. A plain refusal says they were not stored.
The server trims a status and makes one space of several. That answer never goes into the field while the cursor is in it
(`holdMyBio`, `letGoOfMyBio`): `one `, a pause and `day` stay `one day`. The words last sent count as saved as well as the ones
the server made of them, so a space alone starts no second save and no notice. The field shows what is saved once it is left;
another tab or window is not leaving.
A status is one line: pasted or dropped line breaks become a space, several in a row one space. The field is written again for
that, which puts the cursor at the end, so `putInOneLine` sets it back behind what was put in (`bioInOneLine` counts where that is).
A rewritten field has no undo for the paste, in Chromium and in WebKit: undo leaves the words and the cursor as they are.
The field shows the saved status and changes only by what the person types, so words nobody typed are never sent. The profile
is read when settings opens and when the field is pressed (`lookAtMyBio`). When that read brings another status (`bioArrives`),
because it was changed on another device or in another tab, an untouched field takes it, also under a resting cursor, which then
stands at its end. While text in the field is picked, its words and the pick stay, so the next key still does what it would have
done (`bioPicked` reads the pick from the field itself, when the words come; a button or finger still down in it counts as one). The
end of a pick is heard on the document (`selectionchange`, `PRESS_ENDS`; a right click on a Mac has no `pointerup`): the `onSelect` of React misses a press inside the pick in
WebKit and a drag that comes back to where it began. Once the pick ends with nothing typed (`takeNewerBio`), or the field is left,
the newest status is there and nothing is sent. Words typed and not saved yet stay, and the next save is theirs. Words typed and
saved in the same visit stay while the cursor is in the field (`bioOutdated`); once it is left the newer status is there. A
status typed over before the read has answered wins over the newer one. Until the first read has answered, for a page just
loaded or another account, the field is shut (`profileBioWaitsAtom`) and shows a grey bar; after ten seconds it offers to try again, and the page also asks
again by itself after a failure. A rename keeps the status in the field, since it is the same person's.
Words that were refused and are still not saved wait in the field, so the refusal is told again each time settings is opened,
once the read that this opening starts has answered (`openMyBio` keeps it in `bioUntold`, `tellMyBio` tells it). Nothing is
shown or said before: a save answered with an error may have been stored, and then nothing is told at all. It is told when the
read fails, brings other words or has not answered after ten seconds. Settings or the tab closed before that (`closeMyBio`)
tells nothing and leaves it to the next opening. Words typed over it, or a save asked for meanwhile, take its place. It does
not send them: that could write over a status changed elsewhere without a press. Pressing into the field and leaving it sends
them. Another settings tab and back tells nothing (`bioTellsAgain`). When the read finds on the server what the field holds,
tidied the way `clean_bio` does it, the notice goes. No lost save counts any more then, unless the cursor is in the field: a
read can be older than a save that answered 503, so old words typed back are still sent. A read asked for before a save was
lost is thrown away and made again, like one older than a save that went through.

## `atoms/profile-refusals.ts`

Who tells a refused save of the links, the username, the presence or the picture. While the profile part of settings is up
(`profileTabUp`) it tells it itself, from the note of that save. Once it is gone the note moves here (`tellIfTabGone`), and
so does a refusal of links whose editor is gone (`tellLate`); the shell tells it (`ProfileNotices.tsx`), one notice for each
kind of save, so opening settings again says nothing a second time. Leaving the account empties it. Only a save that was
itself refused, by the account that asked, moves its note. A status picked on the profile page is told by that page, or
here once the person has left it. While the profile part of settings is up (`settingsTells`) the page leaves it to settings,
so the two never tell the same refusal. `startSave` counts the saves of each kind: only a refusal of the newest one is told
(`refused`), an older one says nothing and moves nothing, and a notice that is up goes when a later save goes through
(`saved`), on the profile page too (`standingAtom`). The bio needs none of this, its saves go out one after another. The presence goes out one save at a time too (`setPresenceChoice`):
a pick made meanwhile waits for the answer, so the last pick wins on the server, and one that a newer pick has passed is never sent.
Until the last pick is answered it stays marked, also when the socket tells an older one (`identifiedAs`). An answer is not put over
a choice the socket told after that pick was sent, as when another tab picked meanwhile; the socket telling the answer of the pick
before is no news. A waiting pick is dropped
when the account is left. These saves end with "no answer" after 20 seconds, a rename after two minutes: the server
may work that long on one. An uploaded picture keeps the limits of `upload-limit.ts`.

## `atoms/socials-atoms.ts`

My links, saved and on their way, outside the settings window, so closing and opening it loses neither. `saveMySocials` sends one
save at a time for each account: a second one waits for the first answer, so the newest links win on the server too, also when
the account was left and is back. The links of another account do not wait for it. A save leaves
the line once it has ended. Until the answer `sendingSocialsAtom` holds the newest links that were sent, and settings shows them,
as it does with the bio and the presence.
`savedSocialsAtom` holds the newest links I was given, by name: settings, the profile page and the card show what a save kept at
once, until a later read brings other ones (`newest.ts` below). A rename moves it to the new name. A refusal of older links is not told while
newer ones wait, since those are told by their own answer. Leaving the account drops a save that has not gone out yet, also while
the newest links are read for it.

The api replaces the whole list, so a save reads the newest links first, at its turn (`newestUser`, given up after 10 seconds), and
lays over them only what was done in this editor (`mergeSocials`, below). When that gives the newest links again, nothing is sent,
unless the save before failed and is not stored: then they are sent, so that one does not stand when it is stored late.
When they cannot be read, nothing is sent either and the save is refused. A `Ground` is the list the changes of an editor
count from: the links it opened on, and the words of a save once that save has landed. An editor opened on links that are still on
their way shares the ground of that save (`groundOf`).

A save that failed may have been stored all the same, and the next read tells (`hasLanded`). It counts as stored only when that read
shows all the press sent: the layout, the size, each link it changed in exactly the count sent, and the order when it moved
links. Then its words are the ground. In every other case the next press sends, and a refusal is told. So a link another device
added too never hides a size that did not arrive. What the read does show of that save joins the ground (`groundAfter`), so a link that arrived
and is then removed here goes, even when the other device has changed the size since. A sent link that is not there by all its words is looked
for by its address, since the other device may have given it another name. Before that every link that stood already takes its own, also one renamed
or moved to another address, so a second link with the same address is not taken for the first. When a link changed or removed here still
stands as it was, that save was not stored, and nothing is looked for by address. A sent link whose address was changed there stays
beside the new one, because the same name alone does not make two links one. A layout or size picked
after the lost press always counts, also when it is the one the editor opened on.

## `socials-merge.ts`

`mergeSocials(base, mine, newest)`: what was added, removed, changed or moved between `base` and `mine`, done to `newest`. Rows of an
editor carry a number, so a row stays the same one through typing and moving. The server's list has no such number, so a link is found
there by all its words, then by its address, then by its place between its neighbours when kind and label (and, for a `web` link without one, the site) still fit.

- changed on both sides: this editor wins for that link. changed here and removed there, or
  taken there for quite another link: it stays, as changed here, beside the other one.
- removed here: gone, also when only its label was changed there. a link there with another address counts as a new one and stays.
- the same link added on both sides is kept once. new links go behind those of the other device, or behind the row they follow.
- the order is the newest list's, unless rows were moved here. layout and size are the newest list's, unless changed here.

## `newest.ts`, `own-reads.ts`

A window never ends on an older value of my own links, bio or picture than one it has shown. `newestOf` keeps one value.

The answers with my profile carry `rev`, a count of the changes of bio, picture and links of that account (`users.profile_rev`, raised by the
same statement as the change). The public profile may be read from a copy of the database that lags, so a read asked later can be older.

- an answer with a lower `rev` than one already heard is dropped, whenever it was asked. it is no reason to ask more.
- one with a higher `rev` is taken, also when it was asked earlier. A save's answer has its own: a read from before the save is dropped.
- a links save counts from the links shown when its read brings a lower `rev` than theirs (`orNewer`), so it does not write older ones back.
- counts of two accounts say nothing about each other: a login starts afresh, and links of an account this tab had before go without `rev`.
- `rev` orders bio, picture and links only. Followers, presence, the badge and `has_page` are not counted by it.

An older api sends no `rev`, and a save by one leaves it as it was. For an answer without one, or two with the same and other words, what counts
is which requests were out together:

- a read asked after another one was answered, or after a save was answered, is newer and takes its place, so a change made on
  another device shows.
- two reads that were out at the same time and bring different values: neither the moment they were asked nor the moment they
  were answered tells which one the server read later. What is shown stays, and the profile is asked once more (`readAgain` in
  `profile-atoms.ts`); that answer was asked last, so it counts. Links, bio and picture of one answer share that one read, and a
  value that is being asked again is not asked a second time for the same pair. Another read that was out beside it and differs from it is one more pair. Nothing is asked by the clock.
  A value that was held back like this and was known when a save went out counts as a former one for that save.
- two reads out together that bring the same settle it: nothing is asked.
- when that extra read ends without an answer, the next answer is judged as if there had been no doubt. when it brings an older `rev` while another answer was held
  back meanwhile, the profile is asked once more.
- a read asked before this tab knew who is logged in counts as asked before all others. So does one asked before the file that
  listens was loaded (`socials-atoms.ts` comes later than the first read of the profile).
- links of an account this tab had before can not be asked for again, so there the read asked last counts.
- one that ran beside a save and brings neither the former value nor the saved one settles nothing: the profile is asked again.
- a save whose answer comes after such a read is not put over it, and the profile is asked again. a read of the former value
  meanwhile lets the answer show, and the profile is asked once more, since the former value may have been put back elsewhere.
- a save that may have been stored although its answer was lost ends every read asked before it (`lost`).

`askOwn(name)` is called before a request that reads my card and takes its answer: `loadMyProfile`, `askPeek` and the links of
settings. `pageOf(name, ask)` does the same around every answer that is an about page: the page, its draft, a saved draft and a
published page. `socials-atoms.ts` and `profile-atoms.ts` listen with `onOwnReads` and put what is newest in settings, the own page,
the card, the corner and the lines of open chats. For another name nothing listens, except that a page read also counts for links
this tab still holds from an account it had before.

A card is kept for 30 seconds (`askPeek` in `follow-atoms.ts`). The answer that is an about page has no bio, so a visit to my own page reads my
card anew each time, also when an earlier read of it is still out (`loadPeek(name, visit)`, from the two headers of the profile page).
Cards of other people, and my own card anywhere else, stay as they are for those 30 seconds.

## `atoms/profile-popup-atoms.ts`

The profile popup (ProfilePopup.tsx, docs/follows.md): somebody's page over the page you are
on, opened by a click on them in a group's roster or on their name in a chat, while this
browser's setting says so (settings.profilePopup, on unless turned off). Who it is about
lives here: one person at a time, and nobody while it is closed. Same shape as the user
modal's atoms. `seenPagesAtom` keeps whether each about page read in this tab had anything on
it.

## `known-page.ts`

`knownPage`: whether somebody has an about page, from what is already in hand, or undefined.
The popup takes its height from it before it opens (docs/follows.md).

## `atoms/room-atoms.ts`

A group's room (docs/groups.md), loaded once and then kept by the socket. Arriving on
`/groups/<server>` asks the api twice, in parallel: the room (`GET /api/groups/:group`:
the group, the channels, the roster and the bans this login may see) and the
last lines of every channel (`GET .../messages`, into the chat's shelf). From then on the
events socket is the only source: `watch group:<server>` brings a `group` frame for every
change (someone joined, a channel was added, a role was given…) and
this module patches the room in place. Changing channels asks nothing of anyone. The one
pull behind the push: a change about the login itself (its own membership, powers or roles)
asks the room again, since what it may see depends on them; and the socket coming back
after a gap does too, since the facts of the gap are gone. An answer is read at one moment and
lands later, so every fact heard while it is on its way is put on it again, in order, before it is
stored (`replayChanges` in `room-changes.ts`, which also holds what each fact does to a room,
`withGroupChange`). The login's own mutes and star send no fact, so `own-marks.ts` keeps each press
with the value the server last gave: an answer asked for before a press was stored keeps the press
on it, a refused press goes back to what the server has for that one channel or star, and another
account starts with none. What a fact alone cannot settle (`mustAsk`: the login's own membership, roles or
ask to join, a role's channels, a group opened or closed to an outsider, a long list in a new order)
asks the room once more after the answer landed, however many such facts came. The later pages of a
long roster (`loadMoreMembers`) and its first page in a new order (`reloadRoster`) are kept the same
way: each ask collects what is heard until it lands and puts it on its rows (`replayMembers`), and a
page asked for before the list was loaded anew is dropped. An answer older
than one that already landed, or for the account before, is dropped. A first ask for the room that
fails (cut, 429, 5xx) shows its error words and is asked again the way the lines are (below), while
nothing else for the room is running; a 4xx is an answer and is left alone. An ask for the room, first
or refresh, without an answer for 10 s counts as failed as well, with no error words; its answer is still
taken when it comes before a newer one. While it is unsure who is
logged in (`viewerUnsureAtom`) nothing is asked again and an answer to a second ask is thrown away. Once the room
is in, lines that had failed or been refused with it are asked for again. An ask for the lines that
fails (cut,
429, 5xx) is not an empty channel: the chat keeps its loading look and `ask-again.ts` asks
again, after a growing wait with some chance in it (30 s at most), at once when the
connection, the network or the focus is back, and never from a hidden page or for a group
that was left. Any other refusal is an answer. An ask that hangs is a failed one too: every
ask for lines, here and in direct messages, ends after 30 s without a byte (`linesInTime` in
`api.ts`), and the first one of a room counts as failed after 10 s without one, while its answer
may still come. The answer is read in pieces (`textInPieces`) and each piece starts both waits
again, so a slow line gets its lines however long they take. A piece for a group that was left, a
login that changed or a press that opened nothing ends the ask instead. A zstd answer shows only
whole blocks of 128 KB, so on a line under about 25 kbps it may be asked for twice; gzip, which
Cloudflare sends, comes in small pieces. The ask
for the gap after a reconnect repeats the same way. The answers are ordered by when they were
asked for (`ask` in `chat-atoms.ts`; lines asked for on the press count from the press), per
channel: a page is dropped only when a later ask has already filed lines in that channel, and an
ask that hangs is not made again only when that is so for every channel with lines. A refused ask
or an empty page files nothing. A hole left by a dropped link (`seams`) is closed by a page asked
for after the link was back; an earlier page only moves its edge. An answer that breaks off
halfway is a failed ask, for older lines and searches too. A search in a group counts only while
it is the newest one, its results were not closed, the group was not left and the login is the
same; otherwise its answer or failure changes nothing and its next piece ends the ask. A channel that comes into view while the page is open has the loading look until an
answer asked for since then is in. Same shape as the other atom
modules: atoms for what renders, module handles, action functions.

In a hidden tab the room and its lines are not asked for when the connection comes back: both are put
off (`while-hidden.ts`) and asked for once when the tab is shown, however many drops there were. The
rest of the catching up (notifications, private chats, the groups lists, follows) goes on as in a shown tab, since
the bell and the unread numbers come from it, and new lines still arrive over the socket. The groups
list also carries the room's mutes and its name, which are put on the room meanwhile (`hearOwedRoom`). The first
connection of a visit, a fact that asks for the room and a room you are in a call in are not put off.
While something is put off (`owedAtom` in `chat-atoms.ts`, `roomOwedAtom`) no notification is marked
read. The lines on screen stay readable meanwhile, also without a network; only word from the server puts a
channel's lines out of sight (`coveredAtom`) before the answers are in: a groups list that no longer has the
channel (`onlyOpen`), or a refused group. That holds when the connection is lost again. Right after a return on an
open connection a channel is also out of sight until the server has sent its `count`, which it does only for a
channel this login may read; a count the worker repeats to a tab from memory is marked `kept` and proves nothing.
After a sign in in another tab the lines are out of sight until it is known whose it is. An answer
that crosses a sign in or out is asked for again.

## `atoms/settings-atoms.ts`

The preferences this browser keeps (localstorage, like the nick): which side the you panel
sits on, which lists it shows in what order, how much room each takes and which of them are
folded, whether a room's members list is open, the shape of the lines in a chat, whether a
link asks before it opens, whether links show embeds, whether a click on somebody shows them
in a popup, the theme, the shape, and how big the pages are. Not part of the account: a
laptop and a phone can each have their own. Same shape as the other atom modules: atoms for
what renders, action functions to change it. The modal that edits them is
user-modal-atoms.ts.

## `atoms/user-modal-atoms.ts`

The user modal: the gear at the end of your line in the corner panel opens it on the tab it
was last left on (appearance, the first of this browser's tabs, the first time); a few links
around the site open it on a tab of theirs (sign up or log in on security, a guest's picture
with no name yet on profile, the gear in the notifications list on notifications, a list
switched off in the sidebar on sidebar). Which tab is open lives here, and is kept in
localstorage, so a close or a reload comes back to it.

## `atoms/voice-video.ts`

Cameras and screens in a voice call (docs/voice.md, voice/src/voice.rs). The call itself is
voice-atoms.ts's: it hands this module its peer and a way to send once the join is answered
(`startVideo`), every seats frame (`videoSeats`), an answer that is not the join's
(`takeVideoAnswer`), and the end (`stopVideo`). `stopVideo(true)`, before a rejoin, keeps a
live screen capture, and the next `startVideo` sends it again on a new line.

The page is always the one that offers, one offer at a time, so it never crosses one from
the voice server. Each offer names this page's sending video mids, `{sdp, video: {mid:
'camera' | 'screen'}}`. A camera or a screen turned on is a sendonly VP8 line (a new one the
first time, the old one after), turned off the same line inactive, and both are offered. The
others' pictures come on recvonly lines: a seats frame lists what each seat shows and the mid
that carries it, and when it lists more pictures than there are lines, lines are added and
offered. Caps are on the sender: a camera 640x360 at 24fps and 600 kbps, a screen up to
1920x1080 at 15fps and 1.5 Mbps.

## `emotes.ts`

A group's custom emotes (docs/chat.md "emotes"): discord's server emoji. In a line's words an
emote is the token `<:name:id>`; the pages draw it as its picture (`Emote.tsx`), and the box
shows it as `:name:` (`encodeEmotes` writes the token back on the way out). Who may use one is
the api's to say (emotes.rs `settle`): a token the sender may not use comes back as plain
`:name:`, and one whose emote is gone is drawn as `:name:` too.

Two lists live here. `myEmotesAtom`: every emote of every group the login is in (`GET
/api/emotes/mine`), for the composer's `:` list and the reaction picker. And what any token on
screen is (`useEmotes`): asked of `GET /api/emotes?ids=` in batches as lines arrive, so a line
from someone in a group the reader is not in still shows its emote and its group.

## `events.ts`

Presence and the pushes (docs/status.md), carried by `/rt` (docs/rt.md): a watched name is the
topic `presence:<name>`, `group:` and `board:` topics pass through as they are, and every frame
without a `topic` is handed on. This module is the one place the pages touch it: `startEvents()` once per page load, the verbs
(`watchPresence`, `unwatchPresence`, `reconnectEvents`), and `onEvents` for a module that
wants the frames (room-atoms, dm-atoms, notification-atoms). The frames themselves land in
presence-atoms.

## `file-drop.ts`

What a drag or a drop carries, with no React (`FileDrop.tsx` draws it): `isFileDrag` (files, not words or a link),
`carriesMedia` and `carriesImages` (what the drag says it holds; a drag that does not say counts), `mediaFiles` and
`imageFiles` (what a drop keeps).

`export function installDropGuard`: Run once from `main.tsx`: a file dropped where nothing takes it (logged out, a
voice channel, a page with no box) never opens in the tab, and the cursor says no. Areas that take files go first.

## `frames.ts`

The presence and push frames (docs/status.md) and the ring the inspector keeps. Pure: no
store, no react, no dom.

## `login-mark.ts`

Tells this browser's other tabs that somebody signed in or out. The mark in localstorage is a
time and a random number for the last sign-in and the last sign-out, no name. A tab hears a change
by the `storage` event, and one that slept through it compares the mark when it is shown again or
restored by the back button, before anything on the page asks again. A sign-out makes the other
tabs forget the login at once. A sign-in only makes a tab with a name ask who is signed in now
(`viewerChanged`, on `sameViewer`), so it never signs another tab out; until that is known the
private reads (`private-read.ts`) wait. The groups page follows the account the same way
(`resetOnSignChange`, `onViewerChange` in `auth-atoms.ts`). A tab that changes this way clears the kept private
message keys only while they are its own account's (`wipe(owner)`), so one that wakes late leaves
the next account's alone.

A new name is not a new account. `accountAtom` in `auth-atoms.ts` counts account changes only: it moves when
someone signs in, signs out or another account answers, and stays put when the same account is renamed, here or in
another tab. The group page and the recorder follow it, so a rename keeps the open group, the words typed and a voice
message half recorded, while another account starts afresh. `onAccountLeft` runs when an account is left: it closes the
picture windows and empties the status text and the notices. What is answered later speaks only to the account that
asked (`sameAccount`): it changes nothing on the page, moves no page and sends nothing more once that account is left.
An account waits only for its own saves: leaving frees what was busy with the one that left (the rename, the password, the
groups), so the next account can press the same button at once, and the late answer frees nothing of a save the next account
has out. A rename answered late counts only for the account id it is about. A visitor who logs in meanwhile is still the one who asked. When the page asks whether it is still the same account, it
compares ids where it knows them, so a new name it never heard of keeps everything open. A tab takes the new name from the `renamed` event itself, so
a failed `/api/me` right after it never looks like a sign-out. The open group and the open direct message chats are asked
for again behind the page (`onOwnRename`), and the lines already on screen take the new name at once.

The direct message window follows `accountAtom` too: only another account closes it (`closeAllDms`). When a friend is
renamed, the words, files, reply and recording for them move to the chat of the new name (`dmMovedAtom`, `moveDmAttach`),
or wait for that box to be empty when it already has something.

## `shield/lock-mark.ts`

Tells this browser's other tabs that private messages were locked or opened again. The mark in
localstorage (`shield-lock`) is the word `locked` or `open`, a time and a random number: no key, no
name and no text. A tab hears a change from the `storage` event, or when it is shown again or
restored by the back button. `open` is written at every unlock, also the first one in a browser,
but never over a mark this tab has not heard. It opens every tab that waits for the phrase, from the keys the browser
keeps for the same account: one closed by a lock, one loaded while the chats were locked, and one that is still
loading. Between a lock and the unlock after it the word is `opening`: an unlock
writes it before it saves the keys, and other tabs do nothing on it. `noLockSince()` tells work that takes a
while whether a lock came since it began, here or in another tab, also before the `storage` event arrives. An unlock
that began after a lock is not stopped when that lock is heard late. What is saved for private messages also asks
`allLogoutsHeard()` of `login-mark.ts`: a tab that has not heard of a sign-out yet saves nothing.

## `shield/wipe-mark.ts`

Remembers a clearing of this browser's private messages that is not done yet, so the next page load can finish it
(`shield-wiping`): a time, a random number, and `*` or the id of the account it is for. See [shield.md](shield.md).

## `shield/leave-mark.ts`

A log out whose answer the page never hears clears this device on the next visit. The press writes a mark in
localstorage (`shield-leaving`): the time and random number of the sign-in it was made in (`login-mark.ts`), no name.
The next answer of `/api/me` settles it. Nobody signed in, or a newer sign-in: the device is cleared, and private
messages of that newer sign-in wait for it. The same sign-in still valid: the log out did not go through, nothing is
cleared. The mark goes only once the clearing is done, and the clearing looks at the mark again right before it
clears, so a slow tab never clears what was unlocked since. Without a mark nothing waits.

## `frontend/src/infra/after-slide.ts`

`export function afterSlide`: says when a closing panel may be hidden: at the end of its own `transform` transition. The end of a
transition inside the panel, or of the shade beside it, is not heard. With no such transition (reduced motion, a panel already swiped
to the edge) that is at once. When the transition is broken off it follows the one that took its place, else it is over. If the end
never comes (a hidden tab) it is over a second after the start. It returns the way to let go, for a panel that is opened again.

## `drawers.ts`

Keeps the labels of the page under a phone's drawers, and closes its reaction picker and emote sheet when one opens. Labels are drawn into the body above every window (z 70), so without
this an error at the comment box lay over the account page.

`export function drawDrawer`: `SwipeDrawer` calls it for as long as it is drawn, so from the first frame of its slide in to the
last one of its slide out, also half way under a finger.

`export function keepUnderDrawers`: `Tooltip` calls it while its label is up. The label goes to z 49, right under the windows,
while a drawer is drawn over the thing it belongs to, and back when that drawer is gone. What is over what is asked of
`above` in `lines-covered.ts`: a label of the drawer itself, or of a window over it, stays on top.

`export function drawerOpens`: `SwipeDrawer` calls it each time it opens, in an effect, so its place among the windows is
settled by then, and before it takes the focus.

`export function closeUnderDrawers`: the reaction picker and the emote sheet call it while they are open. They close when a
drawer opens over the thing they belong to. One that belongs to the drawer, to a window over it or to a modal stays.

## `lift-row.ts`

Moves a held row of a vertical list under the pointer, for `useReorder` with `lift`. No React in it.

`export function liftRow`: Starts the drag. Everything is measured once here: the rows, the list, and the nearest pane that
scrolls. After that a pointer move only notes where the pointer is and asks for one frame. The frame writes the held row's
transform, and the other rows' transforms only when the place changes, so a move reads no layout. At the pane's edges the
frame goes on by itself and scrolls, faster nearer the edge, until the end of the list is in sight. `onEnd(true)` is a
drop. `onEnd(false)` is a cancelled or lost pointer, a second finger, a hidden page, or a list or pane that changed its
size, because then the measures are wrong. `stop` lets go of every listener, the frame and the size watcher, and says where
each row is drawn and where it belongs.

`export function placeOf`: The place of the held row: a neighbour is passed when the held row's edge passes its middle. The
edge and not the held row's own middle, or a tall row could never pass a short last one.

`export function landRows`: After the drop is drawn, slides each row from where it was to its place, and takes the styles away.

`export function slideReordered`: The same for an order that came back after a drop. Where the rows were is counted from the
old order and the heights of now, so nothing is measured ahead.

## `mic-level.ts`

How loud the mic is, many times a second, for a bar that moves with the voice. An
`AnalyserNode` on the mic's audio: the samples are read off it and never played (nothing is
wired to the speakers), and a call sending that same track is none the wiser.

 Below this the bar is empty: room noise, a mic left open in a quiet room. 0 dB, a full-scale signal, is the top.

## `names.ts`

 Names: lowercase letters, digits, _ and -. 1 to 32 chars. Same rule as the api (main.rs `valid_name`).

## `oauth.ts`

The login providers the pages know by name (docs/accounts.md). The api's list
(api/src/oauth.rs `PROVIDERS`) is the one that counts: `GET /api/oauth/providers` says which
are turned on, and a slug missing here still gets a button, with its slug for a label and a
plain icon (OAuthButtons.tsx `ProviderIcon`). A new provider: its entry in the api's list,
then a label here and an icon there.

## `password.ts`

The rule for a new password (signup, change), the api's `clean_new_password` in
api/src/auth.rs: nfkc first, then 8 to 128 characters with at least one number and one
symbol (anything not a letter, a number or a space). Logging in asks none of this, so a
password made before the rule still works. The api checks it again: this is the inline hint.

## `picture.ts`

A picture before it goes anywhere. Every picture the pages put up (the profile picture, a
group's icon and banner, an about block's picture) is picked as a file and then cut in
the crop dialog (CropDialog.tsx): a rectangle of the shape the upload wants sits over the
picture, is moved and scaled by hand, and what is inside it is what goes up, drawn at the
size the api wants and encoded here. So the api never decodes an image (profile.rs); it
checks the first bytes and the size, and puts the bytes in the bucket as they came.

This file is the geometry (the rectangle, kept inside the picture and in shape) and the cut
itself. The dialog draws it; `crop-atoms.ts` opens it. The rectangle can lie a hair outside the
picture (rounding, 1e-13 px). Safari's engine draws nothing from such a rectangle and the cut
comes out black, so `drawScaled` holds it inside right where it is drawn.

 A rectangle of the picture, in the picture's own pixels.

## `popover.ts`

`export const KNOWS_POPOVER`: Whether the browser knows popovers. Safari has them from 17 on, and the oldest browser of the build
is 16.4, which nothing newer runs on an iPhone 8 or X. `:popover-open` throws there in `matches`, `closest` and `querySelector`,
and `showPopover` is missing, so ask this before either. A rule of css with an unknown selector is dropped whole: never put
`:popover-open` in one list with another selector. `test/browser/old-safari.js` makes a test browser act like that one.

## `prefetch.ts`

Page data asked for on the press, not on the page (docs/spec.md "Prefetch on press"). A
`pointerdown` on a way to `/` or `/groups/<server>` asks the api for what
that page asks first as it mounts, ~100-200ms before the click and the route get there; the
page's loader takes the answer instead of asking again. One path for every way there: a link
is seen by the one listener on the document (`installPrefetch`), a button that navigates by
hand spreads `usePrefetchOnPointerDown(path)` on itself.

Each page's module says what its page asks (`onPrefetch`), beside its own loader, so the two
cannot drift. Reads: a press that goes nowhere costs one answer that is dropped after
`PREFETCH_TTL_MS`, and a `watch` of the page's topic on the events socket for as long.
Nothing written.

The topic is watched from the press, as the page would from its mount, so what the socket
says about it between the answer and the mount is not lost: a fact that makes the answer
old drops it (`drop`, the page asks again), or is kept for the page to apply on top of it
(`hold`). The socket coming back after a gap drops everything, and so does
another login: the answer was someone else's.

`bringPage(path)` loads only the code of the page at a path, through the routes' own loaders (`onBringPage` in `router.tsx`),
and ends when it is here, so a step back can wait for it with the old page on the screen.

## `report.ts`

The pages report their own failures to the api: one json line to POST /api/errors, same
origin, through sendBeacon so it still goes out of a page that is dying. The api keeps
them in the debug database and /admin shows them. See docs/debugging.md.

Nothing in here may break the page: every call swallows its own errors, the same message
is not sent twice inside 30s, and each kind has a budget per page load (20, `api` 5),
then that kind goes quiet. A render loop, or an api that is down for an hour, otherwise
produces thousands and crowds out the one crash that mattered.

## `socials.ts`

Where else to find them (docs/socials.md): the links on `/profile/<name>`, as one document the
owner replaces whole, like the bio. How the links sit (`row` or `grid`), how big, and the
links themselves: a kind from a fixed list (the icon the page draws), an http(s) url, and
words of theirs if they gave any. The api checks every field at the door; the page checks
again before it draws, whoever wrote the row (about.md's rule), and reads a kind it does not
know as `web`, so a link saved through a newer api still shows. Pure: no atoms, no dom.

## `stored-atom.ts`

`storedAtom(key, initial)` is the one way to keep a setting in localstorage. When the browser
refuses a write (storage full, or blocked), the setting still changes and holds its value in
memory until the page is closed, also when the part that shows it goes away and comes back. The
next write that works stores it again, and a value another tab stored in the meantime wins.
`tests/storage-full.test.ts` fails when a file uses `atomWithStorage` without it.

## `tab-return.ts`

When a return to the tab asks again for a list that rarely changes. Trending groups and site news
wait until the answer is 60 seconds old, the groups page until it is 10 (`refetchOnWindowFocus`).
A failed or invalidated answer is asked for again at once, and so are the two groups lists when
somebody signed in or out here since (`login-mark.ts`) or this browser made, joined, left or
deleted a group since, in any tab: `groups-mark` in localstorage is the time of the last one, and
nothing else. Opening a page, a reconnect and a change of account ask as they always did.

## `theme.ts`

The palette: the twelve colours globals.css holds as rgb triplets (so tailwind can add alpha),
the presets, and the derivation that turns a background and an accent of someone's choosing
into all twelve, readable. No dependencies. Mixing is done in oklab (a straight line there is
what "a little toward the text" should mean; near-greys have no hue to arc through), contrast
is wcag 2's ratio. Every function is total: channels clamp to 0..255, NaN falls to 0.

## `voice-gate-worklet.js`

The noise gate for voice activity (voice-atoms.ts): the mic passes while it is louder than
`threshold` (a linear RMS, 0 for always open) and for HOLD_S after, then fades out, so the
room between words is silence. Runs in the audio thread: a hidden tab's timers slow down, this
does not. Plain js: an AudioWorklet module is loaded by its url, not bundled.

 How long the gate stays open after the last loud block: the tail of a word, a breath between two.

## `voice-offer.ts`

The voice offer, cut down to what the voice server can use, before it goes in the join frame
or a later offer (voice-video.ts).

The browser gathers candidates for every m-line of the offer (16 audio ones, docs/voice.md),
not one set: until the answer agrees to BUNDLE each m-line has its own ports. The voice server
bundles everything onto m-line 0's transport, so the candidates of the others are never tried.
They are most of the offer, and a phone has many networks (wifi, cellular, VPNs, each IPv4 and
IPv6, each udp and tcp): an iPhone's audio-only offer measured 72 KB, a call's video lines (up
to 32 more) can triple that, and the voice server refuses anything over 128 KB with `bad offer`
(MAX_SDP_BYTES in voice/src/voice.rs). So: m-line 0 keeps its udp candidates, tcp ones go (the
voice server only listens on udp), and the others keep none.

Only the string sent changes: the browser's own local description is left as it was.

## `atoms/voice-atoms.ts`

Being in a voice channel (docs/voice.md). One call at a time, for the whole tab: a join asks
the api for a grant (`POST /api/groups/:group/voice/:channel/join`), opens `/voice`, and its
first frame is `{grant, sdp}` with an offer of 1 sendrecv mic and 15 recvonly
audio m-lines (voice/src/voice.rs). The voice server answers `{sdp}` or `{error}`, then
`{event: 'seats', seats: [{seat, user, line}]}` on every join and leave: `line` is the m-line
that person is heard on. Who is in which channel is the room's (`voice` in room-atoms.ts,
kept by the `voice` and `voice_left` facts); this module is only this tab's own call, and who
is speaking in it, from each m-line's `audioLevel` (getStats). Same shape as the other atom
modules: atoms for what renders, module handles, action functions. Cameras and screens in the
call are voice-video.ts's, on this call's peer. The devices a call uses (the mic, the
speakers, the camera) are picked in the user modal's voice tab and kept in this browser; they
are after the call. Last is the mic itself: one stream, shared by the call and the tab's
meter, through voice isolation and the noise gate, and push to talk.

`export const RETRY_MS`: The waits before each retry of a join that failed: 5 tries in all, the first at once.

`export const voiceSeatsAtom`: Who sits where in the room, as the last seats frame said. Your own seat is not in it.

`export const voiceSpeakingAtom`: The names speaking now, your own among them while your mic is.

`export const voiceMutedAtom`: Your mic is off: the track is still there, sending silence.

`export const voiceDeafAtom`: You hear nobody, and your mic is off with it.

`export const voiceStatsAtom`: How the call is getting through, every STATS_MS while connected; null before the first read and while idle.

`export function retryable`: Whether a join that failed with `error` is worth another try. `status` is the grant's http status when the api answered with one: a 4xx is final.

`export function retryDelay`: The wait before retry number `retry` (1 for the first), or null once the tries are spent.

`export function dropped`: Whether a call that was through ended by its connection breaking (the socket, or the peer's ice), not by a word from the voice server such as a moderator's `disconnected`.

`export function leaveVoice`: Out of the call, if in one, and no more retries. Clicked (leave, cancel, dismiss), another channel, or the page going away.

`export async function joinVoice`: Into `channel` of `server`: a run of up to 5 tries (fail). Already in it or joining it: nothing;
failed there, a fresh run. In another: out of that one first.

`export interface StatsEntry`: The fields of a getStats report this file reads: every report is one of these, most of them absent.

`export interface VoiceStats`: How the call is getting through. A number is null when the browser did not say or there is no window yet (the first read).

`export interface StatsSample`: The running counters a delta is taken against.

`export function voiceQuality`: Good under 100ms and 1% lost, ok under 250ms and 5%, else poor. Null when neither is known. An unknown one counts as fine.

`export function kbps`: `now - was` per ms, as kbps from bytes; null without both, or when the counter went back (a new path).

`export function lossPercent`: The share of packets lost over a window, %, from the running lost and received counters; null when no packet was due.

`export function readStats`: One getStats report read as the call's quality, with the deltas against `was` (the last
read's counters). The path is the transport's selected candidate pair (chrome, safari), else
the pair marked `selected` or nominated and succeeded (firefox).

`export const DEFAULT_DEVICE`: A pick that is no device in particular: the browser's own (the system's).

`export interface VoiceDevices`: What is plugged in, by kind. The browser names its devices (and gives their ids) only once
one of that kind was allowed: until then a list is empty and its `named` is false, and a
kept pick cannot be told from a gone one.

`export const SINK_SUPPORTED`: The browser can send a player's sound to a device of its choosing. Not safari, not an older firefox: the speakers are the system's there.

`export const voiceInputAtom`: Read: the device each is on now.

`export function setVoiceInput`: A call on now follows a new mic and new speakers at once.

`export function setVoiceCamera`: A call's camera, when on, moves to the new one at once.

`export async function openVoiceCamera`: The camera for the tab's preview and for a call (voice-video.ts, with its size and rate).

`export async function refreshVoiceDevices`: The devices plugged in now, into `voiceDevicesAtom`; a call on moves off one that went. Watches for plugging from its first call on.

`export async function playTestTone`: A short beep through the speakers picked. On the mic's audio context while there is one (the tab's meter has it open): a new context is a slow thing to make.

`export const voiceModeAtom`: Voice activity (the gate decides) or push to talk (a held key does).

`export const voiceGateAtom`: The gate's threshold, dB, on the meter's scale: FLOOR_DB (the meter's empty end) is always open.

`export const voicePttKeyAtom`: Push to talk's key, a `KeyboardEvent.code`.

`export const voicePttDelayAtom`: How long the mic stays open after the key comes up, ms: the end of the last word.

`export const voicePttHeldAtom`: Push to talk's key is down (or was, within its delay), in a call.

`export const voiceIsolationFailedAtom`: Voice isolation is on and could not be had (no web audio, the wasm would not load): the mic goes out with the browser's own cleaning.

`export function keyName`: A key's `code` as it is printed on the key.

`export async function holdVoiceMic`: Opens the mic, or joins whoever has it open. Throws as getUserMedia does; then it is not held.

`export function releaseVoiceMic`: Lets go of the mic; the last to let go puts it down.

`export function readVoiceMicLevel`: The mic's loudness for the tab's meter, 0..1 on the meter's scale; 0 with no mic or no web audio.

`export function gateFraction`: The gate's threshold on the meter's 0..1 scale: 0 is always open.

## `atoms/voice-state.ts`

`export interface VoiceCall`: This tab's call. `joining` from the click to the answer, through every retry and the waits
between them; `linked` once the audio itself is through (the peer connected over udp), which
can lag the answer or never come; `failed` once the last try failed, still on its server and
channel (the greyed seat and the dialog say why) until it is left or tried again. `error` is
the last try's reason, '' for none; `retry` is which retry this is, 0 for the first try.

`export interface HeardLevel`: Your own level for someone you hear: their volume in percent (0 to HEARD_MAX, 100 as they come) and whether you muted them for yourself. Nobody else hears a difference.

`export const HEARD_MAX`: The loudest a person can be turned up to, in percent: past 100 is a gain, which an element's volume cannot do.

`export const voiceHeardAtom`: Read: the kept levels, by user id, what was kept checked over.

`export const voiceUidsAtom`: Name to user id for whoever is in voice in the room on the page (room-atoms.ts keeps it): the seats frame says names, the levels are kept by id.

`export function heardLevelOf`: `uid`'s level: what is kept, else the default.

`export function setHeardLevel`: Moves `uid`'s level, live on the call. Back at the default, nothing is kept for them.

## `media-glide.ts`, `media-steps.ts`

`media-steps.ts` hears the finger and the wheel of the picture viewer, `media-glide.ts` moves the pictures.

- `listenSteps` tells a `Hand` three things: `hold` (a finger is down), `follow` (it is sure to go sideways, so many px) and `leave`
  (it is up, with the step `swipeStep` decided and the speed of its last 80 ms, `paceOf`). A finger that goes up or down, a second one
  and a lost touch leave with no step. The first 10 px decide the direction and are not made up for, so nothing jumps.
- `mediaGlide` is that hand. It owns the `transform` of one element, the track, and sets it at most once per frame. It draws nothing in
  React while the finger moves. The width is read once, when the finger comes down.
- On `leave` the glide is worked out in advance (`glideTo`: from where the picture is, at the speed of the finger, never past its end, at
  most 480 ms) and handed to the browser as one animation, so a busy page does not hold it up. The count, the strip and the name change
  at that moment, not when the picture lands.
- A new finger stops the glide where it is and goes on from there; a tap that only stopped it presses nothing under it. Every swipe
  counts: with quick ones the pictures may be more than one behind, and then the three that are drawn are the older ones (`leanOf`),
  until the glide is back within one.
- Past the first or the last one the picture gives way less and less, 120 px at most (`followed`), and `reachOf` is the way back from it.
- On landing the three pictures are laid out around the open one and the `transform` and the `will-change` go. At rest there is neither,
  so an open picture stands on whole pixels.
- The landing is a timer started in the touch, not the end of the animation: Safari carries the permission of a touch through a short timer
  only. An iPhone may still refuse the sound of a video that was swiped to; it then plays without.
- A step that did not come from the finger (arrow, wheel, strip, a new list) ends the swipe and shows its picture at once. So does a turned
  phone. With reduced motion the picture follows the finger and lands with no glide.

## `chat-video.ts`

`export interface ChatVideo`: A video on a chat line (chat_videos.rs, docs/chat.md "videos"): its id and its poster's, a chat picture the api drew from a frame.

`export const MAX_VIDEO_BYTES`: The api's ceilings (chat_videos.rs `MAX_BYTES`, `MAX_MS`): checked here first, so a refusal costs no upload. The api measures the file itself and has the last word.

`export function videoSrc`: Where a chat video is played from, by the id `POST /api/chat-videos` handed back.

`export function posterSrc`: The poster, a chat picture like any other (ChatPanel's `pictureSrc`, which this module does not import: the panel imports it).

`export function isVideoFile`: A video the picker, a paste or a drop brought: anything the browser calls one, or a video's file name. It lives in `file-drop.ts`.

`export async function readVideo`: A video file checked before it goes up: an mp4, a mov or a webm, 10 mb and 30 seconds at most, its
length read by a `<video>` of the page's own. One this browser cannot play goes up all the same (length 0): the api has the last
word (chat_videos.rs). Throws the words the box shows.

`export function videoOf`: A line's `video` as the wire has it: both ids, or none.

## `vpn.ts`

The vpn refusal on the pages side: `VPN` (the `code`), `VPN_WORDS` (the api's sentence, matched
as is), `isVpn` / `isVpnData`, `withKind`.

`export function noticeVpn`: called by `api.ts` and the chat socket on any answer with
`code: "vpn"`. It tells the one taker if there is one, otherwise every `onVpn` listener (the
shell's vpn modal). Always `true` for a vpn answer.

`export function takeVpn`: one place takes the notice instead of the modal and gets back a
release. Only the new thread box does, from the press of start thread until that send settles; it shows `VPN_SHORT`
(`turn off vpn to post`) in its footer. A release only clears its own taker.

## `while-hidden.ts`

`whileHidden(run)`: `putOff()` answers false in a shown tab; in a hidden one it answers true and `run` goes once when the
tab is shown, however often it was called. `drop()` takes it back.
