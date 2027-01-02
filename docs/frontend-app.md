# frontend/src/app and the other frontend/src files

the header comment of each file in `frontend/src/app` and the loose files in `frontend/src` (`main.tsx`, `router.tsx`, `build.d.ts`, `utils/`), and the doc comment of each export, moved here when the source lost its comments (`.cursor/rules/no-comments.mdc`). the code is the truth; these say what a file was written for at the time of the move, so check a detail against the code before trusting it.

## `frontend/src/app/CrashPage.tsx`

`export function CrashPage`: What a render crash shows instead of react router's default page. The report already
went out through the RouterProvider's onError in main.tsx. No PageFrame here on purpose:
if the header itself is what crashed, this page must not render it again.

## `frontend/src/app/admin/AdminPage.tsx`

`export function AdminPage`: /admin: this droplet's health and the failures its pages reported. For a login in
ADMIN_NAMES; everyone else gets told why not. See docs/debugging.md.

## `frontend/src/app/auth/AuthPage.tsx`

`export function AuthPage`: /login and /signup, kept as links: not a page any more, but the auth dialog (AuthDialog.tsx)
opened over `next` (home without one). The address moves to `next` at once, so a login, a
close or a reload all leave you there.

## `frontend/src/app/auth/OAuthPage.tsx`

`export function OAuthPage`: Where the api sends the browser back after Google or Discord (api/src/oauth.rs):
`?done=<p>` logged in, `?linked=<p>` attached to this account, `?pick=<p>` new here and
picking a name, `?error=<words>` it did not work. Logged in or linked, the page goes back to
where the trip started (a link from the security tab opens it again, showing the new login
and the verified mark). See docs/accounts.md.

## `frontend/src/app/explore/EmotesSection.tsx`

`export function cleanEmoteName`: What a name box holds, as typed: lowercase, spaces and dashes as `_`, nothing else the rule refuses, 32 at most.

`export function EmotesSection`: The manage dialog's `emotes` tab (docs/chat.md "emotes"): the group's custom emotes, for an
owner or a role with the emotes power. `add emote` picks a file, and the crop dialog takes it
from there: a square over the picture (dragged, its corners pulled, the slider and the wheel to
zoom), the name under it, and `save` closes the dialog and sends both; a refusal is said in the grid or in a notice (docs/groups.md). The
grid is each emote's picture with its `:name:` on a bar shown on hover, focus and touch, but never in a tile
under 6rem, where the bar (1.5rem) would cover more than a quarter; the button's `aria-label` keeps the name. The picture's margin inside the border is 0.5rem, and a twelfth of the tile under 6rem. An upload's picture in the plus tile stands where the emote will at every tile size, with the emote's rounded corners; it is laid out from the tile's outer edge, so its inset adds the 1px border, and it fills what is left: a size counted with `calc` alone rounds 1/64px off, which moves a drawn edge by a pixel at some widths. A click opens the big
view (`#emote-view`) with who put it up, and a rename and a delete for a manager. A change reads the login's own emotes again (`loadMyEmotes`), so the
composer's list and the picker have it at once.

## `frontend/src/app/explore/ExplorePage.tsx`

`export function ExplorePage`: The groups you are in, then the public ones you are not. The create group window is drawn beside `PageFrame`, not in it.
`create` is for a login under the cap on owned groups (the api's `groups_per_owner`), so
one at the cap is not offered another. The list comes from `loadExplore` (`groups-atoms.ts`): the
first load shares one answer with the sidebar.

## `frontend/src/app/explore/PinSheet.tsx`

`export function PinSheetButton`: A phone's pin in a group's title row (between the back caret and the drawer's opener): a
44px square, the count on its glyph's corner in the bell's blue square while there are any.
It opens and shuts the sheet (`PinSheet`); lit while that is down.

`export function PinSheet`: A group channel's pins on a phone (docs/groups.md "pins"): a sheet from the top, straight
under the title row, 60% of the window tall, the row over it whole and still pressed. The
pinned lines, newest pin first, each with its face, name, badges, time, words and pictures, with a jump to the line in the channel
on each and, for the channels power, an unpin: 44px each, in a column of their own at the
line's right, so they never sit on its words. The first line clears the sheet's top edge. It
scrolls in itself; the grabber at its foot. A swipe up shuts it, on the grabber, or on the
lines once they are scrolled to their end (or fit); so do the pin again, a tap on the dim
page under it, Escape and the back button. The slide is 200ms, none for reduced motion. Drawn into the body under the title row (z-20, the
row is z-30) and clipped to the window below it, so it slides out from under the row; a
drawer (SwipeDrawer.tsx, z-50) and its dim go over it. The list is asked as it opens and
again on each pin or unpin while it is (`pinsTickAtom`).

## `frontend/src/app/explore/VoiceFailDialog.tsx`

`export function voiceFailWords`: A join's reason (voice-atoms.ts `fail`) in words a person can act on, by what is in it.

`export function VoiceFailDialog`: Why a voice join failed, once its last try did. ConfirmDialog's way: mounted = shown, a native
<dialog> opened modal on mount, on the page's body; a phone's is a sheet up from the foot
(MobileSheet.tsx). The human reason first, the raw one under it, then close and retry.

## `frontend/src/app/explore/VoicePanel.tsx`

`export function VoicePanel`: The group's voice channels and who is in each (docs/voice.md), over the roster. A click on a
channel joins it; while in one, the header has mute, deafen and leave at the right, and its row
has the signal (how the call is getting through, the numbers on hover) at the very right. Who is in
where is the room's `voice`, kept by the `voice` and `voice_left` facts; a ring on a face is
that person speaking, for the channel you are in. Always there: every group has a voice
channel (made with it). `onAdd`, given to the channels
power, puts an `add channel` row after the last channel; ServerRoom has the dialog. With
`addFull` (the server has its 4 voice channels, VOICE_CHANNEL_CAP) the row stays, greyed,
and says the cap on hover and focus. With
`onEdit`, a channel this login may change (`can_edit`: who made it, or the channels power)
has a pencil at the right of its row, up with the pointer on the row, that opens its edit
(the name and the line about it; ServerRoom's dialog again). The call is the page's, not this panel's: a phone's drawer shutting keeps it, and leaving the
page (ServerRoom's room effect) ends it.

## `frontend/src/app/explore/VoiceRoom.tsx`

`export function useVoiceView`: The voice channel on screen in place of the chat, from the page's `?voice=<channel>`: a click
on a voice channel puts it there, a click on a text channel (a link without it) takes it off,
and the back button does what it should. Null for none, or a name that is no voice channel of
the room. `open` puts one there and keeps the page's path.

`export function VoiceRoom`: A voice channel as a call, where the chat is (ServerRoom). Not in it: a card with the
channel, who is in it, and `join voice`. In it (joining or joined): everyone as a tile, their
camera or their face, a ring while they talk, their mute and deafen; a screen shared is a tile
of its own. A click on a tile puts it big with the rest in a strip under it, a click on it
again puts it back. Under them the call's bar: mic, deafen, camera, screen, the voice tab,
leave. The call is voice-atoms.ts's and voice-video.ts's; this only draws it.

## `frontend/src/build.d.ts`

The commit the pages were built from. Filled in by vite `define` (see vite.config.mts); "dev" on the dev server.

## `frontend/src/utils/count.ts`

`export function compactCount`: A count short enough for a phone's title row: `34`, `1.2k`, `3m`.

## `frontend/src/utils/real-host.ts`

`export function realHost`: The host a typed address opens, for the words behind it, or null when it is the host that is
typed. Capitals and a port do not count.

`export function shownHost`: The host of an address without a leading `www.`.

## `frontend/src/utils/since.ts`

`export function since`: How long since something started, in words: "just started", "live for 12 min", "live for 3 hr",
"live for 2 days". Whole units, rounded down: "1 hr" means at least an hour, not 31 minutes.
`now` is the caller's clock in ms (a render must not read one). Skew clamps to zero.

`export function ago`: How long ago something was, in words: "just now", "12 min ago", "3 hr ago", "2 days ago".
The units and the rounding of `since`, and the same `now`.

## `frontend/src/utils/tabs.ts`

`export function roveTabs`: The keys of a `role="tablist"` whose tabs are buttons that open on a click: arrows move the
focus along the tabs and open the one landed on, Home and End go to the ends. The tablist's
`onKeyDown`. The profile popup's tabs; the user modal's do the same
from its own list of tabs.

`export const PHONE_TAB`: How a tab of the user modal and of the group manage window looks under 640px: an icon over
its name, at least 44px each way.

## `frontend/src/app/explore/ServerRoom.tsx`

`export function ServerPage`: A group as a server: `/groups/<server>` and `/groups/<server>/<channel>`, one page, keyed
on the server by the router so a change of channel is a change of what is shown and nothing
more. The room (the group, its channels, the roster and the bans this login may
see) is asked once when the page arrives, with the last lines of every channel, and then the
events socket keeps it: every change arrives as a `group` frame and lands in place
(room-atoms). The chat is one socket for the whole server; the channel list swaps what the
panel shows. The banner and the picture sit over the channel list and the chat.

A phone and a desktop frame the room differently, but what is inside the frame has a `key` and its wrapper is always there, so crossing
768 px (a turned phone, a computer window made narrow) keeps the chat and its message box the same elements: the cursor, the picked words,
a word half written with an input method and the phone's keyboard stay. On an iPhone a box that is swapped while the phone turns
ends under Safari's bar, so do not build the box anew there. The banner, the channel list, the roster, the messages, the attach menu and
a voice channel are built again (`key`), so a menu that was open closes, and a recording ends and waits in the box. The windows the
page opens (manage, share, a channel's dialog, leave, and GroupModHost's ban, timeout and member info) are drawn beside the page
and not inside it, so they stay open with the words in them. `test/room-turn.js` checks all of it.
An open picture or video of the chat is drawn beside the tree too (`MediaKeeper`, frontend-shared-components.md).

The page is two views, and snaps between them: the room, the height of the window under the
title row (ROOM_HEIGHT), which is where the page lands when it opens, and the top, the banner,
the picture, the name and the line about it, a scroll up away. The window is the
page's scroller, so the snap type goes on <html> while the page is up; each view is a
`snap-start` area (TOP_VIEW, `#group-room`; stacked, each block of the room).

The window's scroll follows one rule (`infra/scroll-memory.ts`). A new entry lands fresh: a group
page lands with its room (`[data-landing]`: the skeleton's grid, then `#group-room`) at the top of the
window, just under the title row, with the banner, picture, name and about a scroll up away; every
other page lands at the top. Back or forward puts an entry where it was left, and lands fresh when
nothing was saved for it. A channel switch inside a group, a replace or a link with a hash leaves
the scroll alone. So does the pencil of the home's profile tab when the tab is scrolled: it hands over the block
under the bar and its place (`infra/block-spot.ts`), and `KeepPlace` puts it there in the editor. The landing is redone every frame, before paint, until the room itself (not the
skeleton) has held still for a few frames or the person scrolls, taps or types, so the room never
jumps when the real group replaces the skeleton. While the page has no landing mark yet, nothing
runs per frame: a watcher waits for the mark, 30 s at most.

A page whose code still loads already has its address and its place in history, while the old page stays on
screen (`PageGap` in `router.tsx`). A plain press on a link to that same address does nothing more
(`infra/press-once.ts`), so one back returns to the old page. Any other press works as usual: a key held, the
middle button, another address or hash, and every press once the page failed to load offline. A `<Link state>`
names its state's keys in `data-brings`, so a press that brings something else still counts.

A sheet has an entry of its own with the same key as its page, so closing one is a `POP` that goes nowhere.
`PageGap` holds the old page by how the current entry was reached (`arrival`), not by the last history action, so
such a `POP` keeps it on screen. React draws a `popstate` at once instead of waiting for the page, so the outer
`PartGate` in `Pages` has to hold too, or the whole shell goes blank. A real step back or forward to a page whose
code is not there yet still leaves the old page at once.

When a sheet or drawer opens or closes on a phone, `useSheetBack` says so (`sheetMoved` in `infra/double-press.ts`).
Until half a second has passed without a tap, a second tap in the same place then reaches nothing, also when the
sheet goes while that tap is still down. Before, a double tap on an × pressed what lay behind it. A tap elsewhere, a
key and a mouse are heard at once, a key, typed words or phone back between two taps keeps both, and two taps over
half a second apart close two things. A finger that scrolled (`pointercancel`) or let go more than 10 px away
(`SLIP_PX`) with no click was no tap: the next tap is heard, also when that swipe opened or closed the sheet. A
finger that slips further and still gives a click was a tap.

Where notices come in turn, the next one opens with its ok under the pointer and with the focus. So a second press on
ok within half a second, by mouse, finger, enter or space, does not reach the notice that opened under it, and a key
held down closes one notice, however long it is held. The × of a notice is guarded the same, and × and ok count as one:
after enter on the × the next notice has the focus on its ok, and a second enter does not reach it. This hangs on the ok
(`data-ok`) and the × (`data-notice-x`) of a `ConfirmDialog` with one button, so it goes for every notice of the app. The
× of a window, and of a question with yes and no, is heard at once. A click in another place, another key in between,
and any press after half a second are heard.

A plain press on a link to the page still on screen gives up every page on its way: it steps back to the shown
entry (`stepsBackTo`, `stepTo`), so its key, scroll place and back trail stay. `stepTo` shares the `closing` flag
with the sheets, so a sheet that closes with the press, or a second press, never adds a step. When the shown
entry was replaced there is nothing to step back to, and the link replaces as usual.

A tab so old that a file it needs is gone reloads itself (`infra/chunk-reload.ts`). The words typed in a public
group's boxes outlive that reload (`infra/reload-words.ts`): they are written to the tab's `sessionStorage` as the
page unloads, and taken out again with the first answer about who is logged in. Only the same account in the same
login gets them back, in the same channel, also when that one has another name by then. A log out, another account or a guest drops them. Private and encrypted
groups and direct messages are never written, so their words are still lost; pictures and the line replied to are too.
Boards keep replies and new threads as drafts, and the about editor keeps its own copy.

## `frontend/src/app/board/banner-wait.ts`

A board and its thread sidebar open scrolled just past the banner, which is a full-size picture. While
the banner is out of sight, `BoardHead` picks it but does not ask for it until every picture on screen
has loaded or failed and no skeleton is left, 4 seconds have passed, or the person starts to scroll up,
whichever comes first. A banner in sight, or one asked for earlier in this tab, is asked for at once.
The pick itself does not change with the wait, and the box keeps its size. A banner that failed waits like every other
lost picture (`lost-picture.ts`); one that fails out of sight joins that line after the same wait.

## `frontend/src/app/board/compose.tsx`

The board's two composers over one private hook, `useDraft`: the text, the held files, the voice
take, post as, the flash and the send (upload each file with a fresh human token, then the clip,
then `onSend`; a stale upload id is sent again once). An upload the server never answers is given up,
by the page or by Cloudflare with a 524 (`infra/upload-limit.ts`), shows the same failure as a lost connection, and goes up again only when
send is pressed, not with the next autosave. `BoardComposer` is the reply bar under a
thread, the group composer with the attach menu. Its + menu has `file` and `voice
message`, also while something is picked; the bar has no format button.

Pictures and files added to a comment sit inside its box, in one row above the typing line, each a
card with its file name under it, then one square + as tall as the cards that opens the file picker. The row has one fixed height, so the box grows once when the first
is added and shrinks back when the last goes. In a long thread it grows upward and `ThreadPage`
keeps the last post right above it for a reader at the end; a reader further up keeps their scroll
place. In a short window the row gives way first, so the typing line and send stay in view.

Words are saved 600 ms after the last key, and at once when the page goes away or is hidden
(`pagehide` and `visibilitychange` in `useDraft`). Only what still waits is written then, so a draft
that was sent, deleted or changed in another tab stays as it is there.

When the browser's storage is full (`putWhatFits` in `drafts.ts`), the copies of the home page
(`last:`, `dropCopies` in `last-copy.ts`) go first; they are written again with the next answer. Then
the small pictures go, the oldest draft's first and its first picture last, and only as many as
needed. Words and drafts never go. With no room even for the words, or with storage refused, the
drafts stay in the tab until it closes.

Attached files live in the tab's memory in `kept-files.ts`, because a saved draft can only store
their names and thumbs. A file is let go as soon as no open composer shows it and no saved draft
lists it: after it is removed, refused or posted, or after its draft is deleted.

A send saves the draft first and puts its send key in it (`sendKey` in `drafts.ts`, made by
`send-key.ts`), so the same draft sent again after a page reload is recognised as the same post.
The key only counts for the exact words and files it was made for, and for the same choice of
account or anonymous. A reload loses the quoted post and the voice take, so a draft without them
still matches. Any edit drops the key, also one that ends in the same words, and the draft goes away
once the post is known to be saved. The api remembers a key for 24 hours.

What goes out is what the box shows when the post request leaves, not what it showed at the press.
`in-flight.ts` keeps one flight for each running send and follows the row of whichever box shows
that draft, also one closed and opened again. A file or voice clip taken out before then is not
posted and its upload stops (`dropUpload` in `upload-once.ts`, also a second try after a cut), and
a move or a new primary counts. A file added after the press, the same one again too, waits for the
next press. A video or pdf is read before it shows in the box, for 15 seconds at most
(`refusalOf` in `files.ts`). Post pressed meanwhile waits for it (`picked-check.ts`) in the sending
state and sends it along, also when the form was closed. If the file is refused, the send stops with
those words and the text stays. Chats show a picked file at once and read it as part of its upload.
If nothing that can lead a thread is left, the send stops, the words stay and the box
says `add image or video`; a comment with words goes out with the words alone, one without is not
sent. While the request itself is out, its files cannot be removed or moved, so the box never shows
another post than the one that was sent; after a failure they can be again. The send key is made
again for what really goes out and kept in the draft, so a retry still posts once.

A picture uploaded by the send itself still asks to be added again after a reload, but its draft
keeps the upload id and a hash of the file (`sent`). When the same file is added again and the words
were not touched, `redo.ts` gives it its old place back, so the send uses the first id and key.

`export function NewThreadDialog`: the new thread box, opened from a board's + (`new-thread-button.tsx`, shared by
the desktop header and the phone bar) or a file dropped on the board (`board-drop.tsx`: on a computer the whole page, also the header). A native `<dialog>` (a bottom sheet on phones). From 1024px it is
880px wide and split in two: subject, post, the media tray with its four buttons (add image, add
file, record voice, clear media) and post as on the left; a live op card on the right
(`thread-preview.tsx`). Under 1024px it is one column with no preview, 520px wide or the phone
sheet. `BoardStage` draws it beside the page,
so it stays open, with its words, files and cursor, when the window crosses the phone width.
A draft of another board, picked in the box, waits in `drafts.ts` until the box is on screen there:
the box only reads it while it draws (`resumeWaiting`), because React may start that drawing over,
and lets it go once shown (`resumeShown`).

What is typed is a draft from the press of start thread, not only from the 600ms autosave. The open
box does not list that early copy, so nothing on screen changes. Closing the box while it sends
saves what it holds. When the thread lands, only what was sent is taken out of the draft and of a
box that opened the same draft meanwhile (`dropSent` in `drafts.ts`), so a thread that went through
leaves no draft and a failed one keeps it. The page moves to the new thread only if the box that
sent it is still open. Opening another draft or a new blank in the box while one sends saves the
first one's newest words, and an error of the first one shows only while its own draft is open. A
box writes its words only when they changed in it since it opened or last saved the draft, so an
older copy in one tab never replaces a newer one from another. A voice clip belongs to its draft
too: it is kept in the tab beside the attached files (`kept-files.ts`), comes back when that draft
opens, and goes when the draft is posted or deleted.

The footer is one row that never moves: a 302x65 slot for the Cloudflare check (signed out only),
a 30px notice slot, and cancel and start thread. Whether the check slot is there is decided once,
when the box opens: signed in, there is no slot; signed out, or while sign-in is still loading,
the slot is there from the first frame and the widget arrives into it. If the session ends while
the box is open, the slot and the widget appear then (the footer moves once, in that rare case), so
a send can still get a token; once shown, the slot stays. A send that cannot get a token at all
ends with `human check did not load` in the notice slot instead of a spinner that never stops. On
phones the band above cancel and start thread is just the one-line notice slot. The notice chip is always
mounted and only toggles `invisible`; while there is nothing to say it holds no words, so a screen
reader hears nothing. It says, first match wins: `turn off vpn to post` (red), a send or attach
failure clamped to 8 words (red), then, only after a press of start thread with something
missing, `subject needed`, `image needed` or `stop recording first` (grey). The red states clear on
the next press; a failure also clears on an edit, on a good attach, on removing a file or the
voice tile, and on clear media. The logic is in
`new-thread.ts` (`noticeOf`), so the tests can run it.

Start thread can always be pressed, except while a send runs: then it shows a spinner in place of
the arrow, at the same width, and is busy. A press with the subject or the image missing marks the
field (`aria-invalid`, a red border, the shake) and focuses the subject if that is the one
missing. A press while the mic prompt or a recording is running only shows the hint. It never
waits on the Cloudflare check: the send waits for the token itself. A vpn refusal does not
disable it. The box takes vpn notices only from the press until that send settles, so a refusal
from anywhere else still opens the usual modal. The split is a fixed 420px row, so a long post
scrolls inside the field and the preview card and the footer stays put.

Drop and paste work on the whole box (header, both panes, footer), not on the backdrop: a drop
there goes to the board page, as before. The box keeps its drags to itself (`overFiles` in
`new-thread.ts` and the stopped dragenter and dragleave): the board page behind it would
otherwise refuse a pdf or a txt and keep its own `drop image` state on. The voice tile shows once
recording starts, not while the mic prompt is up; clear media still cancels a prompt. Enter makes a new line in the post field. Post as is
`anon` / `account`; signed out, account is dimmed with `sign in first` and anon is pressed, whatever
the board's stored choice says. The right end of the post as row is the `?format` button
(`FormatButton`, 30px like the segments, 44px on phones), so the row keeps its size.

## `frontend/src/app/board/thread-preview.tsx`

`export function ThreadPreview`: the new thread box's right pane, the op as it is being typed.
The name (`anonymous` in green, or the account name in blue when posting as it), `just now`, an
`op` chip, the subject (`subject` in grey while empty) and the post. The first attachment floats
left of the text: the first picture if there is one (132px), else a chip with the first file's
name, or `voice` and the clock (`leadOf` in `new-thread.ts`). It is memoised, so footer and tray
changes do not redraw it.
Each line of the trimmed draft (the box posts `text.trim()`, so ` # x` on the first line previews
as the header it will be) goes through the post formatter (`post-format.ts`), so italic, bold, the header and
greentext look as they will when posted. A link is a blue word that cannot be pressed, and only what is a link
after posting is blue (`tests/post-addresses.test.ts` draws both and compares). The card scrolls inside its box. The players of its
video links stand under the text, as in the posted thread (`PostEmbeds`).

This is the look of the box, not of a posted thread: on the thread page the links can be pressed,
anonymous is red, and pictures sit above the text.

## `frontend/src/app/board/post-embeds.tsx`

`export const PostEmbeds`: the last thing in a post, under its pictures and its text, on both thread
pages and in the new thread preview: the player tiles of its video links, the same ones as in chat
(`EmbedTiles` and `embedOf` in `ChatEmbeds.tsx`, `chat.md` "embeds"). The first two video links of a
post get one, the same video twice is one, and nothing of the other site loads before a press. The
links come from `postLinks` (`post-format.ts`): every address of the post that passes `safeHref`, in
order, plain or as `[words](address)`. `show embeds` turns them off here too. Quotes, search results,
strips and the catalog have no players. Browser check: `test/thread-embeds.js`.

`post.still` is our own copy of the picture of the first video, shown in its tile before the press, and
`post.card` is the card of the first link without a player (`LinkCard` in `LinkEmbed.tsx`, chat's card),
under the players (`link-previews.md` "cards in threads"). Neither is in the gallery, the quotes, the
catalog, the strips or the new thread preview. `onHide` draws the `×` for a site admin (`hidesCards` of
`useMine`): the card goes at once (`hideCard` in `data.ts`) and comes back with the api's words if it says no.

Both arrive live as `board_post_card`. `data.ts` keeps what it was told (`cardsTold`), so a read of the
thread that began before it does not lose it, and a post that is not loaded yet has it once it is.

## `frontend/src/app/board/keep-cards.ts`

`export class KeepOverCards`: a card that comes or goes makes its post taller or shorter. This looks at the
page right before React changes it and puts it back right after, before a paint: the first post in view
keeps its place, and a thread within 40px of its end stays as far from it (`keepRowOver` in `keep-place.ts`).
A phone that holds the end or a post (`pin` in `ThreadPage.tsx`) keeps that instead. Browser check:
`test/thread-cards.js`.

## `frontend/src/app/board/post-format.ts`

The one formatter for board post text. It parses into a small tree and draws it as React
elements (`renderInline`); it never makes an HTML string. Callers pass how a link and a `>>123`
quote are drawn, and a written link and a bare address go through the same `link`: the thread page
uses `PostLink` and the quote button (`quotes.tsx`), the new thread preview draws blue words, the
format dialog uses `PostLink`. `postLinks(text)` lists the links of a post in the order they are
drawn, both kinds (`kind` is `link` or `bare`), each with its `href`.

What a post can use, and nothing else:

- `*italic*` and `**bold**`, asterisks only. A run opens after the line start, a space or one of
  `( [ { " ' > “ ‘ «` and before a letter, digit or one of `[ ( " ' “ ‘ «` (a modifier letter such
  as the half-width kana marks `ﾟ` does not count, so `(*ﾟ∀ﾟ*)` stays as typed); it closes after a non-space and
  before the line end or anything but a letter or digit, and not after a backslash. A run that
  could close never opens, so `"*"`, `'*'` and `(*'ω'*)` stay as typed. So `2*3*4`, `f**k`, `* item`,
  `int *p` and `snake_case` stay as typed. Never across lines; bold inside italic and italic
  inside bold, nothing deeper; `***x***` is both. Four or more stars are text. A mark that does
  not close is drawn as typed.
- `[label](https://...)`: a link only when the address starts `http://` or `https://`, has no
  space, control or hidden character, backslash, quote or angle bracket, parses with no base,
  has a dotted host of at most 80 characters that is not an ip and ends in a real top-level
  name (two or more ASCII letters, or `xn--`; not `localhost`, `local`, `localdomain`,
  `internal`, `lan`, `home` or `arpa`), no user or password, is at most 500 characters, and is
  not one of this site's acting paths. That check compares the host (any scheme or port, a
  leading `www.` ignored) against the page's own origin, which every caller gets by default (the
  preview, the dialog, snippets and reply counts too), and reads the path percent-decoded up to
  three times, lowercased and with slashes collapsed. It refuses anything under `/api`, `/chat/`,
  `/rt`, `/events`, `/voice`, `/_slot/`, `/link` and `/oauth`, a path with a backslash or a `.`
  or `..` segment, and a path that would still change on a fourth decode. On this site a `list`
  query parameter is taken out of the address, since the board pages read it and it sticks in
  the sidebar. The label is 1 to 120 characters of plain text. Anything else stays the
  text that was typed. The anchor is `ExternalLink` with `ugc`, and its leave dialog's go link
  carries `ugc` too.
- A link shows no host only when it stands alone and its label is plain words or exactly its
  address (ASCII, same scheme, host, port, path, query and fragment, its host typed as it is). Otherwise the real host
  follows the label inside the anchor in the dim colour: `label (evil.com)`, lowercased, in
  punycode, without a leading `www.`, kept apart from the label (`LinkWords.tsx`). Text or an unseen character right beside a link can finish
  another site's name (`paypal.com/[login](...)`, `[paypal](...)<zero width>.com`), so:
  - Stands alone: going back from `[` past at most four of `* ( [ { " ' “ ‘ «` (or a `>` that
    starts the line) there is the line start, a space or a tab; going on from `)` past at most
    six punctuation marks there is the line end, a space or a tab. So `see [here](...).` and
    `([here](...))` show no host, while `pay[pal](...)`, `[a](...)=1`, `@[x](...)`, `![alt](...)`,
    two touching links and a link beside a no-break, hair or zero-width space all show it. A
    line holding a bidi control has no link that stands alone.
  - Plain words: the typed label has no whitespace but U+0020 and no control, format or
    default-ignorable character; after NFKC it is words of letters, digits and marks from one
    script each (Latin; Cyrillic; Greek; Han with kana; Hangul; Arabic; Hebrew; Devanagari;
    Thai), single spaces, and punctuation not between two word characters. It also needs at
    least one letter or digit, no digit outside `0-9`, no modifier letter or U+A78F, no word
    starting with a mark, and no `>>` before a digit, so a label like `>>12` always shows its
    host.
- `# ` (with spaces, not a tab) at the start of a line, followed by text: a header, body size and semibold. `#1`, `##`
  and an indented `#` are text.
- `>` lines stay green (`greenLine`) and can hold the marks above; `>>123` is a quote link as
  before.
- There are no escapes: a backslash stays as typed, and a star after one is not a mark.

Known limits: a plain label shows no destination before the press, and on a phone with the
leave-site word turned off nothing does. Private addresses are refused by the shape of the name
only, so a public name that points at a private address (`192.168.1.1.nip.io`, `fritz.box`) is not
caught. A snippet line that starts with `>` once its marks are removed is green there
(`# >implying`, `[>click](...) x`). Old text that changes: stars around a word set off by spaces
or `( [ { " ' >` turn it italic or bold (`*sigh*`, `find . -name '*test*'`, `ls *2023*`), a
`# ` line turns into a header, and a `>>12` inside a link's label is no longer a quote. Search
and hide words read the text without marks, so a word only in a link's address does not match.
A label with an apostrophe or hyphen inside a word, an emoji, or a script outside the nine shows
its host. This site's acting paths are a list: a new acting route must be added to
`ACTING_PATHS`. Sibling hosts count as other sites, which is as safe as any outside link because
the login cookie has no `Domain`.

A bare `https://...`, `http://...` or `www....` address (not right behind a letter or digit) is a link to
itself: its words are the address as typed, `www.` opens as https, and it goes through the same `safeHref` as
a written link. What that refuses is plain text, whole. When the browser opens another host than the
typed one (`example.com%2eevil.com`, letters outside ASCII), the real host follows it, like after a written link
(`realHost` in `utils/real-host.ts`, which chat links use too; capitals and a port do not count). An address is one opaque piece: no mark is read inside
it. It ends before a space, `[`, `]`, `<`, `>`, `"`, a backtick, a backslash and the wide punctuation a chat link
ends at (`LinkedText.tsx`). Stars, closing punctuation and an unmatched `)` or `}` at its end are left outside
it, so `*see https://x.com*` is italic, `(address)` links the address alone and `Foo_(bar)` stays whole. A trailing star stays in the address unless a star mark is open and the star follows a
letter, digit or `)`, so `https://example.com/pub/*` keeps its star.

Places that show a cut or one-line version (catalog and sidebar excerpts, list rows, home feed
and bulletin, reply quotes, the replying-to strip, the quote hover and sheet) take
`plainPost`/`plainSnippet`: the words with the marks taken out. A snippet cut by the server
(140, 120 or 280 characters) removes only marks whose pair is inside it, plus what the cut left
unfinished at the very end of its last line: a link whose address is still `http`-shaped (its
label stays) and a star run cut in half with its opener (`**bold*`). Anything that would be
plain words on the thread page, such as `*nix`, `[aside` or `handlers[name](han`, stays.
The filter of the thread list (`matchesQuery`) and the hide-words filter read that same text without marks.
Reply counts (`backlinkCounts`) use `quoteIdsOf`, kept per post text, so a `>>123` inside a link
label does not count and a render does not parse the thread again. The reply box keeps the
replied-to words per reply, not per keystroke.

One pass per line, with every look-ahead bounded, so a long line of stars or brackets costs
time in step with its length (`tests/post-format.test.ts`).

## `frontend/src/app/board/format-help.tsx`

`FormatButton` is the `?format` button in the new thread box; `FormatDialog` is the `format`
dialog it opens: a closable `ConfirmDialog` with one `ok` and five
rows, the typed text in mono on the left and the post's look on the right, drawn by the
formatter.

## What the home shows before an answer

What this browser has seen before is on the screen in the first paint; the fetch runs behind it. Skeletons are for a first visit.

- In the tab: the boards, thread lists, new posts, site news and trending groups stay in the query cache as long as the tab lives
  (`TAB_LONG` in `infra/query-client.ts`). A return asks for each of them once.
- After a reload or in a new tab: `infra/last-copy.ts` keeps a small saved copy of each. `boardsCopy`, `threadsCopy` and `feedCopy`
  are in `app/board/last-lists.ts`, `newsCopy` in `app/home/last-news.ts`, `groupsCopy` in `infra/last-groups.ts`.
- A copy never goes into the query cache. The home reads it only where the cache has no answer (`home-lists.ts`, `feed-hold.ts`,
  `useTrending`), so a copy never counts as held for the live line and never stops an ask. What the live line says is
  written into the copy too, so a removed post or thread does not come back with a reload.
- While a copy is shown a failed ask says nothing, and the quiet retry of `first-load.ts` goes on.
- The copies are public: the api gives the same boards, threads, posts and news to everybody. `mine` of a group is left out and
  comes from `infra/last-who.ts`, the one private record. The favorites of the account are in it as well: the first 24 whole, the
  rest by place only, so every star is right in the first paint.
- The bulletin keeps its mix for the tab (`bulletin-kept.ts`): the seed and the held list. A load of the site makes a new mix, from
  the copy if there is one. `settleHeld` changes single tiles only: a thread that is gone gives its tile to a spare one, and
  up to three threads that are newer than the mix take the tiles with the fewest replies, on a return and once with the first
  answer after it. No other tile moves. When there are fewer threads than tiles, new ones wait for the next return.
- The bulletin follows the hidden words (`useEarlyFilters`), on the computer and the phone. A thread with the word in its title or
  text counts as gone, so only its tile changes. A reply line with the word is left out and its card stays. Until the words are
  known the bulletin shows its outline, so a hidden word never flashes. A thread that comes back because its word was removed
  takes a place at once when the wall has room, otherwise it waits as a spare.
- The boards map keeps its places while it is open, on the computer too, and only its numbers change (`keptTiles`).
- The profile page of the phone home shows your page as you left it on a return in the same tab (`infra/about-held.ts`). After a reload it
  loads as before.

## Recent threads on the computer home

`src/app/home/recent.tsx` draws "recent" between the boards and the trending groups: the last 10 threads this person was on, as
small pictures in two rows of five. The phone home does not have it. "favorites" at the right end of the same title row puts the
favorite threads in their place (see below).

- The list is the one of the search (`useRecentThreads`, "your threads" in `site-search.md`), so hidden boards, hidden words,
  deleted threads and a change of account count here too. It asks the api only after the boards have answered.
- There are always two full rows, so the part never comes or goes and the groups never move for it. `recent-rows.ts` picks the
  columns: five, or four or three where a tile would be narrower than 62px. A place without a thread is an empty tile of the same
  size, which is not read out and takes no focus. With no thread at all, `threads you open show here` lies over the empty tiles.
- A tile is 4.5rem high. In a window where that leaves less than two groups the tiles get lower (`tileRem`), down to 2.25rem, and
  show fewer lines of words; a row is never given up.
- Before the login is known the list of the last account in this browser is shown, with its hidden words and boards
  (`useEarlyFilters`), as long as nobody logged in or out since (`last-who.ts`). Without such a record, and in a browser that keeps no
  thread until the api has answered (`useThreadsAsked`), the places are grey loading tiles.
- A tile takes the 160px picture (`?thumb=160`) and holds an animated one still. A picture the api answers with 409 (marked
  sensitive) gets the black `sensitive` cover, one that does not load gets the start of the text, like a thread without one.
- Tiles, tags and words are sized in rem, so they follow the text size setting.
- Hover or keyboard focus shows `ThreadPreviewCard`: the title and the first 5 lines of the opening comment. The words are the `text` that is
  kept with the thread (300 characters), so a hover asks the api for nothing, and the next answer of the api replaces them. The card is under the
  tile, or beside it in a low window, never over the tile or the two tabs. A thread without a title shows the comment only, one without words the
  title only, and one with neither has no card. Links are left out, as in the other short previews.

## New posts on the computer home

`NewPosts` in `src/app/home/boards-feed.tsx`. Hover or keyboard focus on a row shows the same `ThreadPreviewCard` with the subject, the quoted line
of a reply and the start of the post, all from the row's own data. It is right of the list, level with the row, or over or under the row where there
is no room. On the age the card gives way to the small bubble with the date.

Safari shows a bubble of its own on text that is cut with an ellipsis when the mouse meets that text. The cut cells of a row, and the words and the
tag of a recent tile, therefore take no pointer events: the mouse meets the link around them.

### New posts and media, two tabs

`src/app/home/feed-tabs.tsx` is the row over the list: "new posts" at the left end, "media" at the right end, on a computer and on a phone. `FeedTabKeeper`
around the home page holds the chosen tab. A visit starts on "new posts", back and a reload keep the tab (`sessionStorage`) and the scroll place of both
(`kept-top.ts`). While the list is held only the mark of "new posts" changes, to two red bars, so no width changes.

`src/app/home/gallery.tsx` is the media tab, in the same box as the list: 6 columns from 1280 px wide, 4 below that and on a phone.

- The list is `GET /api/feed?with=pictures&limit=48`, further pages with `before` (`boards-backend-design.md`, `useGalleryPages` in `board/data.ts`). Nothing is
  asked until the tab is open or the pointer is over it. The next page comes when less than one box is left under the reader.
- A further page that fails is asked for again only on "try again"; pressed by key, the focus goes on at the first new tile. The button stands in a slot under the last row that is there from the start of a
  list with more than one page. When hidden words or boards left no tile, the whole box says "media did not load" instead.
- A return after a minute reads the newest page again and joins it to the pages already held (`readGalleryPage` in `board/gallery-pages.ts`). Held pages
  are read again only once they are 10 minutes old, each down to its own end, so the oldest tiles stay.
  A return that needs more than 20 requests stops there and starts the list anew with the newest page at the top: `/api/feed` takes 60 a minute.
- There is no live line of its own: what the line puts into new posts joins at the front (`galleryPosts`) and stays after
  the feed has moved on (`keepInGallery` in `board/data.ts`), a removed post goes. While somebody has
  scrolled down or the feed is held, newer ones wait, so nothing slides away under the reader.
- Hidden words and hidden boards count. A picture the api refuses (`whyGone`) leaves its place to the next one.
- A tile asks for a small copy once it is within one box of the reader and holds an animated one still. A blue border marks it on hover and keyboard
  focus, from 1280 px wide with a caption.

## Favorite threads

A star keeps a thread on the account (`board_watches`, `GET /api/me/watches` in `boards-backend-design.md`). Nobody else sees who
starred what, and there is no count of it. `src/infra/favorites.ts` holds the list and `src/app/board/star-button.tsx` the stars.

- In an open thread the star (`#thread-star`) comes first, on a computer left of the counts and the pictures button, on a phone left of the pictures button. It is
  drawn together with that button when the posts are there. In a thread that had no picture then, a later first picture puts its
  button on the outer side, so the star does not move.
- A tile of the home has no star. The last row of its preview card (`FavoriteRow` in `src/app/home/tile-favorite.tsx`) adds the thread or
  takes it off, and then says undo: 5 seconds after a removal, 3 after an add. The time stands still while the mouse or the keyboard
  focus is on the tile or its card. In "recent" a favorite has a blue top edge.
- The card can be reached: the mouse may cross other tiles on a straight way to it (`src/infra/aim.ts`), Down or Tab goes from the tile to
  the row, Escape goes back, a long press opens it with a 44px row.
- A thread taken off in "favorites" keeps its place until the time is over, then the place is empty. The tiles close up when the tab is
  shown again (`src/app/home/kept-places.ts`). The api hears of it at once, and undo stars it again.
- `setFavorite` answers at once: a wish lies over the saved list until the api has said yes. One request per thread is on its way at
  a time, and the last press wins. When saving fails the wish goes and `FavoriteFailed` opens a window with the words of the api.
- Without a login it opens the sign in window. The thread is starred after signing in there, and forgotten when the window closes. A
  sign in that leaves the page (a wallet or provider in its own page) does not carry it over.
- The list is asked again when a tab comes back to the front (`PRIVATE_READ`), so another tab and another device catch up there.
- On the home "favorites" shows the same tiles in the same two rows, the last starred first. More than fit scroll inside their place
  without a bar. The browser remembers which of the two was open (`home.threads`).
- A number on a favorite's tile counts the posts of others since it was last opened, 99+ at most. `useSeenFavorite` tells the api
  when the thread is open in a visible tab, and again for newer posts.

## Pictures that are there at once when you come back

`src/infra/kept-pictures.ts` keeps the pictures that were drawn, small and decoded, in the memory of the tab. A page that is opened
again draws them before its first paint, and the real picture takes their place when it has loaded. Nothing is written to disk.

- `StillImage` (recent, the phone boards) draws the kept picture into its canvas. `KeptImage` (`src/shared-components/KeptImage.tsx`:
  both bulletins, new posts, the catalog, the thread lists, the group banners on the home) lays it over the picture until the real one is
  decoded.
- The real picture is always asked for as before, so the browser's own cache decides whether that costs a request, and the final look is
  the real picture's. A picture everybody may see is kept there for an hour, by a site admin's and its uploader's browser too.
- A picture up to 200 KB decoded is kept in its own size (a 160px one is about 140 KB), a bigger one is made smaller. The home keeps 60
  pictures and 5 MB at most, all other pages together 40 and 2 MB. The one not seen for longest goes first.
- A kept picture lives one hour from when it was taken. It goes at once, in every size, when it fails to load, when `whyGone` gets a
  refusal (409 sensitive, 410 removed), when a `board_post_removed` or `board_picture_removed` frame names it, when an answer marks it as removed and when the recent list comes back without it.
  All of them go when the account leaves.
- The reason of a refusal is kept for the same hour, so the `sensitive` cover of a recent tile is also there in the first frame.
- While a thread is open on a computer, `warmPicture` asks for its 160px picture once the browser is idle, because the thread moves to the
  first recent tile and the thread page shows other sizes.
- On a computer the pictures of the bulletin, of the recent tiles and of the first eight new posts are not lazy.

## The home page on a phone

Under the phone breakpoint `HomePage` draws `PhoneHome` (`src/app/home/PhoneHome.tsx`) instead of the desktop columns. It is
a fixed shell: `PhoneTop` with the switcher inside it, then four pages side by side that swipe and snap: bulletin, boards, groups and profile.

- The address says which page is open: `/` is the bulletin, `/?view=boards`, `/?view=groups` and `/?view=profile` the others. A swipe or a tap
  replaces the address once it settles, or at once when a link on the page is pressed, so back from a board or a thread
  lands on the page it was opened from. Once the address has left `/`, nothing here replaces it any more. A back
  control that wants the boards list links to `/?view=boards`.
- Each page scrolls by itself, so the window's scroll memory does not see it. `kept-top.ts` keeps the four positions for
  the tab and restores them on back, on reload and on an address with `view`.
- `front-page.ts` picks the place of each story by rank: one lead, two halves, then small ads in threes. The last row is
  widened so that no cell is left empty. The picture of a small ad is 78px tall and as wide as its tile, and `FrontBones` has the same.
- An anonymous story's face is made from its thread number (`no.4812`, never a valid account name). A named story shows the
  name without a picture, because a thread card carries no avatar version.
- A story's header is one line: board and number on the left, writer and short age on the right (`Kick` in
  `phone-bulletin.tsx`). There is no row under the words and no reply or view count. When the line is too narrow the writer's
  name goes first, then the face, then the number, then the end of the board name. A name is cut with dots while four letters of
  it fit, and dropped below that. A number is never cut: it is whole or left out, and on a card a third wide the gap after
  the board tightens from 4px to 1.8px before that. Those cards set `text-rendering: geometricPrecision` on
  the header, so Chromium on Linux does not round the letter widths and picks the same gap as a phone. The age always shows whole; one that gets longer pushes the writer to the left and never
  changes a card's height. `FrontBones` uses the same paddings and heights as the cards.
- The boards page (`phone-boards.tsx`) is the desktop treemap: `fit` in `treemap.ts` with the `PHONE` frame, which halves
  the boxes by weight (`halved`), keeps every tile at least 44px and grows the map when it has to. `DESK`, the default frame, is what the desktop column draws.
  A tile with threads and room (`bigTiles`: 90px tall, 84px wide) shows the newest picture among that board's thread cards, already
  loaded for the bulletin, with the age of the board's last post and its thread count over it; without a picture it is a block of the
  board's hue. A smaller tile with threads shows its count and newest thread, and a board with no threads shows only its slug. A thread with a hidden word gives neither the picture nor the words, and until the hidden words are known
  no thread does. A tile is a link: one tap opens the board. Under the map, `phone-boards-feed.tsx` lists the 6 newest posts from
  `GET /api/feed` (`useFeedLoad` in `feed-hold.ts`), each row 50px tall and tinted with its board's hue; a row opens its post in the
  thread and never says who wrote it. Hidden words are left out. The loading, failed and no-boards states have the shape of the loaded
  page: the map's last height is kept in `home:boards-map`, and the six row slots are always there. Every colour of a tile or a row
  comes from `boardHue` in `board-hue.ts`, which has a dark and a light value for each.
  A busier board weighs more. On the phone a board is never drawn smaller than one with half its threads or fewer, and the
  busiest boards have room for the picture. When the first layout breaks that, `ranked` evens the drawn areas out
  to the weights and grows the map until it holds; full-width rows are the last resort. The frame also keeps a group wide enough for its name; past 16 boards only for its first 13 letters. The
  space inside a tile is fixed in px, as the layout counts it, so names stay whole at every text size; a narrow
  tile writes its slug smaller (`slugSize`). `StillImage` draws one frame of the
  tile's picture, so an animated one does not move there.
  New thread counts change the numbers but not the places: `keptTiles` holds the counts the map was laid out with until a
  board is added or removed or the page is opened again. A picture that fails gives way to the next newest of that board
  (the eight newest are tried), then the tile is plain. Each tile keeps its own tries (`picture-tries.ts`). A lost picture waits in
  `infra/lost-pictures.ts` with all others of the site (`media-skeleton.md`) and comes back by itself: the newest of the tile
  only, and the next one too once the newest was refused for good or was tried 8 times. The one that is back goes on top of what is
  drawn, so a drawn picture never goes away for one that fails. A picture that fails in a hidden tab starts no older
  one until its wait is answered; a newer one that comes meanwhile is asked for as usual. The tile and
  feed pictures are asked for once the page starts to come into view (`page-shown.ts`).
  Every other lead picture (`LeadThumb` and `RowThumb`: the catalog, the board list, the thread lists, the board index, the phone board, both bulletins, new posts) waits
  the same way after it fails (`lost-picture.ts`). One that loaded is left alone, and a video keeps its
  film tile until the picture is drawn. `RowThumb` keeps its failed picture in place meanwhile. Everyone may see these pictures, so the
  waits go on after a log out, and one that was refused is looked for once more by the next account.
- The groups page (`phone-groups.tsx`) is a two-column deck of cards: "yours", then "discover" in trending order. It has no
  search of its own, the round search button in the header finds groups. With nothing to discover it shows `EmptyBand`, the
  band of `/groups`, with its parts in the middle. A card is two siblings in a column: the link that opens the group, then
  join. Neither is inside or over the other, so a tap can only do one of the two. `joined` is a mark, not a control: leaving
  is done in the group. It still takes its own taps, because a phone gives a tap on a dead area to the nearest link; for the
  same reason a busy or asked join is `aria-disabled`, never `disabled`. Text sizes are in rem so they follow the text size
  setting, and the loading blocks (`Bones`) have the parts of a card and the same sum for the height, with one pulse for each
  block. The count and the rank mix the group's colour into the text colour, with less of it when it would not reach 4.5:1
  (`group-card-ink.ts`). Banners are asked for once the page comes into view (`page-shown.ts`), and one that fails to load
  gives way to the bury wall. A group with no banner or icon gets the bury wall and bury mark of its name.
- `PhoneTop` (`src/shared-components/PhoneTop.tsx`) is the one-row phone header, 52px: the four words, the 44px
  search button, and the viewer's picture in its own cell, which opens the account page (`PhoneAccount.tsx`). The cell keeps its size while the viewer is
  loading (empty for up to 400ms, then a grey circle, so a quick answer never flashes one), and holds a log in button when nobody is signed in: it
  opens the same page, which then has sign up, log in, search and settings. The cell is `PhoneYou`
  (`src/shared-components/PhoneYou.tsx`), one part for every phone header that shows it: home, boards, the archive, threads
  (`PhoneBar`), a site news post, a profile (`PhoneProfileBar`), and every other page, because `PageFrame` draws it without being
  asked: a new page cannot forget it. There is no menu button that opens the account page any more. The rest of a `PageFrame` row
  sits on the picture's centre line. Only the about editor leaves it out, its tools need the row. It is always 56px square in the top right corner (over the home header's 52px it hangs 4px out, so the picture is where every other page has it), and its picture is
  drawn in the first frame (`ready` on `Face`), so it neither moves nor blinks from page to page. Dms and settings, which are
  windows over a page, keep their own buttons there.
- The round search button left of the picture (`app/search/phone-search.tsx`) grows into a field over the header, as on a phone board, and
  puts your last 10 threads, then the results, over the pages, which stay where they were. The words, the last answer and the scroll place are kept
  while you open a result and come back; the arrow, escape and phone back close it and forget them. See `site-search.md`.
- `railAt` in `front-page.ts` places the blue block under the words from the scroll position, so it follows the finger. It
  rests under a word and is longer between two.
- The words sit together at the left, on the edge of the page under them. Their size and the gap between them come from the
  width of their row (`WORD_SIZES` in `PhoneHome.tsx`): 17px and 16px from 390 up, 13.5px and 7.5px at 320. Where 13px still
  does not fit (320 with text size 125) the row scrolls sideways: `rowAt` keeps the picked word whole, and a word that is not
  whole is not drawn. The press area of a word is the full height of the row and reaches half way to its neighbours. The focus
  ring is round the word and only shows for the keyboard: a press puts it away until the next tab, arrow, enter or space.
- The profile page (`phone-profile-tab.tsx`) is `ProfileTab` of `ProfilePage.tsx`, the viewer's own `/profile/<name>` with no
  `PageFrame` and no bar: the about page starts right under the words. The pencil stands in the header in the place of the search
  button, which is there on the other three pages: both are in one grid cell (`Swap` in `PhoneHome.tsx`), fade over when the lit
  word changes, and the hidden one is `inert`. A visitor and an account with no name keep the search button; until it is known who
  is there, neither shows. The pencil works before the page has loaded, because it only opens the editor's own page, and
  `onDraft` brings it the mark of a waiting draft. Its file and its answers are asked for once the groups page is reached, never with the bulletin or the boards. Edit about opens `/profile/<name>` in the
  editor (`state.edit`, taken out of the history entry at once), because the editor needs the whole screen; back returns to the
  tab. Signed out it has sign up and log in, and an account that has no name yet has `pick a name`. Rows on it that scroll
  sideways keep their swipe and do not hand it on to the pages.

## `frontend/src/app/home/NewsLog.tsx`

The parts of the news window: a 6.5rem date gutter with a thin line and square nodes, blue on the
newest post and red when the news did not load, the words beside it, and the `latest` list. From 768 px up the
gutter and the list show; under it the gutter folds into a date line above the title and the list is left out.
Loading, empty and failed are rows of the same gutter, so they sit where the news land. A row is never lower
than the title and three lines (two on a phone), the height of a loading row. `NewsMissed` is the row at the end while older
news are out: bones, or `try again` in the same height when the ask failed, so nothing moves.

Every body is drawn by `NewsBody` (`news-text.tsx`, copied to the admin preview, see `admin.md`), one part for
each stretch between blank lines (`newsParts`), so only a blank line makes a gap. The parser gives `#` and `##` the same tag, so `newsParts`
hands `##` on as `###`, which keeps the small mono heading apart from the big one.

The pictures of a news stand under its words in rows of two, an odd last one alone over the full width
(`NewsGallery`, its boxes from `galleryBoxes` in `gallery-boxes.ts`). Two in a row share the width by their shapes, so both are
equally high. A row stops at `--gallery-tall` (40rem, 30rem on a phone, 13rem in the home preview) and then stays at the left.
A box has the shape of its picture, except for extremes: beside another from 0.4 to 3 and never under a sixth of the row, alone
from 0.15 to 8. Such a picture is shown whole in its box. The boxes come from the stored width and height, so nothing moves when the
pictures load and a jump lands right. `news-pictures.tsx` adds the press that opens `MediaView`; the window
loads the 816 copies, the home preview the 320 ones. On a computer it also holds a history entry while the picture is open
(`holdBack`), so the browser's back closes the picture and not the window under it; on a phone `MediaView` does that itself. The kept copy of the news (`last-news.ts`) holds fewer pictures when they do
not fit.

## `frontend/src/app/home/NewsWindow.tsx`

Site news is a window over home, not a page. `/` and `/news/:slug?` are children of one route that draws `HomePage`, so home stays
mounted behind it and keeps its scroll place (`pageOf` in `scroll-memory.ts` counts `/news` as home). `NewsWhenOpen`
(`news-open.tsx`) shows the window while the address is a news address and loads its file on the first press in the site news box.

- The address is the window: its history entry is the step that closes it. The close button, Escape and a click outside go back to
  home when home is the page it was opened from (`stepsToHome` in `back-trail.ts`), and otherwise give the entry to `/`.
- It is half the browser window wide and at least 45rem, up to the edges less 1.5rem. Its height depends on the browser window
  alone, so loading and scrolling never change it. The `latest` list and the news scroll each on their own. A phone gets a full
  screen sheet without the list.
- The focus goes back to the row that opened it, or to the heading. The ring and the hover card of the row come back only
  when the window was opened from the keyboard.

`news-pages.ts` holds what is loaded. The first 8 news are the ones home has (`['site-news']`). Older ones come 8 at a time when
the end is within one screen of the view, and in one step down to a news that a link or the list asks for (`at`). The list shows
the titles of all news, which are asked for only when there is a second page, and never on a phone: up to 8 news are one request. A failed ask waits for
`try again`.

## `frontend/src/app/home/news-jump.ts`

One news has no page of its own. Its link is `/news#<slug>` (`newsPath`): the window, scrolled to that one. An older
`/news/<slug>`, also by id or with the slug spelled loosely (`findNews`), is the same and gives its history entry to
`/news#<slug>`.

- `useNewsAddress` sends an old address on and takes every press on a link to the news inside the window (a title, a line of
  the list, a link in a text, also one to `/news` alone). Such a press replaces the history entry, so one back always closes the window.
- `useNewsJump` scrolls the news and says which line of the list is marked. The first jump of a visit is there before the
  window is painted; a later one glides, or not with reduced motion. The news is then held in place while the news above it
  or the window change size, until it is scrolled by hand. A slug that no news has opens the newest.
- An entry that was left before (back, or a reload) comes back at the news and the offset it was left at
  (`keptPlaces('news-spots')`), also when that news has to be loaded first. An entry without a key of its own (a pasted link)
  gets one with the first jump, since every such entry is named `default`.

## `frontend/src/app/board/thread-gallery.tsx`

The pictures button (`#thread-pictures`) is after the star and the counts on a desktop, and between the star and the search on a phone. It is there
once a loaded post of the thread has a picture or a video, and takes no space before that. It opens `MediaView` with
every picture and video of the thread in order (`threadMedia` in `post-media.ts`), from the first one that is on screen
or below it (`firstInView`), else the first of the thread. A press on a picture inside a post still opens only that post's.

- `stage.tsx` holds it, beside the page and not in it, so a turned phone keeps the picture that is open. It holds the picture opened from a
  row of a board's list the same way.
- Closed, it leaves its place behind in `BoardStage` (`GallerySpot` in `post-media.ts`: the shot's key, its post and, for a video, the second and
  whether it played), and the button opens it there again. It is words and numbers only, no picture or element. When the shot is gone
  `keptSpot` takes the next one of the thread, else the last. Another thread, the board, another page or a reload forgets it, and a picture
  pressed in a post neither reads nor changes it. A video left at its end opens there paused. WebKit sets it a few ms before the end and
  then does not count it as ended, so `toggle` in `MediaSlide.tsx` goes to 0 itself when less than `AT_END` (0.1 s) is left.
- When the account leaves (`onAccountLeft`) the open viewer closes and the place is forgotten. That close keeps no new place
  (`sameAccount`). A picture opened from a post or from a row of the board's list closes too.
- `MediaView` tells the second in `onClose` and takes it back as `left`. It counts for that one opening: a step away and back starts the video
  at its beginning. A sensitive one is covered again, and goes on at its second once shown.
- A step is a place in the thread, not a picture id, so the same picture in two posts counts twice. It does not go round
  at the ends.
- Within twelve of the last loaded one it asks for the next page of posts, until the thread is whole. Until then the count
  ends in `+`. A press on next at the last loaded one is kept and goes on when the page lands. A page that fails is
  asked for again by next at the last one, and only that failure shows a window.
- A picture that arrives live joins at the end. When the post of the open one is removed the next one takes its place, and the
  viewer closes when none is left.
- Nothing counts as already shown, so a picture that has to be asked for shows its `sensitive` box here too.

`infra/media-steps.ts` gives every `MediaView` with more than one item its swipe and wheel: one step for a swipe, and
one for a flick with its whole tail (`wheelSteps`). A second flick over the tail, a turn back, or a notch after a short
rest steps again. The rest is counted while the page can hear the wheel (`heardClock`), so a page that stands still
after a step does not take the tail for a second flick. Both keep the event from the page, a touch that starts at the
screen's edge too, so neither goes back a page. With two fingers or a zoomed page they do nothing. The viewer loads only
the next and the previous one ahead, a video's poster and not the video. On a touch screen the pictures follow the finger:
`media-glide.ts` in `docs/frontend-infra.md` and `MediaSlide.tsx` in `docs/frontend-shared-components.md`.

`shared-components/MediaStrip.tsx` is the row at the bottom: an arrow at each end and between them as many small pictures as
fit, an odd number, 21 at most. `infra/media-strip.ts` does the counting:

- `stripRow` shares the room: narrow tiles for the others and a big one for the open picture, wider tiles when there are few.
- `stripWindow` says which ones are seen. A list with ends starts at its first; the ring walks to the middle, stays there while
  the pictures move, and walks on to the last. A list that goes round keeps the ring in the middle and shows none twice.
- A tile keeps its place number, not its picture, so every tile slides from where it stood. One more tile on each side is there
  unseen; the ones that left go when the slide is over.
- While a mouse is on the row it takes no more places, so an arrow does not move away under it when more pictures load.
- A board asks for the 160 px version of each tile (`thumbs`), after the open picture has loaded or after a second. Chats
  have no small versions, so there the row draws only what is loaded already and a plain tile for the rest.

The next posts are asked for when 12 pictures or fewer are left, so the ring does not reach the end before they come.

## `frontend/src/app/board/phone-board.tsx` and `phone-thread.tsx`

Under 768px a board and a thread are pages of their own, drawn by `stage.tsx` inside `PageFrame`'s `phoneBar`
in place of the usual phone header. Both use `shared-components/PhoneBar.tsx`, one 56px row: the back arrow and the
board's name are one link, with a rule in the board's colour under the row.

- Back: `usePhoneBack` (`infra/back-trail.ts`) steps back through history to the page the thread or board was opened
  from. After a reload or a shared link a board goes to `/?view=boards` and a thread to its board. A thread
  goes to its own board, since that is the name on the control: opened from the board or its archive it steps back, so
  the list keeps its place. Opened inside a group it steps back to that channel, also after a reload. Opened from
  anywhere else, the board takes the thread's place in history and keeps its
  trail, so back on the board goes to where the thread was opened from. After a reload a thread opened from its board
  or archive still steps back, so the board is not in history twice. Any other reloaded thread, and one from a shared
  link, gives its place to the board, whose back then goes to the boards list and never to the thread. The phone's own
  back is plain history: it goes to where the thread was opened from, before and after the control is used. A thread
  opened from another keeps that one's way out and counts the steps back to it, two when it was opened from a sheet:
  the sheet's own history entry stays below the new page (`openedOnSheet` in `infra/sheet-back.ts`).
- Every other phone page with an arrow uses `usePhoneBack` too (`pageTrailFor`): a group, `/groups`, `/people`, `/board` and the rest. It is a real step back, also after a reload. Channels and groups opened from a
  group count their steps, so the arrow leads to the page before the first group. With no kept page a group gives its place to `/?view=groups`, a profile and the rest go to `/`. Signing out marks every trail as left (`leaveTrails`), and the arrow
  then uses those same places. The group search of `/groups` stays for a step back
  (`infra/kept-words.ts`). On a computer only threads use the trails (`useBackTarget`).
- `done` and `publish` in the about editor use the same target on a phone (`useDoneLeaves`, `about.md`). A profile opened again from itself keeps the page before it.
- `PhoneBoard` draws the threads in one of three displays: `rows` (the start), `cards` (one column, the picture as wide as the
  card, then title, text and counts) and `columns` (two columns of the desktop's `CatalogTile`). A card without a picture is only
  text. The bones have the shape of the display. Pictures ask for the 160px size in rows and the 320px size in the other two.
  A card asks for the 816px size on a screen with more than two pixels per point (`cardSide` in `infra/thumb.ts`), and for the 320px size
  when that one does not come, as from an api one build older.
  The choice is `phone` in `view-prefs.ts` with a key of its own (`boards:phone-view`), so the desktop's catalog or list stays as it is.
- Sort and hidden words are the desktop's (`arrange`, `listAllows`), done in `stage.tsx`. A board has all its threads loaded, so a
  sort is right for the whole board. The archive comes in pages: with a sort other than bump the phone loads all of them first and
  shows the bones until then.
- It keeps its place by history entry (`place`), so back lands on the same thread, also after a reload, and a fresh visit starts at
  the top. A place (`ListSpot` in `phone-spot.ts`) is the scroll and the thread at the top. In the same display, width and hidden
  words the scroll is used; after a change of one of them the thread goes to the top, or the next one when it is hidden. A
  new sort starts at the top. In rows a turned phone keeps the scroll, since rows have one height. Display, width and hidden words
  are one short text for this (`lookOf`).
- A phone thread keeps its scroll the same way (`thread-tops`, `infra/kept-tops.ts`): a step back or a reload lands where
  it was left, and loads more posts first when it has to. A new visit starts at the top or at the post in the address.
- The places of both lists start again when the account leaves, in this tab or another. The board or thread on screen stays where it is.
- `PhoneBar` ends with `PhoneYou`, the picture of the home header. A long board name is cut before it reaches the buttons.
  The arrow, the name and the + sit on the picture's centre line, 25.5px from the top of the row.
- `PhoneBoardBar` adds the only new-thread button on a phone, a + at the left of the buttons. The archive has none, and has the small word `archive` behind the name.
- The three buttons and the name are `tight`: with large text on a narrow phone they stop growing at a share of the width, so the name keeps room.
- Next is the button of `ViewMenu` (`view-menu.tsx`, the desktop's menu with `phone`), with the same blue dot while a sort or a hidden word is on.
  On a phone the menu has the three displays as tiles with a small drawing in place of catalog and list, on the archive too, and stays open when one is
  pressed. The keys 1 to 3 pick one. A tap beside the menu only closes it (`eatClick`), and phone back closes it first (`useSheetBack`).
- Between that and the picture is the search button, on the archive too. It turns the row into the field of the site search
  with this board as a chip in it (`site-search.md`), with an arrow that closes it; the picture stays. The field holds a step in the
  history like a sheet (`useSheetBack`), so phone back closes it first. Closing takes the words out. The last threads the viewer was on,
  then the results, lie over the list (`PhoneBoardUnder`), which stays as it is under them (`inert`, with its scroll), and back from a
  thread opens them again. The list itself stays only when there is no last thread to show. The search of a board on a computer (`board-search.ts`, "a board on a computer" in `site-search.md`) has no part in this.
- `PhoneThreadBar` has the name, the star, the pictures button, the search button and the picture. A thread's counts are on its row in the board list.
- The search of a thread is `thread-search.tsx`. Its place and words are one atom, so a letter draws the field and the results
  again and not the thread. From one word of two letters on, `ThreadFound` lies over the thread, which stays as it is under it
  (`inert`, with its scroll, reply and files). A post counts when it has every word (`holdsWords`, the rule of the site search,
  on the text as it is shown); the first post also counts by the subject. Posts with a hidden word are left out. A press on a found
  post closes the search and calls `jump`. The search is on the page: no request, except that a thread with more than 200 posts
  loads its other pages one after the other once there are words, and those posts stay in the thread. New ones join at the
  end of the results, so nothing moves. The arrow, escape and phone back close it, and leaving the thread or the account empties it.
- `PhonePost` floats a lone picture or clip beside the text; several files keep the attachment row. Anonymous
  posts draw no face, since a bury would name the account.
- `ThreadPage` takes `phone`: the reply dock is always at the foot, everything else is shared with desktop.
- On a phone `ThreadPage` holds one of three places while the pane changes size (`pin`): the end, the bottom of one post, or
  the bottom edge the reader had. A press in the comment box holds the end. When posts are still to load it holds the
  reader's edge until the last page is in, then goes to the end once. `reply` and a post number hold that post. A scroll away
  lets go, a scroll back to the end while typing holds it again. `ChatTextBox` empties its height to measure
  itself, and Safari pulls a list at its end back when that makes the list taller for a moment, which looks like a scroll away.
  So the comment box passes `holdRow`: its row keeps its height while a box of several lines measures. Safari also cuts a scroll place
  to a whole pixel where Chrome rounds it, so holding a post rounds up a place that lost half a pixel or more. The room under the last post is 6px, and 36px while the reply line is up.
- An open thread is one `ThreadPage` on both sides of 768px: `stage.tsx` gives it the key `thread` in both layouts and
  `PageFrame` wraps `fit` content in one box in both. So a turned phone keeps the comment box with its words, files, reply
  target, voice clip and running uploads. `ThreadPage` keeps the reading place (`rowSpotIn` in `infra/keep-place.ts`) and
  puts it back when its width changes. `useIsMobile` tells everyone in one step, and until then a part
  drawn again still gets the old answer: with a newer one `PageFrame` would draw the new layout with the old content first
  and build the thread anew. The place is kept as soon as the posts are drawn, so a thread that was never scrolled by hand
  has one too, and a scroll caused by the turn itself counts neither as a new place nor as scrolling away from a sent comment.
- Texts that are laid out only near the screen get their real height after a landing, so a link, a jump and the place after a turn
  are put again each time the posts change height (`holdPlace` in `infra/keep-place.ts`), until nothing has moved for 10 frames
  and 300 ms, or for 600 frames at most. The first wheel, finger, press or key lets go. A thread without such texts (`WAITING`)
  is put once.
